/**
 * Route prefixes (#124): the decorator or call writes only the local path (`/{item_id}`); the router it hangs on is declared
 * with a prefix (`APIRouter(prefix=...)`) and mounted with another (`include_router(r, prefix=...)`, `app.use('/p', r)`), often
 * in a different file. One regex pass per file collects the facts; resolve_route_prefixes joins them across files. A link that
 * does not resolve (unknown import, non-literal prefix, a router mounted twice) leaves the route with no prefix: the local path.
 */
import { dirname, posix } from 'path';
import { read_call } from './detectors.js';

/** A prefix as far as the code tells: a literal, or UNKNOWN when the code gives one we cannot read. */
const UNKNOWN = Symbol('unknown');
type Prefix = string | typeof UNKNOWN;
interface Binding { module: string; symbol?: string; whole?: boolean }
interface Mount { parent: string; reference: string; prefix: Prefix }
export interface RouterFacts {
  file: string;
  /** Router variable -> its own prefix. */
  decls: Map<string, Prefix>;
  mounts: Mount[];
  /** Local name -> what it imports. */
  imports: Map<string, Binding>;
  /** 1-based route line -> the variable the route hangs on. */
  owners: Map<number, string>;
}

const PY_FILE = /\.py$/;
const JS_FILE = /\.(?:[cm]?[jt]sx?)$/;
export const has_router_syntax = (file: string): boolean => PY_FILE.test(file) || JS_FILE.test(file);

