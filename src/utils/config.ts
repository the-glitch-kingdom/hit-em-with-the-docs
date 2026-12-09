/**
 * Plugin config loader for `.claude/hit-em-with-the-docs.json`.
 *
 * The runtime (`@theglitchking/claude-plugin-runtime`) owns the
 * `updatePolicy` field. This module reads the same file and adds the
 * 2.3.0 `vault` block for knowledge-base configuration. Missing or
 * malformed files fall back to defaults — never throws.
 */

import { readFileSync } from 'fs';
import { mkdir, readFile, writeFile } from 'fs/promises';
import { dirname, join, relative, resolve, isAbsolute, sep } from 'path';
import { z } from 'zod';
import './zod-messages.js';

/** zod 4 `.default()` skips parsing; `.prefault()` parses this through the schema, so nested defaults fill in as in zod 3. `never`: the input type is the output type once `.catch()` is in the chain. */
const EMPTY_INPUT = {} as never;

export const DEFAULT_DOCS_ROOT = '.documentation';
export const DEFAULT_VAULT_ROOT = '.documentation/knowledge-base/';
export const DEFAULT_PLAYBOOK_GLOBS = ['.documentation/**/*.md'];
export const DEFAULT_AUDIT_WINDOW_DAYS = 90;

/** Kebab-case slug: matches the fact/incident id convention used elsewhere. */
const KEBAB_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Valid `category` values for a domain. Kept in sync with `DomainDefinition`
 * in `core/domains/constants.ts` — duplicated here intentionally so the config
 * loader carries no dependency on the domain layer (the registry imports the
 * config, not the other way around).
 */
export const DOMAIN_CATEGORY_VALUES = [
  'core',
  'development',
  'features',
  'advanced',
] as const;

/**
 * Schema for a single custom domain entry. Mirrors `DomainDefinition`. Used
 * by the registry merge layer and by `hewtd domain add` (which validates
 * strictly before writing). Collision with a built-in id is NOT checked here —
 * that requires knowing the built-in set, so it is enforced in the registry
 * merge (drop-with-warning) and in the CLI writer (hard error).
 */
export const custom_domain_schema = z.object({
  id: z.string().regex(KEBAB_SLUG_RE, 'domain id must be kebab-case'),
  name: z.string().min(1),
  description: z.string().min(1),
  keywords: z.array(z.string().min(1)).min(1, 'at least one keyword is required'),
  loadPriority: z.number().int().min(1).max(10),
  category: z.enum(DOMAIN_CATEGORY_VALUES),
});

export type CustomDomainConfig = z.infer<typeof custom_domain_schema>;

/**
 * Lenient `domains[]` parser: drops malformed entries instead of failing the
 * whole config load. This preserves `loadPluginConfig`'s never-throw contract —
 * a hand-edited config with one bad domain entry still loads the rest (and the
 * valid vault block). The CLI `domain add` command does the strict, user-facing
 * validation; this is the last-line filter for the runtime.
 */
const lenient_domains_array = z
  .preprocess((value) => {
    if (!Array.isArray(value)) return [];
    return value.filter((entry) => custom_domain_schema.safeParse(entry).success);
  }, z.array(custom_domain_schema))
  .default([]);

/**
 * Schema for `.claude/hit-em-with-the-docs.json`. Every field is optional
 * with a sensible default. The runtime's `updatePolicy` is preserved via
 * `.passthrough()`.
 */
const vault_config_schema = z
  .object({
    root: z.string().default(DEFAULT_VAULT_ROOT),
    playbook_paths: z.array(z.string()).default(DEFAULT_PLAYBOOK_GLOBS),
    audit_window_days: z.number().int().positive().default(DEFAULT_AUDIT_WINDOW_DAYS),
  })
  .prefault(EMPTY_INPUT);

export const DEFAULT_ARCHIVE_CANDIDATE_DAYS = 365;

