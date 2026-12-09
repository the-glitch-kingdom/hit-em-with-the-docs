/**
 * `hewtd coverage` (#117): grade every surface the code declares, then send the absent ones (and named ones that
 * carry behaviour) through the same engine as `reconcile --gaps`. A surface already has its file:line, so locating
 * is skipped. Lists the code declares (schedules, alert rules, routes, flags, config keys) get "generate the
 * reference" first instead of one draft per entry. Surfaces on the ignore list are held, never missed.
 * Read-only: it returns review entries, it writes nothing.
 */
import type { CoverageIgnore, PluginConfig } from '../../utils/config.js';
import { build_position_facet } from './facets.js';
import { load_doc_texts } from './decide.js';
import { grade_modules, grade_surfaces, summarize_grades, summarize_modules, type GradeCounts, type GradedModule, type GradedSurface, type GradeSummary } from './grade.js';
import { list_tracked_files, type LocateResult, type FacetHit } from './locate.js';
import { DECLARED_LIST_MIN, type DeclaredList } from './merge.js';
import { plan_coverage_misses, type CoveragePlan, type FacetGap } from './plan.js';
import { detect_modules, detect_surfaces, is_ignored, KIND_LABEL, type Surface, type SurfaceKind } from './surfaces/index.js';

export interface HeldSurface { kind: SurfaceKind; name: string; file: string; reason?: string }
/** A surface whose name was withheld or unresolved: only where it is, never what it was called. Outside the ratio, never graded (#126). */
export interface UnnamedSurface { kind: SurfaceKind; file: string; line: number }
export interface GenerateReference extends DeclaredList { /** Entries in it no doc names yet. */ absent: number }
export interface CoverageReport {
  summary: GradeSummary;
  surfaces: GradedSurface[];
  held: { total: number; by_kind: Record<string, number>; entries: HeldSurface[] };
  unnamed: { total: number; by_kind: Record<string, number>; entries: UnnamedSurface[] };
  generate_reference: GenerateReference[];
  /** Only with `coverage.modules` (#127): every module graded, in its own row, outside the headline ratio. `held` counts files whose path holds a value, never named. */
  modules?: GradeCounts & { held: number; entries: { file: string; grade: GradedModule['grade'] }[] };
  /** Absent, or named with behaviour, and not in a declared list: what went through the engine. */
  triaged: number;
  plan?: CoveragePlan;
  /** Notes about what was scanned (not a git repo, nothing tracked). */
  warnings: string[];
}

/** A named surface of these kinds still needs a sentence about what it does or holds. */
const BEHAVIOUR_KINDS = new Set<SurfaceKind>(['scheduled-job', 'alert-rule', 'background-task', 'constant']);
const LIST_KIND: Partial<Record<SurfaceKind, { kind: DeclaredList['kind']; what: string }>> = {
  'scheduled-job': { kind: 'schedules', what: 'schedules' }, 'alert-rule': { kind: 'alert-rules', what: 'alert rules' }, 'http-route': { kind: 'routes', what: 'routes' },
  'cli-flag': { kind: 'cli-flags', what: 'CLI flags' }, 'config-key': { kind: 'config-keys', what: 'config keys' },
};
const escape_regex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Detect, split off the ignore list (held), grade the rest. */
export async function list_graded_surfaces(options: { repo_root: string; docs_root: string; config: PluginConfig }): Promise<{ graded: GradedSurface[]; held: HeldSurface[]; unnamed: UnnamedSurface[] }> {
  const { repo_root, docs_root, config } = options;
  const all = await detect_surfaces({ repo_root, docs_root, cold_root: config.reconcile.cold_root });
  const ignore: CoverageIgnore[] = config.coverage.ignore;
  const find_hold = (surface: Surface): CoverageIgnore | undefined => ignore.find((entry) => (entry.path && is_ignored(surface.file, [entry.path])) || (entry.name && entry.name === surface.name));
  const held: HeldSurface[] = [];
  const kept: Surface[] = [];
  const unnamed: UnnamedSurface[] = [];
  for (const surface of all) {
    if (surface.path_withheld) { held.push({ kind: surface.kind, name: surface.name, file: surface.file, reason: 'value in file path' }); continue; }
    const hold = find_hold(surface);
    if (hold) held.push({ kind: surface.kind, name: surface.name, file: surface.file, ...(hold.reason && { reason: hold.reason }) });
    // a placeholder name (`route at file:line`) is in no doc, so grading it could only ever say absent: it is reported by position instead
    else if (surface.placeholder) unnamed.push({ kind: surface.kind, file: surface.file, line: surface.line });
    else kept.push(surface);
  }
  return { graded: grade_surfaces(kept, await load_doc_texts(docs_root)), held, unnamed };
}