const read_literal = (call: string, key: RegExp, any: RegExp): Prefix | undefined => {
  const literal = key.exec(call);
  return literal ? literal[2]! : any.test(call) ? UNKNOWN : undefined;
};
const read_py_prefix = (call: string): Prefix | undefined => read_literal(call, /\bprefix\s*=\s*(['"])([^'"]*)\1(?=\s*[,)])/, /\bprefix\s*=/);
const read_js_prefix = (text: string): Prefix => (/^(['"`])(\/[^'"`$]*)\1$/.exec(text.trim())?.[2] ?? UNKNOWN);

/** Split a call's arguments at top-level commas. */
function parse_args(text: string): string[] {
  const args: string[] = [];
  let depth = 0, quote = '', start = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (quote) { if (char === '\\') i++; else if (char === quote) quote = ''; continue; }
    if (/['"`]/.test(char)) quote = char;
    else if (/[([{]/.test(char)) depth++;
    else if (/[)\]}]/.test(char)) { if (depth-- === 0) { args.push(text.slice(start, i)); return args.map((arg) => arg.trim()); } }
    else if (char === ',' && depth === 0) { args.push(text.slice(start, i)); start = i + 1; }
  }
  args.push(text.slice(start));
  return args.map((arg) => arg.trim());
}

function read_py_imports(lines: string[], is_prose: (index: number) => boolean): Map<string, Binding> {
  const imports = new Map<string, Binding>();
  for (let i = 0; i < lines.length; i++) {
    if (is_prose(i)) continue;
    const from = /^\s*from\s+(\.*[\w.]*)\s+import\s+(.*)$/.exec(lines[i]!);
    if (from) {
      let names = from[2]!;
      // `from x import (\n a,\n b,\n)`
      if (names.includes('(') && !names.includes(')')) for (let j = i + 1; j < Math.min(lines.length, i + 40); j++) { names += ' ' + lines[j]!; if (lines[j]!.includes(')')) break; }
      for (const item of names.replace(/#.*$/, '').split(',')) {
        const match = /^\s*([\w]+)(?:\s+as\s+(\w+))?\s*$/.exec(item.replace(/[()]/g, ''));
        if (match) imports.set(match[2] ?? match[1]!, { module: from[1]!, symbol: match[1]! });
      }
      continue;
    }
    const plain = /^\s*import\s+([\w.]+)(?:\s+as\s+(\w+))?\s*$/.exec(lines[i]!);
    if (plain) imports.set(plain[2] ?? plain[1]!, { module: plain[1]!, whole: true });
  }
  return imports;
}

function read_js_imports(lines: string[], is_prose: (index: number) => boolean): Map<string, Binding> {
  const imports = new Map<string, Binding>();
  const add_names = (names: string, module: string): void => {
    for (const item of names.split(',')) {
      const match = /^\s*(\w+)(?:\s*(?:as|:)\s*(\w+))?\s*$/.exec(item);
      if (match) imports.set(match[2] ?? match[1]!, { module, symbol: match[1]! });
    }
  };
  for (let i = 0; i < lines.length; i++) {
    if (is_prose(i)) continue;
    const text = lines[i]!;
    const esm = /^\s*import\s+(?:(\w+)\s*,?\s*)?(?:\*\s+as\s+(\w+)|\{([^}]*)\})?\s*from\s*['"]([^'"]+)['"]/.exec(text);
    if (esm) {
      if (esm[1]) imports.set(esm[1], { module: esm[4]!, whole: true });
      if (esm[2]) imports.set(esm[2], { module: esm[4]!, whole: true });
      if (esm[3]) add_names(esm[3], esm[4]!);
      continue;
    }
    const cjs = /^\s*(?:const|let|var)\s+(?:(\w+)|\{([^}]*)\})\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)\s*;?\s*$/.exec(text);
    if (cjs) { if (cjs[1]) imports.set(cjs[1], { module: cjs[3]!, whole: true }); else add_names(cjs[2]!, cjs[3]!); }
  }
  return imports;
}

/** Collect one file's router facts. `route_lines` are the 1-based lines of the http-route surfaces found in it; `is_prose` marks docstring and comment lines (0-based), which declare nothing. */
export function extract_router_facts(file: string, lines: string[], route_lines: number[], is_prose: (index: number) => boolean): RouterFacts {
  const py = PY_FILE.test(file);
  const facts: RouterFacts = { file, decls: new Map(), mounts: [], imports: py ? read_py_imports(lines, is_prose) : read_js_imports(lines, is_prose), owners: new Map() };
  for (const line of route_lines) {
    const owner = (py ? /@(\w+)\.(?:\w+)\(|\b(\w+)\.add_url_rule\(/ : /\b(\w+)\.(?:get|post|put|patch|delete)\s*\(/).exec(lines[line - 1] ?? '');
    const name = owner?.[1] ?? owner?.[2];
    if (name) facts.owners.set(line, name);
  }
  lines.forEach((text, i) => {
    if (is_prose(i)) return;
    if (py) {
      const decl = /^\s*(\w+)\s*(?::[^=]+)?=\s*(?:\w+\.)*APIRouter\(/.exec(text);
      if (decl) facts.decls.set(decl[1]!, read_py_prefix(read_call(lines, i)) ?? '');
      const mount = /\b(\w+)\.include_router\(\s*([\w.]+)\s*[,)]/.exec(text);
      if (mount) facts.mounts.push({ parent: mount[1]!, reference: mount[2]!, prefix: read_py_prefix(read_call(lines, i)) ?? '' });
      return;
    }
    const decl = /^\s*(?:const|let|var)\s+(\w+)\s*=\s*(?:new\s+)?(?:\w+(?:\([^)]*\))?\.)?Router\(/.exec(text);
    if (decl) facts.decls.set(decl[1]!, '');
    const use = /\b(\w+)\.use\(\s*(['"`][^'"`]*['"`])\s*,(.*)$/.exec(text);
    if (!use) return;
    const last = parse_args(use[3]!).pop() ?? '';
    const required = /^require\(\s*['"]([^'"]+)['"]\s*\)(?:\.(\w+))?$/.exec(last);
    // a call mounted inline (`require('./x')`) is bound under a name no other line can use
    const reference = required ? `${required[1]}\0${required[2] ?? ''}` : /^[\w.]+$/.test(last) ? last : undefined;
    if (reference) facts.mounts.push({ parent: use[1]!, reference, prefix: read_js_prefix(use[2]!) });
  });
  return facts;
}

const JS_EXTENSIONS = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '/index.ts', '/index.js', '/index.mjs', '/index.cjs'];
/** The tracked file a module name points at, or undefined when it points at none or at several. */
function resolve_module(from: string, module: string, tracked: Set<string>): string | undefined {
  if (!PY_FILE.test(from)) {
    if (!module.startsWith('.')) return undefined;
    const target = posix.join(dirname(from), module);
    // `./x.js` is written for an `x.ts` source
    return [target, target.replace(/\.[cm]?js$/, '')].flatMap((base) => JS_EXTENSIONS.map((extension) => base + extension)).find((path) => tracked.has(path) && path !== from);
  }
  const dots = /^\.*/.exec(module)![0].length;
  const path = module.slice(dots).replace(/\./g, '/');
  const candidates = (base: string): string[] => (path ? [`${base}${path}.py`, `${base}${path}/__init__.py`] : [`${base}__init__.py`]);
  if (dots) {
    const up = posix.join(dirname(from), ...Array(dots - 1).fill('..'));
    return candidates(up === '.' ? '' : `${up}/`).find((found) => tracked.has(found));
  }
  // an absolute import may sit under a source root (`backend/app/x.py` imported as `app.x`): match by suffix, nearest to the importer first
  const found = [...tracked].filter((file) => candidates('').some((suffix) => file === suffix || file.endsWith(`/${suffix}`)));
  if (found.length <= 1) return found[0];
  const shared = (file: string): number => { const a = file.split('/'), b = from.split('/'); let count = 0; while (count < a.length && a[count] === b[count]) count++; return count; };
  const best = Math.max(...found.map(shared));
  const nearest = found.filter((file) => shared(file) === best);
  return nearest.length === 1 ? nearest[0] : undefined;
}

/** The router node (`file\0variable`) a reference in `facts.file` names, or undefined. */
function resolve_ref(reference: string, facts: RouterFacts, all: Map<string, RouterFacts>, tracked: Set<string>): string | undefined {
  const py = PY_FILE.test(facts.file);
  const inline = reference.includes('\0') ? reference.split('\0') : undefined;
  const parts = inline ? [] : reference.split('.');
  // the longest leading dotted name that is an import (`import a.b` binds `a.b`), else the first word
  const head_length = inline ? 0 : Math.max(1, ...parts.map((_, i) => (facts.imports.has(parts.slice(0, i + 1).join('.')) ? i + 1 : 0)));
  const head = inline ? undefined : facts.imports.get(parts.slice(0, head_length).join('.'));
  const rest = parts.slice(head_length);
  const target_node = (file: string, variable: string | undefined): string | undefined => {
    const target = all.get(file);
    const only = target && target.decls.size === 1 ? [...target.decls.keys()][0] : undefined;
    const name = variable ?? only;
    return name ? `${file}\0${name}` : undefined;
  };
  if (inline) { const file = resolve_module(facts.file, inline[0]!, tracked); return file && target_node(file, inline[1] || undefined); }
  if (!head) return rest.length ? undefined : `${facts.file}\0${reference}`;
  if (py) {
    // `from pkg import mod` (mod is a module: `mod.router`) or `from pkg.mod import router`
    const as_module = head.symbol && !head.whole ? resolve_module(facts.file, `${head.module}${head.module.endsWith('.') ? '' : '.'}${head.symbol}`, tracked) : head.whole ? resolve_module(facts.file, head.module, tracked) : undefined;
    if (as_module) return rest.length === 1 ? `${as_module}\0${rest[0]}` : undefined;
    const file = resolve_module(facts.file, head.module, tracked);
    return file && !rest.length && head.symbol ? `${file}\0${head.symbol}` : undefined;
  }
  const file = resolve_module(facts.file, head.module, tracked);
  if (!file) return undefined;
  if (head.symbol && !head.whole) return rest.length ? undefined : target_node(file, head.symbol);
  return target_node(file, rest.length === 1 ? rest[0] : rest.length ? '' : undefined);
}

const build_prefix = (base: string, next: string): string => (base.replace(/\/+$/, '') + (next && !next.startsWith('/') ? `/${next}` : next)).replace(/\/+$/, '');

/** Per route (`file\0line`), the full prefix its router is mounted under, for the routes whose chain resolves. */
export function resolve_route_prefixes(facts_list: RouterFacts[], tracked: Set<string>): Map<string, string> {
  const all = new Map(facts_list.map((facts) => [facts.file, facts]));
  const own = new Map<string, Prefix>();
  const parents = new Map<string, { parent: string; prefix: Prefix }[]>();
  for (const facts of facts_list) {
    for (const [variable, prefix] of facts.decls) own.set(`${facts.file}\0${variable}`, prefix);
    for (const mount of facts.mounts) {
      const child = resolve_ref(mount.reference, facts, all, tracked);
      if (child) parents.set(child, [...(parents.get(child) ?? []), { parent: `${facts.file}\0${mount.parent}`, prefix: mount.prefix }]);
    }
  }
  const prefix_of = (node: string, seen: Set<string>): string | undefined => {
    if (seen.has(node)) return undefined;
    const own_prefix = own.get(node) ?? '';
    const links = parents.get(node) ?? [];
    if (own_prefix === UNKNOWN || links.length > 1 || links[0]?.prefix === UNKNOWN) return undefined;
    const above = links[0] ? prefix_of(links[0].parent, new Set([...seen, node])) : '';
    return above === undefined ? undefined : build_prefix(build_prefix(above, links[0] ? (links[0].prefix as string) : ''), own_prefix);
  };
  const found = new Map<string, string>();
  for (const facts of facts_list) {
    for (const [line, variable] of facts.owners) {
      const prefix = prefix_of(`${facts.file}\0${variable}`, new Set());
      if (prefix) found.set(`${facts.file}\0${line}`, prefix);
    }
  }
  return found;
}