/**
 * Archival policy. Governs candidate DETECTION and archival aggressiveness.
 * The safe default is propose-don't-impose: nothing is ever auto-archived
 * (`auto: false`), age alone never qualifies a doc (`require_orphaned: true`),
 * and the recency threshold is generous (docs churn slower than code).
 */
const archive_config_schema = z
  .object({
    honor_status_deprecated: z.boolean().default(true),
    candidate_after_days: z
      .number()
      .int()
      .positive()
      .default(DEFAULT_ARCHIVE_CANDIDATE_DAYS),
    require_orphaned: z.boolean().default(true),
    auto: z.boolean().default(false),
  })
  .prefault(EMPTY_INPUT);

/**
 * Lifecycle enforcement (2.8.0). Governs the PreToolUse guard, which is what
 * makes the policy binding on an agent rather than merely documented. Both
 * rules default ON — but they are opt-out, because a guard nobody can disable
 * is a guard people uninstall the plugin to escape.
 */
const enforcement_config_schema = z
  .object({
    block_index_edits: z.boolean().default(true),
    block_doc_deletion: z.boolean().default(true),
  })
  .prefault(EMPTY_INPUT);

/**
 * A project-declared `status` value. Lowercase word characters plus `-`/`_`,
 * matching the shape of the built-ins (`draft`) and of the vocabularies
 * projects actually adopt (`complete`, `current`, `in_progress`).
 */
const STATUS_VALUE_RE = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;

export const status_value_schema = z
  .string()
  .regex(STATUS_VALUE_RE, 'status value must be lowercase, - or _ separated');

/**
 * Extra `status` values this project recognizes, ADDED to hewtd's four
 * built-ins — never replacing them. The built-ins are not a style preference:
 * `archive` writes `status: archived`, `unarchive` writes `status: active`,
 * the deprecation nudge keys on `status: deprecated`, and every generated
 * INDEX/REGISTRY is emitted with `status: active`. A project that could drop
 * them would invalidate hewtd's own output with its own config.
 *
 * Lenient like `domains[]`: malformed entries are dropped rather than failing
 * the whole config load, preserving `loadPluginConfig`'s never-throw contract.
 */
const lenient_status_array = z
  .preprocess((value) => {
    if (!Array.isArray(value)) return [];
    return value.filter((entry) => status_value_schema.safeParse(entry).success);
  }, z.array(status_value_schema))
  .default([]);

const DEFAULT_GENERIC_TITLES = [
  'Admin', 'Reference', 'Guide', 'Overview', 'Notes', 'README', 'Index', 'Introduction',
];

/**
 * Retrieval-readiness audit thresholds (#50). Every key falls back to its
 * default on an invalid value (`.catch`) so a hand-edited config never throws.
 * `disabled` lists RETRIEVAL_* codes to silence.
 */
const retrieval_config_schema = z
  .object({
    purpose_min_words: z.number().int().positive().catch(8),
    generic_titles: z.array(z.string()).catch(DEFAULT_GENERIC_TITLES),
    oversized_chars: z.number().int().positive().catch(15000),
    oversized_headings: z.number().int().positive().catch(12),
    near_duplicate: z.boolean().catch(true),
    near_duplicate_min_chars: z.number().int().positive().catch(300),
    disabled: z.array(z.string()).catch([]),
  })
  .catch({
    purpose_min_words: 8,
    generic_titles: DEFAULT_GENERIC_TITLES,
    oversized_chars: 15000,
    oversized_headings: 12,
    near_duplicate: true,
    near_duplicate_min_chars: 300,
    disabled: [],
  })
  .prefault(EMPTY_INPUT);

/**
 * Overview-doc cluster thresholds (#51). Lenient like `retrieval`: any invalid
 * key falls back to its default. `disabled` lists OVERVIEW_* codes to silence.
 */