/** One miss per surface: the facet is its escaped name, and for a constant with a stateable value, the line `NAME = value`. */
/** Opt-in (#127): the modules the config asks for, graded; undefined when `coverage.modules` is unset. */
export async function list_graded_modules(options: { repo_root: string; docs_root: string; config: PluginConfig }): Promise<{ graded: GradedModule[]; held: number } | undefined> {
  const { repo_root, docs_root, config } = options;
  if (!config.coverage.modules) return undefined;
  const ignore = config.coverage.ignore.flatMap((entry) => (entry.path ? [entry.path] : []));
  const { files, withheld } = await detect_modules({ repo_root, docs_root, cold_root: config.reconcile.cold_root, modules: config.coverage.modules, ignore });
  return { graded: grade_modules(files, await load_doc_texts(docs_root)), held: withheld };
}

function build_miss(surface: GradedSurface): { gap: FacetGap; facet: string } {
  // a yargs flag is declared as `option('name')`, so the dashes are optional in the code and in the docs
  const name = surface.source_kind === 'yargs-flag' ? `(?<![\\w])(?:--)?${escape_regex(surface.name.replace(/^--/, ''))}(?![\\w-])` : `(?<![\\w-])${escape_regex(surface.name)}(?![\\w-])`;
  // a click command named from its function (`migrate_data` -> `migrate-data`) is not spelled in its line, so it is matched by position too
  const facet = surface.source_kind === 'click-command' ? build_position_facet(surface.file, surface.line) : surface.kind === 'constant' && surface.value !== undefined ? `${name}\\s*[:=]\\s*${escape_regex(surface.value).replace(/\\? /g, '\\s*')}` : name;
  const query = `What does the ${KIND_LABEL[surface.kind]} ${surface.name} do?`;
  return { gap: { id: `${surface.kind}:${surface.name}@${surface.file}`, query, facets: [facet], ...(surface.grade === 'named' && { named: true }) }, facet };
}

