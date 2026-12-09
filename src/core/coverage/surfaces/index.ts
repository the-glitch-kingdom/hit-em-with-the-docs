/**
 * Surface inventory (#117): walk tracked code once and run every detector over each file it applies to. Skips what
 * locate skips (docs, archive, cold root, NOT_CODE, generated, oversized, binary) plus tests and the ignore list.
 */
import { join, relative, sep } from 'path';
import { lstatSync, realpathSync } from 'fs';
import type { ModulesConfig } from '../../../utils/config.js';
import { GENERATED, NOT_CODE, list_tracked_files, read_code_file } from '../locate.js';
import { find_block_lines, find_value_in_name, has_key_token } from '../../security/gate.js';
import { SURFACE_DETECTORS, WITHHELD_PATH, placeholder_name, type Surface } from './detectors.js';
import { extract_router_facts, has_router_syntax, resolve_route_prefixes, type RouterFacts } from './prefixes.js';

export { SURFACE_DETECTORS, KIND_LABEL, WITHHELD_PATH, placeholder_name, type Surface, type SurfaceKind, type SurfaceDetector } from './detectors.js';

export const TEST_FILE = /(^|\/)(tests?|__tests__|specs?|e2e)\/|\.(?:test|spec)\.[a-z]+$|(^|\/)test_[^/]*\.py$|_test\.(?:py|go)$/;