const overview_config_schema = z
  .object({
    min_cluster_size: z.number().int().positive().catch(5),
    min_link_coverage: z.number().gt(0).lte(1).catch(0.6),
    backlinks: z.boolean().catch(true),
    disabled: z.array(z.string()).catch([]),
  })
  .catch({ min_cluster_size: 5, min_link_coverage: 0.6, backlinks: true, disabled: [] })
  .prefault(EMPTY_INPUT);

export const DEFAULT_RECONCILE_KEEP_IN_PLACE = [
  'README.md', 'SECURITY.md', 'LICENSE.md', 'CONTRIBUTING.md', 'CHANGELOG.md', '.github/**', '.claude/**',
];
/** Empty on purpose: a guessed schema flagged 34 live tables `missing` (#58). Set `schema_sources` to opt in. */
export const DEFAULT_RECONCILE_SCHEMA_SOURCES: string[] = [];

/** Sibling checkouts reconcile may read (never write) to resolve references and cross-links (#58). */
const related_repo_schema = z.object({ name: z.string().regex(/^[\w.-]+$/), path: z.string().min(1) });
const lenient_related_repos = z
  .array(z.unknown())
  .transform((a) => a.flatMap((item) => { const result = related_repo_schema.safeParse(item); return result.success ? [result.data] : []; }))
  .catch([]);

/** Secret scan (#59). An allow entry needs a `reason` and a `fingerprint` or `pattern`; others are dropped with a warning. */
export interface SecretAllow { fingerprint?: string | undefined; pattern?: string | undefined; file?: string | undefined; reason: string }
const lenient_secret_allow = z
  .array(z.unknown())
  .transform((a) => a.flatMap((item): SecretAllow[] => {
    const entry = item as Partial<SecretAllow> | null;
    const ok = !!entry && typeof entry === 'object' && typeof entry.reason === 'string' && entry.reason.trim() &&
      (typeof entry.fingerprint === 'string' || typeof entry.pattern === 'string') &&
      (entry.file === undefined || typeof entry.file === 'string');
    if (!ok) { console.warn('hewtd: ignoring reconcile.secrets.allow entry without a reason and a fingerprint or pattern'); return []; }
    return [{ fingerprint: entry.fingerprint, pattern: entry.pattern, file: entry.file, reason: entry.reason!.trim() }];
  }))
  .catch([]);
/** A secret-lane credential the owner says was rotated (#106): the env name and the date, never a value. */
// eslint-disable-next-line id-denylist -- serialized key (plugin config)
export const rotated_secret_schema = z.object({ env: z.string().min(1), rotated_on: z.string().min(1) });
export type RotatedSecret = z.infer<typeof rotated_secret_schema>;
const lenient_rotated = z
  .array(z.unknown())
  .transform((a) => a.flatMap((item) => { const result = rotated_secret_schema.safeParse(item); return result.success ? [result.data] : []; }))
  .catch([] as RotatedSecret[]);
const secrets_config_schema = z
  .object({
    allow: lenient_secret_allow,
    disabled_rules: z.array(z.string()).catch([]),
    rotated: lenient_rotated.optional(),
  })
  .catch({ allow: [] as SecretAllow[], disabled_rules: [] as string[] })
  .prefault(EMPTY_INPUT);

/** One cold generation (#97): a whole docs tree kept read-only and dated. Never printed values: findings are `path:line`. */
export const cold_generation_schema = z.object({
  generation: z.string().min(1),
  path: z.string().min(1),
  source_commit: z.string(),
  rotated_at: z.string(),
  /** sha256 over the committed (tracked) files of the generation; what a fresh clone can verify */
  checksum: z.string().min(1),
  /** sha256 over every file incl. gitignored disk-only ones */
  disk_checksum: z.string().optional(),
  secrets_findings: z.array(z.string()).catch([]),
  untracked_files: z.array(z.string()).catch([]),
  /** Scanner configs the promote edited or created to allowlist the cold root (#101); undo reverts them. */
  scanner_allowlists: z.array(z.string()).catch([]),
});
export type ColdGeneration = z.infer<typeof cold_generation_schema>;
export const DEFAULT_COLD_ROOT = '.documentation-cold';
const lenient_cold_storage = z
  .array(z.unknown())
  .transform((a) => a.flatMap((item) => { const result = cold_generation_schema.safeParse(item); return result.success ? [result.data] : []; }))
  .catch([] as ColdGeneration[]);

