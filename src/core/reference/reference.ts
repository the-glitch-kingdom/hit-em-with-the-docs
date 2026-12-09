/**
 * `hewtd reference` (#123): one generated doc per declared list (schedules, alert rules, routes, CLI), built only
 * from the coverage detectors. A doc names each surface with its file:line and, when it passes the security gate,
 * the comment or docstring text next to it. No value is ever stated (the detectors carry none), no date is written,
 * an unnamed surface is listed by kind and file:line, and a withheld one is not listed. A doc a person wrote is never touched.
 */
import { existsSync, lstatSync } from 'fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'fs/promises';
import { dirname, join } from 'path';
import type { PluginConfig } from '../../utils/config.js';
import { parse_frontmatter, render_frontmatter } from '../../utils/frontmatter.js';
import { regenerate_indexes } from '../../generators/regenerate.js';
import { check_security_gate, has_key_token, is_security_sensitive } from '../security/gate.js';
import { list_graded_surfaces } from '../coverage/coverage.js';
import { read_code_file } from '../coverage/locate.js';
import { KIND_LABEL, type SurfaceKind } from '../coverage/surfaces/index.js';

/** The frontmatter key and value that mark a doc as one `hewtd reference` owns. */
export const REFERENCE_MARKER = { key: 'generated_by', value: 'hewtd-reference' } as const;
/** Review stamps a person or a tool may add to a generated doc; `--check` ignores them. */
const REVIEW_FIELDS = new Set(['last_verified', 'last_validated', 'last_reviewed', 'reviewed_by', 'reviewed_on', 'reviewed_at', 'verified_by', 'last_updated']);
const REFERENCE_DIR = 'reference';

interface ListSpec { file: string; title: string; kinds: SurfaceKind[]; intro: string }
export const REFERENCE_LISTS: ListSpec[] = [
  { file: 'schedules.md', title: 'Schedules reference', kinds: ['scheduled-job'], intro: 'Scheduled jobs the code declares (cron files, CI schedules, task-queue beats).' },
  { file: 'alert-rules.md', title: 'Alert rules reference', kinds: ['alert-rule'], intro: 'Alert rules the code declares.' },
  { file: 'routes.md', title: 'Routes reference', kinds: ['http-route'], intro: 'HTTP routes the code declares, under their router prefix when it resolves.' },
  { file: 'cli.md', title: 'CLI reference', kinds: ['cli-command', 'cli-flag'], intro: 'Command-line commands and flags the code declares.' },
];
const KIND_HEADING: Partial<Record<SurfaceKind, string>> = { 'cli-command': 'Commands', 'cli-flag': 'Flags' };

interface Entry { kind: SurfaceKind; name?: string; file: string; line: number; note?: string }