// root-level vendored, third-party and archived code (src/vendor is the repo's own) is not the repo's own surface; coverage.ignore covers the rest
export const NOT_OWN_CODE = /^(?:vendor|third_party|archive)\/|(^|\/)node_modules\//;
// a route segment that is an id or a key (long digits, uuid, key-shaped, long mixed token) is a parameter, never a name
const ID_SEGMENT = /^(?:\d{5,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[A-Z0-9]{16,}|[0-9a-f]{16,}|(?=[\w-]*\d)[\w-]{20,})$/i;

// a version segment (v1, v2beta) and a word with a trailing digit or two (oauth2, base64) are names
const VERSION_SEGMENT = /^v\d+(?:alpha|beta)?\d*$/i;
const WORD_DIGITS = /^[a-z]{3,}\d{1,2}$/i;
const KEY_PREFIX_SEGMENT = /^(?:sk[-_]|pk_|rk_|xox|ghp_|AKIA)/;
/** A route segment, or a dash-separated piece of one, that is an id, a key or a token: it mixes letters and digits (6+ chars), looks like base64, or starts with a key prefix. */
function is_opaque_segment(segment: string): boolean {
  if (VERSION_SEGMENT.test(segment)) return false;
  if (ID_SEGMENT.test(segment) || has_key_token(segment) || KEY_PREFIX_SEGMENT.test(segment)) return true;
  return segment.split('-').some((piece) => {
    if (piece.length < 6 || WORD_DIGITS.test(piece)) return false;
    const mixed = /[A-Za-z]/.test(piece) && /\d/.test(piece);
    const base64 = /[a-z]/.test(piece) && /[A-Z]/.test(piece) && /\d/.test(piece) && (piece.length % 4 === 0 || piece.endsWith('='));
    return mixed || base64;
  });
}

/** Every surface name passes find_value_in_name (gate rules on the name as written and as read, secrets scan, key tokens); a name with a finding is replaced by `<kind> at file:line`, and the surface is then matched by position. */
/** A file path holds a value (an IP or id in a folder or file name; a hostname-shaped `config.local.ts` is not one). */
export const has_value_in_path = (file: string): boolean => file.split('/').some((segment) => find_value_in_name(segment, undefined, ['hostname']) || find_value_in_name(segment.replace(/\.[^.]+$/, ''), undefined, ['hostname']));

function screen_name(surface: Surface): Surface {
  // the surface is only listed for a human, and its path is shown as a placeholder
  if (has_value_in_path(surface.file)) {
    return { kind: surface.kind, name: placeholder_name(surface.kind, WITHHELD_PATH, surface.line), file: WITHHELD_PATH, line: surface.line, source_kind: surface.source_kind, placeholder: true, path_withheld: true };
  }
  const clean_route = (path: string): string => path.replace(/[?#].*$/, '').split('/').map((segment) => (is_opaque_segment(segment) ? ':param' : segment)).join('/');
  const name = surface.kind === 'http-route' ? clean_route(surface.name) : surface.name;
  // the prefix passes the same screen as the path (#124): a value in it, alone or joined to the path, withholds the surface exactly as one in the path would
  const prefix = surface.prefix === undefined ? undefined : clean_route(surface.prefix);
  if (!find_value_in_name(name) && (prefix === undefined || (!find_value_in_name(prefix) && !find_value_in_name(prefix + name)))) return { ...surface, name, ...(prefix !== undefined && { prefix }) };
  const { value: _value, prefix: _prefix, ...rest } = surface;
  return { ...rest, name: placeholder_name(surface.kind, surface.file, surface.line), placeholder: true };
}

const NAMED_KINDS = new Set<Surface['kind']>(['scheduled-job', 'alert-rule', 'http-route', 'cli-command', 'cli-flag', 'ci-workflow', 'ci-job', 'background-task']);
/** The screened names the detectors find on each line of one file (1-based), so a literal that is one of them on that line is a name, not a value (#120). Withheld (placeholder) names are left out. */
export function find_surface_names(file: string, lines: string[]): Map<number, string[]> {
  const names = new Map<number, string[]>();
  for (const detector of SURFACE_DETECTORS.filter((found) => found.applies(file))) {
    for (const surface of detector.detect(file, lines).map(screen_name)) {
      if (surface.placeholder || !NAMED_KINDS.has(surface.kind)) continue;
      names.set(surface.line, [...(names.get(surface.line) ?? []), surface.name]);
    }
  }
  return names;
}

// route text in prose (#125): a line whose first text is a line comment, `#` for these languages and `//` for the rest
const HASH_COMMENT_FILE = /\.(?:py|pyi|rb|sh|bash|zsh)$/;
const is_comment_line = (file: string, text: string): boolean => (HASH_COMMENT_FILE.test(file) ? /^\s*#/ : /^\s*\/\//).test(text);

// a file that mounts or declares a router, though it holds no route itself
const ROUTER_SYNTAX = /include_router|APIRouter|\.use\(|Router\(/;

/** An ignore entry is a path prefix, or a glob (`*` within a folder, `**` across folders). */
export function is_ignored(file: string, ignore: string[]): boolean {
  return ignore.some((entry) => {
    const pattern = entry.replace(/^\.\//, '');
    if (!/[*?]/.test(pattern)) return file === pattern || file.startsWith(pattern.endsWith('/') ? pattern : `${pattern}/`);
    const source = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\/\*\*$/, '/@@REST@@').replace(/\*\*\/?/g, '@@GLOB@@').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/@@GLOB@@/g, '(?:.*/)?').replace('@@REST@@', '.*');
    return new RegExp(`^${source}$`).test(file);
  });
}

export async function detect_surfaces(options: { repo_root: string; docs_root: string; cold_root?: string; ignore?: string[] }): Promise<Surface[]> {
  const { repo_root, docs_root } = options;
  const docs_prefix = relative(repo_root, docs_root).split('\\').join('/') + '/';
  const cold_prefix = options.cold_root ? options.cold_root.replace(/^\.\//, '').replace(/\/?$/, '/') : undefined;
  const seen = new Set<string>();
  const surfaces: Surface[] = [];
  // surfaces wait unscreened until every file is read: a route's prefix may be mounted in another file (#124)
  const found: Surface[] = [];
  const router_facts: RouterFacts[] = [];
  const tracked_files = list_tracked_files(repo_root).sort();
  for (const file of tracked_files) {
    if (file.startsWith(docs_prefix) || (cold_prefix && file.startsWith(cold_prefix)) || NOT_CODE.test(file) || NOT_OWN_CODE.test(file) || TEST_FILE.test(file) || is_ignored(file, options.ignore ?? [])) continue;
    const detectors = SURFACE_DETECTORS.filter((detector) => detector.applies(file));
    if (!detectors.length) continue;
    const text = await read_code_file(repo_root, file);
    if (text === undefined || GENERATED.test(text.split('\n', 8).join('\n'))) continue;
    const lines = text.split('\n');
    // a route in a docstring, block comment or line comment is documentation, not a route the file serves; a file the lexer gives up on marks nothing (today's behaviour)
    const prose = find_block_lines(text, file);
    const is_prose_route = (surface: Surface): boolean => surface.kind === 'http-route' && (prose.has(surface.line - 1) || is_comment_line(file, lines[surface.line - 1] ?? ''));
    const own = detectors.flatMap((detector) => detector.detect(file, lines)).filter((surface) => !is_prose_route(surface));
    found.push(...own);
    if (has_router_syntax(file) && (own.some((surface) => surface.kind === 'http-route') || ROUTER_SYNTAX.test(text))) {
      router_facts.push(extract_router_facts(file, lines, own.filter((surface) => surface.kind === 'http-route').map((surface) => surface.line), (index) => prose.has(index) || is_comment_line(file, lines[index] ?? '')));
    }
  }
  const prefixes = resolve_route_prefixes(router_facts, new Set(tracked_files));
  for (const item of found) {
    const prefix = item.kind === 'http-route' ? prefixes.get(`${item.file}\0${item.line}`) : undefined;
    const surface = screen_name(prefix === undefined ? item : { ...item, prefix });
    const key = `${surface.kind}\0${surface.name}\0${item.file}\0${surface.line}`;
    if (!seen.has(key)) { seen.add(key); surfaces.push(surface); }
  }
  return surfaces;
}

/** Never a module (#127 review): credential stores, key and env files, and any path segment naming a secret, credential, password or token. Fails closed: `tokenizer.ts` is left out too. */
const SENSITIVE_FILE = /(?:^|\/)(?:\.(?:aws|ssh|gnupg|docker|kube)\/|[^/]*(?:secret|credential|password|passwd|token|private[-_]?key|service[-_]?account)[^/]*(?:\/|$)|(?:\.env|\.pgpass|\.htpasswd|\.npmrc|\.pypirc|\.netrc|\.git-credentials)(?:\..*)?$|id_(?:rsa|dsa|ecdsa|ed25519)[^/]*$|[^/]*\.(?:env|pem|key|crt|cer|p12|pfx|jks|keystore|tfvars|tfstate|kdbx|ovpn)(?:\.[^/]*)?$)/i;
const is_outside_link = (repo_root: string, file: string): boolean => {
  try { return lstatSync(join(repo_root, file)).isSymbolicLink() && !realpathSync(join(repo_root, file)).startsWith(realpathSync(repo_root) + sep); } catch { return true; }
};
const MIGRATION = /(^|\/)(?:migrations?|alembic\/versions|db\/migrate)\//;
/** Module surfaces (#127): tracked own source files that match `include` and not `exclude`, with at least `min_lines` non-blank lines. Tests, generated code, migrations and vendored code are never modules. A path that holds a value is counted, never named. */
export async function detect_modules(options: { repo_root: string; docs_root: string; cold_root?: string; modules: ModulesConfig; ignore?: string[] }): Promise<{ files: string[]; withheld: number }> {
  const { repo_root, modules } = options;
  const docs_prefix = relative(repo_root, options.docs_root).split('\\').join('/') + '/';
  const cold_prefix = options.cold_root ? options.cold_root.replace(/^\.\//, '').replace(/\/?$/, '/') : undefined;
  const files: string[] = [];
  let withheld = 0;
  const slashes = (glob: string): string => glob.replace(/\\/g, '/');
  const include = modules.include.map((glob) => (glob === '**' ? '**/*' : slashes(glob)));
  const exclude = modules.exclude.map(slashes);
  for (const file of list_tracked_files(repo_root).sort()) {
    if (file.startsWith(docs_prefix) || (cold_prefix && file.startsWith(cold_prefix)) || NOT_CODE.test(file) || NOT_OWN_CODE.test(file) || TEST_FILE.test(file) || MIGRATION.test(file)) continue;
    if (SENSITIVE_FILE.test(file) || is_outside_link(repo_root, file) || !is_ignored(file, include) || is_ignored(file, exclude)) continue;
    if (is_ignored(file, options.ignore ?? [])) { withheld++; continue; }
    const text = await read_code_file(repo_root, file);
    if (text === undefined || GENERATED.test(text.split('\n', 8).join('\n')) || text.split('\n').filter((line) => line.trim()).length < modules.min_lines) continue;
    if (has_value_in_path(file)) withheld++;
    else files.push(file);
  }
  return { files, withheld };
}