/** Reconcile (#54). Lenient like `retrieval`: any invalid key falls back to its default. */
const reconcile_config_schema = z
  .object({
    keep_in_place: z.array(z.string()).catch(DEFAULT_RECONCILE_KEEP_IN_PLACE),
    ledger_path: z.string().min(1).catch('.hewtd/reconcile.json'),
    schema_sources: z.array(z.string()).catch(DEFAULT_RECONCILE_SCHEMA_SOURCES),
    /** Where `reconcile --promote` keeps cold generations (#97): repo-relative, outside the docs root. */
    cold_root: z.string().min(1).catch(DEFAULT_COLD_ROOT),
    /** `--promote` allowlists the cold root in the repo's secret scanner configs (.gitleaks.toml, .secrets.baseline); false leaves them alone (#101). */
    cold_scanner_allowlist: z.boolean().catch(true),
    related_repos: lenient_related_repos,
    secrets: secrets_config_schema,
    /** Optional doc search hook (#59): argv template with a `{query}` placeholder; stdout lines are doc paths. */
    search_command: z.string().min(1).optional().catch(undefined),
    /** `reconcile --changed --check` (the pre-commit hook) blocks, instead of warning, while docs are created or changed without a review (#98). */
    require_review: z.boolean().catch(false),
    /** `hewtd guard --staged` (the pre-commit hook) blocks, instead of warning, on a staged doc deletion outside archive/ or a staged index that is not a fresh render (#131). */
    require_guard: z.boolean().catch(false),
    /** `reconcile --gaps` (#66): cap on user_phrase entries per doc, existing ones included. */
    gaps: z
      .object({ max_phrases_per_doc: z.number().int().positive().catch(5) })
      .catch({ max_phrases_per_doc: 5 })
      .prefault(EMPTY_INPUT),
    team: z
      .object({
        min_docs: z.number().int().positive().catch(12),
        min_bytes: z.number().int().positive().catch(250000),
        max_agents: z.number().int().positive().catch(4),
        docs_per_agent: z.number().int().positive().catch(8),
      })
      .catch({ min_docs: 12, min_bytes: 250000, max_agents: 4, docs_per_agent: 8 })
      .prefault(EMPTY_INPUT),
  })
  .catch({
    keep_in_place: DEFAULT_RECONCILE_KEEP_IN_PLACE,
    ledger_path: '.hewtd/reconcile.json',
    schema_sources: DEFAULT_RECONCILE_SCHEMA_SOURCES,
    cold_root: DEFAULT_COLD_ROOT,
    cold_scanner_allowlist: true,
    related_repos: [] as Array<{ name: string; path: string }>,
    secrets: { allow: [] as SecretAllow[], disabled_rules: [] as string[] },
    require_review: false,
    require_guard: false,
    gaps: { max_phrases_per_doc: 5 },
    team: { min_docs: 12, min_bytes: 250000, max_agents: 4, docs_per_agent: 8 },
  })
  .prefault(EMPTY_INPUT);

/** Integrate (#61). Lenient: an invalid cap falls back to 10; 0 turns `sources` recording off. */
const integrate_config_schema = z
  .object({ sources_max: z.number().int().nonnegative().catch(10) })
  .catch({ sources_max: 10 })
  .prefault(EMPTY_INPUT);

/**
 * Docs targets (#109): what a healthy tree looks like. Advisory: `hewtd audit` reports them, never fails on them.
 * Lenient like `retrieval`: an invalid value falls back to its default. `held` docs (a secret that cannot move, an
 * archive candidate kept on purpose) are counted apart from the failures; each needs a reason.
 */