const LINE_COMMENT = /^\s*(?:#(?!!)|\/\/|\*(?!\/)|\/\*+|\*\/\s*$)/;
const strip_comment_marker = (text: string): string => text.replace(/^\s*(?:#+|\/\/+|\/?\*+\/?)\s?/, '').replace(/\s*\*\/\s*$/, '').trim();

/** The text a person wrote next to a surface: the comment block directly above it, or a Python docstring's first line. Not yet screened. */
function find_note_text(file: string, lines: string[], line: number): string {
  const above: string[] = [];
  for (let i = line - 2; i >= 0 && LINE_COMMENT.test(lines[i]!) && above.length < 3; i--) above.unshift(strip_comment_marker(lines[i]!));
  if (above.join('').trim()) return above.filter(Boolean).join(' ');
  if (!file.endsWith('.py')) return '';
  const definition_line = lines.findIndex((text, i) => i >= line - 1 && i < line + 3 && /^\s*(?:async\s+)?def\s/.test(text));
  const doc = definition_line < 0 ? undefined : /^\s*[rRuU]?("""|''')\s*(.*?)\s*(?:\1\s*)?$/.exec(lines[definition_line + 1] ?? '');
  return doc?.[2] ?? '';
}

/** Words that name or sit next to a value; a note with one is never copied. */
const VALUE_WORD = /\b(?:pass\w*|pw|secret|token|key|cred\w*|login|auth\w*|timeout|retr(?:y|ies)|threshold|port|budget|interval|limit|cron|user|account|owner|host|address|email)\b/i;
/** Fail closed: only plain ASCII prose is kept, with no digit, symbol, dot or slash inside a word (hosts, paths), long word or value word, and nothing the gate or key-token check flags. */
function is_copyable_note(text: string, file: string): boolean {
  if (!/^[A-Za-z][A-Za-z ,.'()/-]{0,239}$/.test(text) || /[A-Za-z]{21}/.test(text) || /\S[./]\S/.test(text) || VALUE_WORD.test(text) || is_security_sensitive(text) || has_key_token(text)) return false;
  return check_security_gate(text, file, { allow: [], disabled_rules: [] }).length === 0;
}

const join_route = (prefix: string | undefined, path: string): string => (prefix ? prefix.replace(/\/+$/, '') + (path.startsWith('/') ? path : `/${path}`) : path);

function render_body(spec: ListSpec, entries: Entry[]): string {
  const lines = [`${BANNER} from the code. Do not edit: run \`hewtd reference\` to regenerate it.`, '', `# ${spec.title.replace(/ reference$/, '')}`, '', spec.intro];
  for (const kind of spec.kinds) {
    const own = entries.filter((entry) => entry.kind === kind);
    if (!own.length) continue;
    lines.push('', `## ${KIND_HEADING[kind] ?? spec.title.replace(/ reference$/, '')}`, '');
    for (const entry of own) lines.push(entry.name === undefined ? `- ${KIND_LABEL[kind]} (${entry.file}:${entry.line})` : `- \`${entry.name}\` (${entry.file}:${entry.line})${entry.note ? ` - ${entry.note}` : ''}`);
  }
  return lines.join('\n') + '\n';
}

interface Rendered { spec: ListSpec; data: Record<string, unknown>; body: string; text: string }
function render_list(spec: ListSpec, entries: Entry[]): Rendered {
  const data = { title: spec.title, domains: [REFERENCE_DIR], tier: 'reference', generated: true, [REFERENCE_MARKER.key]: REFERENCE_MARKER.value, sources: [...new Set(entries.map((entry) => entry.file))].sort() };
  const body = render_body(spec, entries);
  return { spec, data, body, text: `---\n${render_frontmatter(data)}---\n\n${body}` };
}

const BANNER = '> Generated by `hewtd reference`';
const SAFE_REVIEW_VALUE = /^[\w .:@+-]{0,80}$/;
/** A review field is ignored by --check only while it holds a plain stamp: no host, URL, key or gate finding. */
const is_safe_review = (data: Record<string, unknown>): boolean => [...REVIEW_FIELDS].every((key) => {
  const text = data[key] === undefined ? '' : data[key] instanceof Date ? data[key].toISOString() : String(data[key]);
  return SAFE_REVIEW_VALUE.test(text) && !has_key_token(text) && check_security_gate(text, 'reference', { allow: [], disabled_rules: [] }).length === 0;
});
const sorted_json = (data: Record<string, unknown>): string => JSON.stringify(Object.keys(data).filter((key) => !REVIEW_FIELDS.has(key)).sort().map((key) => [key, data[key]]));
const is_owned = (text: string): boolean => { const { data, content } = parse_frontmatter(text); return data.generated === true && data[REFERENCE_MARKER.key] === REFERENCE_MARKER.value && content.trimStart().startsWith(BANNER); };
/** Same doc once review fields are set aside. */
function is_current(existing_text: string, wanted: Rendered): boolean {
  const { data, content } = parse_frontmatter(existing_text);
  return is_safe_review(data) && sorted_json(data) === sorted_json(wanted.data) && content.trim() === wanted.body.trim();
}

const is_link = (path: string): boolean => { try { return lstatSync(path).isSymbolicLink(); } catch { return false; } };

export interface ReferenceResult {
  written: string[];
  removed: string[];
  unchanged: string[];
  /** `--check` only: a doc that is missing, stale, extra or not ours. */
  drift: string[];
  /** A doc at a target path that a person wrote (or another tool): never overwritten. */
  conflicts: string[];
}

export async function build_reference_entries(options: { repo_root: string; docs_root: string; config: PluginConfig }): Promise<Map<string, Entry[]>> {
  const { graded, unnamed } = await list_graded_surfaces(options);
  const cache = new Map<string, string[] | undefined>();
  const read_lines = async (file: string): Promise<string[] | undefined> => {
    if (!cache.has(file)) cache.set(file, (await read_code_file(options.repo_root, file))?.split('\n'));
    return cache.get(file);
  };
  const by_list = new Map<string, Entry[]>();
  const add = (entry: Entry): void => {
    const spec = REFERENCE_LISTS.find((list) => list.kinds.includes(entry.kind));
    if (spec) by_list.set(spec.file, [...(by_list.get(spec.file) ?? []), entry]);
  };
  for (const surface of graded) {
    const lines = await read_lines(surface.file);
    const text = lines ? find_note_text(surface.file, lines, surface.line) : '';
    add({ kind: surface.kind, name: surface.kind === 'http-route' ? join_route(surface.prefix, surface.name) : surface.name, file: surface.file, line: surface.line, ...(is_copyable_note(text, surface.file) && { note: text }) });
  }
  for (const surface of unnamed) add({ kind: surface.kind, file: surface.file, line: surface.line });
  for (const [file, entries] of by_list) {
    const seen = new Set<string>();
    by_list.set(file, entries.filter((entry) => { const key = `${entry.kind}\0${entry.name}\0${entry.file}\0${entry.line}`; return !seen.has(key) && !!seen.add(key); })
      .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || (a.name ?? '').localeCompare(b.name ?? '')));
  }
  return by_list;
}

export async function run_reference(options: { repo_root: string; docs_root: string; config: PluginConfig; check?: boolean }): Promise<ReferenceResult> {
  const { docs_root } = options;
  const by_list = await build_reference_entries(options);
  const result: ReferenceResult = { written: [], removed: [], unchanged: [], drift: [], conflicts: [] };
  const plan: { path: string; name: string; rendered?: Rendered; existing: string | undefined }[] = [];
  const dir = join(docs_root, REFERENCE_DIR);
  // a link out of the docs root is never written through: fail closed
  if (is_link(dir)) { result.conflicts.push(`${REFERENCE_DIR}/`); result.drift.push(...result.conflicts); return result; }
  const extra = existsSync(dir) ? (await readdir(dir)).filter((name) => name.endsWith('.md') && !REFERENCE_LISTS.some((spec) => spec.file === name) && !is_link(join(dir, name))) : [];
  for (const name of extra) { const text = await readFile(join(dir, name), 'utf-8'); if (is_owned(text)) plan.push({ path: join(dir, name), name, existing: text }); }
  for (const spec of REFERENCE_LISTS) {
    const path = join(dir, spec.file);
    const entries = by_list.get(spec.file) ?? [];
    if (is_link(path)) { result.conflicts.push(spec.file); continue; }
    const existing = existsSync(path) ? await readFile(path, 'utf-8') : undefined;
    const owned = existing !== undefined && is_owned(existing);
    if (existing !== undefined && !owned) { if (entries.length) result.conflicts.push(spec.file); continue; }
    plan.push({ path, name: spec.file, existing, ...(entries.length && { rendered: render_list(spec, entries) }) });
  }
  if (result.conflicts.length) { result.drift.push(...result.conflicts); return result; }
  for (const item of plan) {
    if (!item.rendered) { if (item.existing !== undefined) result.drift.push(item.name); continue; }
    if (item.existing !== undefined && is_current(item.existing, item.rendered)) result.unchanged.push(item.name);
    else result.drift.push(item.name);
  }
  if (options.check) return result;
  for (const item of plan) {
    if (!item.rendered) { if (item.existing !== undefined) { await rm(item.path); result.removed.push(item.name); } continue; }
    if (result.unchanged.includes(item.name)) continue;
    await mkdir(dirname(item.path), { recursive: true });
    await writeFile(item.path, item.rendered.text);
    result.written.push(item.name);
  }
  result.drift = [];
  // the reference/ INDEX and the root index list the new docs, so link-check and search see them
  if (result.written.length || result.removed.length) await regenerate_indexes({ docs_root, silent: true });
  return result;
}