export async function run_coverage(options: { repo_root: string; docs_root: string; config: PluginConfig; today?: string }): Promise<CoverageReport> {
  const { graded, held, unnamed } = await list_graded_surfaces(options);
  const summary = summarize_grades(graded);
  const modules = await list_graded_modules(options);
  const held_by_kind: Record<string, number> = {};
  for (const entry of held) held_by_kind[entry.kind] = (held_by_kind[entry.kind] ?? 0) + 1;

  const unnamed_by_kind: Record<string, number> = {};
  for (const entry of unnamed) unnamed_by_kind[entry.kind] = (unnamed_by_kind[entry.kind] ?? 0) + 1;

  const todo = graded.filter((surface) => surface.grade === 'absent' || (surface.grade === 'named' && BEHAVIOUR_KINDS.has(surface.kind)));
  // a list the code declares: from DECLARED_LIST_MIN entries in one file, generate it instead of drafting entry by entry
  const list_counts = new Map<string, number>();
  for (const surface of graded) if (LIST_KIND[surface.kind]) list_counts.set(`${surface.kind}\0${surface.file}`, (list_counts.get(`${surface.kind}\0${surface.file}`) ?? 0) + 1);
  const generate = new Map<string, GenerateReference>();
  const drafted: GradedSurface[] = [];
  for (const surface of todo) {
    const key = `${surface.kind}\0${surface.file}`;
    const count = list_counts.get(key) ?? 0;
    const list = LIST_KIND[surface.kind];
    if (list && count >= DECLARED_LIST_MIN && surface.grade === 'absent') {
      const entry = generate.get(key) ?? { kind: list.kind, file: surface.file, count, absent: 0, suggestion: `${surface.file} declares ${count} ${list.what}: generate the reference from the code (or point the doc at it) instead of writing them out, so it cannot go stale` };
      entry.absent++;
      generate.set(key, entry);
    } else drafted.push(surface);
  }

  let plan: CoveragePlan | undefined;
  if (drafted.length) {
    const code = new Map<string, FacetHit[]>();
    const gaps = drafted.map((surface) => {
      const { gap, facet } = build_miss(surface);
      code.set(facet, [...(code.get(facet) ?? []), { file: surface.file, line: surface.line }]);
      return gap;
    });
    const located: LocateResult = { code, instructions: new Map(), weak: new Set() };
    plan = await plan_coverage_misses({ ...options, gaps, located });
  }
  const warnings = list_tracked_files(options.repo_root).length ? [] : ['no tracked files found (not a git repository, or nothing committed): surfaces are read from tracked files only, so an untracked file is never scanned'];
  return {
    warnings, summary, surfaces: graded, held: { total: held.length, by_kind: held_by_kind, entries: held },
    unnamed: { total: unnamed.length, by_kind: unnamed_by_kind, entries: unnamed },
    generate_reference: [...generate.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.file.localeCompare(b.file)),
    ...(modules && { modules: { ...summarize_modules(modules.graded), held: modules.held, entries: modules.graded.map(({ file, grade }) => ({ file, grade })) } }),
    triaged: drafted.length, ...(plan && { plan }),
  };
}

const pad = (text: string, width: number): string => text.padEnd(width);
/** The table `hewtd coverage` prints: per kind and per code area, absent / named / explained. */
export function render_coverage_table(report: CoverageReport): string {
  const row = (label: string, counts: { total: number; absent: number; named: number; explained: number }, held = 0): string =>
    `  ${pad(label, 18)}${pad(String(counts.total), 7)}${pad(String(counts.absent), 8)}${pad(String(counts.named), 7)}${pad(String(counts.explained), 10)}${held ? `${held} held` : ''}`.trimEnd();
  const head = `  ${pad('', 18)}${pad('total', 7)}${pad('absent', 8)}${pad('named', 7)}explained`;
  const lines = ['By kind', head, ...Object.entries(report.summary.by_kind).map(([kind, counts]) => row(kind, counts, report.held.by_kind[kind])), row('all', report.summary.total, report.held.total), '', 'By code area', head, ...Object.entries(report.summary.by_area).map(([area, counts]) => row(area, counts))];
  if (report.modules) lines.push('', 'Modules (coverage.modules, outside the ratio above)', head, row('module', report.modules), ...(report.modules.held ? [`  ${report.modules.held} module(s) held: a file path holds a value`] : []));
  for (const warning of report.warnings) lines.push('', `warning: ${warning}`);
  if (report.held.total) lines.push('', `${report.held.total} surface(s) held, by coverage.ignore or because a file path holds a value (counted apart, never missed)`);
  if (report.unnamed.total) lines.push('', `${report.unnamed.total} surface(s) unnamed: the code gives no name a doc could use, so they are outside the ratio (kind, file:line)`, ...report.unnamed.entries.map((entry) => `  ${entry.kind} ${entry.file}:${entry.line}`));
  for (const list of report.generate_reference) lines.push('', `generate the reference first: ${list.suggestion} (${list.absent} of ${list.count} not named in any doc)`);
  return lines.join('\n');
}