export const DEFAULT_TARGETS = {
  purpose_real: { min: 0.9, reason: 'the field retrieval leans on hardest for paraphrase questions' },
  verified: { min: 0.8, reason: 'what search returns was checked against the code (last_verified in the window, or a review on the current content)' },
  no_missing_refs: { min: 0.9, reason: 'dead file, symbol and table references are the most common wrong claim' },
  unreviewed: { max: 0, reason: 'every new or changed doc ends reviewed (3.2.0)' },
  secrets: { max: 0, reason: 'credential-shaped values do not belong in docs' },
  archive_candidates: { max: 0, reason: 'stale docs outrank current ones in search' },
  flows: [] as string[],
  flows_reason: 'multi-doc questions are the weakest retrieval tier; each named flow needs an overview doc',
  held: [] as Array<{ path: string; reason: string }>,
};
const min_target = (key: 'purpose_real' | 'verified' | 'no_missing_refs') =>
  z.object({ min: z.number().min(0).max(1).catch(DEFAULT_TARGETS[key].min), reason: z.string().catch(DEFAULT_TARGETS[key].reason) })
    .catch({ ...DEFAULT_TARGETS[key] }).default({ ...DEFAULT_TARGETS[key] });
const max_target = (key: 'unreviewed' | 'secrets' | 'archive_candidates') =>
  z.object({ max: z.number().int().nonnegative().catch(DEFAULT_TARGETS[key].max), reason: z.string().catch(DEFAULT_TARGETS[key].reason) })
    .catch({ ...DEFAULT_TARGETS[key] }).default({ ...DEFAULT_TARGETS[key] });
const targets_object_schema = z
  .object({
    purpose_real: min_target('purpose_real'),
    verified: min_target('verified'),
    no_missing_refs: min_target('no_missing_refs'),
    unreviewed: max_target('unreviewed'),
    secrets: max_target('secrets'),
    archive_candidates: max_target('archive_candidates'),
    flows: z.array(z.string().min(1)).catch([]),
    flows_reason: z.string().catch(DEFAULT_TARGETS.flows_reason),
    held: z.array(z.object({ path: z.string().min(1), reason: z.string().min(1) })).catch([]),
    /** Opt-in, advisory (#117): share of declared code surfaces (per kind) a doc explains. Absent = no audit row. */
    code_coverage: z.object({ min: z.number().min(0).max(1).catch(0.8), reason: z.string().catch('declared code surfaces are explained in a doc') }).optional().catch(undefined),
  });
const targets_config_schema = targets_object_schema.catch(() => targets_object_schema.parse({})).prefault(EMPTY_INPUT);
export type TargetsConfig = z.infer<typeof targets_config_schema>;

/** Coverage (#117): `ignore` holds surfaces on purpose (a path prefix or glob, or a surface name), each with an optional reason. Lenient: a bad entry is dropped. */
const ignore_entry_schema = z.union([
  z.string().min(1).transform((path) => ({ path })),
  z.object({ path: z.string().min(1).optional(), name: z.string().min(1).optional(), reason: z.string().optional() }).refine((entry) => entry.path || entry.name),
]);
export type CoverageIgnore = { path?: string; name?: string; reason?: string };
/** Opt-in module surfaces (#127): tracked source files matching `include` and not `exclude`, with at least `min_lines` non-blank lines. An invalid block is off (no modules). */
const modules_config_schema = z
  .object({ include: z.array(z.string().min(1)).min(1), exclude: z.array(z.string().min(1)).catch([]).default([]), min_lines: z.number().int().min(1).catch(15).default(15) })
  .optional().catch(undefined);
export type ModulesConfig = NonNullable<z.infer<typeof modules_config_schema>>;
const coverage_config_schema = z
  .object({ modules: modules_config_schema, ignore: z.array(z.unknown()).transform((items) => items.flatMap((item) => { const parsed = ignore_entry_schema.safeParse(item); return parsed.success ? [parsed.data as CoverageIgnore] : []; })).catch([] as CoverageIgnore[]) })
  .catch({ ignore: [] as CoverageIgnore[], modules: undefined })
  .prefault(EMPTY_INPUT);

export const plugin_config_schema = z
  .object({
    /**
     * Where this project's documentation lives — the single source of truth for
     * a question the CLI previously only ever answered per-invocation, via
     * `--path`. Commands that WRITE consult it to confirm they were aimed at the
     * documentation tree and not at a source tree (#25).
     */
    docs_root: z.string().min(1).default(DEFAULT_DOCS_ROOT),
    vault: vault_config_schema,
    enforcement: enforcement_config_schema,
    domains: lenient_domains_array,
    status: lenient_status_array,
    archive: archive_config_schema,
    retrieval: retrieval_config_schema,
    overview: overview_config_schema,
    reconcile: reconcile_config_schema,
    /** `hewtd coverage` (#117). */
    coverage: coverage_config_schema,
    /** Cold generations kept by `reconcile --promote` (#97), listed for indexers; written by hewtd, not by hand. */
    cold_storage: lenient_cold_storage,
    integrate: integrate_config_schema,
    /** Docs targets (#109), written by `hewtd init`; advisory, reported by `hewtd audit`. */
    targets: targets_config_schema,
    /** Write `.hewtd/graph.json` on `hewtd index` and after `reconcile --apply` (#65). */
    graph_export: z.boolean().catch(true).default(true),
    /** The hewtd version `hewtd upgrade-check --fix` last cleared (#104); written by hewtd. */
    last_upgrade_check: z.string().optional().catch(undefined),
    /** Reports directory, relative to the repo root. Unset = `<docs root>/reports`. */
    reports_dir: z.string().min(1).optional().catch(undefined),
  })
  .loose();

export type VaultConfig = z.infer<typeof vault_config_schema>;
export type EnforcementConfig = z.infer<typeof enforcement_config_schema>;
export type ArchiveConfig = z.infer<typeof archive_config_schema>;
export type RetrievalConfig = z.infer<typeof retrieval_config_schema>;
export type OverviewConfig = z.infer<typeof overview_config_schema>;
export type SecretsConfig = z.infer<typeof secrets_config_schema>;
export type ReconcileConfig = z.infer<typeof reconcile_config_schema>;
export type PluginConfig = z.infer<typeof plugin_config_schema>;

const CONFIG_FILENAME = '.claude/hit-em-with-the-docs.json';

/** The repo root rides on the secrets config (not enumerable: never serialized or hashed) so a cited path that exists there is not a secret. */
function set_secrets_root(config: PluginConfig, repo_root: string): void {
  Object.defineProperty(config.reconcile.secrets, 'root', { value: resolve(repo_root), enumerable: false, configurable: true });
}

/**
 * Load the plugin config for a project, applying defaults. Never throws —
 * missing file, malformed JSON, and invalid shapes all fall through to
 * defaults. Pass `repo_root` (defaults to `process.cwd()`) to control
 * which directory to read from.
 */
export async function load_plugin_config(repo_root: string = process.cwd()): Promise<PluginConfig> {
  const config_path = resolve(repo_root, CONFIG_FILENAME);

  let raw_text: unknown;
  try {
    const contents = await readFile(config_path, 'utf-8');
    raw_text = JSON.parse(contents);
  } catch {
    raw_text = {};
  }

  const parsed = plugin_config_schema.safeParse(raw_text);
  const config = parsed.success ? parsed.data : plugin_config_schema.parse({}); // malformed: defaults, not a crash
  // The committed secrets baseline joins the allowlist, so every secret check honours it (#61).
  const { load_baseline, build_baseline_allow: baseline_allow } = await import('../core/reconcile/secrets.js');
  config.reconcile.secrets.allow = [...config.reconcile.secrets.allow, ...baseline_allow(await load_baseline(repo_root))];
  set_secrets_root(config, repo_root);
  return config;
}

/**
 * Synchronous variant — used in test setup where async loading is awkward.
 * Same fail-open behavior.
 */
export function load_plugin_config_sync(repo_root: string = process.cwd()): PluginConfig {
  const config_path = resolve(repo_root, CONFIG_FILENAME);

  let raw_text: unknown;
  try {
    const contents = readFileSync(config_path, 'utf-8');
    raw_text = JSON.parse(contents);
  } catch {
    raw_text = {};
  }

  const parsed = plugin_config_schema.safeParse(raw_text);
  const config = parsed.success ? parsed.data : plugin_config_schema.parse({});
  set_secrets_root(config, repo_root);
  return config;
}

/**
 * Read the RAW config object (unparsed, no defaults applied) for a project.
 * Returns `{}` when the file is missing or unreadable/malformed. Use this when
 * you need to MUTATE the config and write it back without clobbering keys this
 * module doesn't model (e.g. the runtime's `updatePolicy`). Never throws.
 */
export async function load_raw_config(
  repo_root: string = process.cwd()
): Promise<Record<string, unknown>> {
  const config_path = resolve(repo_root, CONFIG_FILENAME);
  try {
    const contents = await readFile(config_path, 'utf-8');
    const parsed = JSON.parse(contents);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Write the RAW config object back to `.claude/hit-em-with-the-docs.json`,
 * creating the `.claude/` directory if needed. Pretty-printed with a trailing
 * newline. Returns the absolute path written.
 */
export async function write_raw_config(
  repo_root: string,
  data: Record<string, unknown>
): Promise<string> {
  const config_path = resolve(repo_root, CONFIG_FILENAME);
  await mkdir(dirname(config_path), { recursive: true });
  await writeFile(config_path, JSON.stringify(data, null, 2) + '\n', 'utf-8');
  return config_path;
}

/** Absolute path to a project's config file (whether or not it exists). */
export function resolve_config_file_path(repo_root: string): string {
  return resolve(repo_root, CONFIG_FILENAME);
}

/**
 * Resolve the documentation root for a project, applying config + defaults.
 * The returned path is absolute.
 */
export function resolve_docs_root(repo_root: string, config: PluginConfig): string {
  return resolve(repo_root, config.docs_root);
}

/**
 * Resolve the vault root for a project, applying config + defaults.
 * The returned path is absolute.
 */
export function resolve_vault_root(repo_root: string, config: PluginConfig): string {
  return resolve(repo_root, config.vault.root);
}

/**
 * Resolve playbook scan globs relative to project root, as absolute glob
 * patterns. Returned globs are suitable for `glob` library consumption.
 */
export function resolve_playbook_globs(
  repo_root: string,
  config: PluginConfig
): string[] {
  return config.vault.playbook_paths.map((playbook_path) => join(repo_root, playbook_path));
}

/**
 * Where reports are written. Default `<docs_root>/reports`; `reports_dir`
 * (relative to the repo root, the parent of docs_root) overrides it. A path
 * that escapes the repo root warns and falls back to the default.
 */
export async function resolve_reports_dir(docs_root: string): Promise<string> {
  const repo_root = dirname(docs_root);
  const configured = (await load_plugin_config(repo_root)).reports_dir;
  if (!configured) return join(docs_root, 'reports');
  const dir_path = resolve(repo_root, configured);
  const repo_path = relative(repo_root, dir_path);
  if (repo_path === '..' || repo_path.startsWith(`..${sep}`) || isAbsolute(repo_path)) {
    // Lenient like the rest of the config: bad value → default, never a crash.
    console.warn(`hewtd: reports_dir "${configured}" must stay inside the repo root; using ${join(docs_root, 'reports')}`);
    return join(docs_root, 'reports');
  }
  return dir_path;
}
