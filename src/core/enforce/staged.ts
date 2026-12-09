import { spawnSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join, relative } from 'path';
import { is_archived, is_generated_index_relative, type EnforcementPolicy } from './guard.js';
import { parse_frontmatter } from '../../utils/frontmatter.js';
import { regenerate_indexes } from '../../generators/regenerate.js';

// eslint-disable-next-line id-denylist -- child_process option name
const run_git = (repo_root: string, args: string[], input?: string) => spawnSync('git', ['-c', 'core.quotepath=off', ...args], { cwd: repo_root, encoding: 'utf8', input, maxBuffer: 256 * 1024 * 1024 });

export interface StagedGuardFindings {
  /** Docs (docs-relative posix paths) a staged change deletes outside archive/. */
  deleted_docs: string[];
  /** Staged generated INDEX/REGISTRY files (docs-relative) that differ from a fresh render of the staged tree. */
  stale_indexes: string[];
}

/** The generator stamps today's date into its frontmatter; it is not a content difference. */
const strip_stamp = (text: string): string => text.replace(/^last_updated: .*$/m, '').replace(/\r\n/g, '\n');

/**
 * The lifecycle guard's two rules over what is staged (#131), for the pre-commit hook. Each check runs only when a
 * matching file is staged (#108): the fresh render, which needs the whole staged docs tree, only when an index is staged.
 */
export async function check_staged_guard(repo_root: string, docs_root: string, policy: EnforcementPolicy): Promise<StagedGuardFindings> {
  const docs_rel = relative(repo_root, docs_root).split('\\').join('/');
  const under_docs = (path: string): string | undefined => (docs_rel ? (path.startsWith(`${docs_rel}/`) ? path.slice(docs_rel.length + 1) : undefined) : path);
  const diff = run_git(repo_root, ['diff', '--cached', '--name-status', '-M', '-z', '--diff-filter=ACDMR', '--', docs_rel || '.']);
  if (diff.status !== 0) throw new Error(`git diff --cached failed: ${diff.stderr.trim()}`);
  const parts = diff.stdout.split('\0');
  const deleted: string[] = [];
  const archived_origins = new Set<string>();
  const staged_indexes: string[] = [];
  for (let i = 0; i < parts.length && parts[i]; i++) {
    const status = parts[i]![0]!;
    const paths = status === 'R' || status === 'C' ? [parts[i + 1]!, parts[i + 2]!] : [parts[i + 1]!];
    i += paths.length;
    const [first, last] = [under_docs(paths[0]!), under_docs(paths[paths.length - 1]!)];
    if (last === undefined) continue;
    if (status === 'D' && first !== undefined) deleted.push(first);
    if (status === 'R' && is_archived(last)) archived_origins.add(first ?? '');
    // an add under archive/ is a move only when its archive stamp names the deleted doc
    if (status === 'A' && is_archived(last)) {
      const staged = run_git(repo_root, ['show', `:${paths[0]}`]);
      const from = staged.status === 0 ? parse_frontmatter<Record<string, unknown>>(staged.stdout).data.archived_from : undefined;
      if (typeof from === 'string') archived_origins.add(from);
    }
    if (status !== 'D' && is_generated_index_relative(last)) staged_indexes.push(last);
  }
  // archive stamps the file, so git may see a delete plus an add rather than a rename: an add under archive/ whose archived_from names the deleted doc is the move
  const deleted_docs = policy.blockDocDeletion
    ? deleted.filter((path) => /\.md$/.test(path) && !is_archived(path) && !is_generated_index_relative(path) && !archived_origins.has(path))
    : [];
  return { deleted_docs, stale_indexes: policy.blockIndexEdits && staged_indexes.length ? await find_stale_indexes(repo_root, docs_rel, staged_indexes) : [] };
}

/** Renders the indexes from a checkout of the STAGED docs tree in a scratch dir and lists the staged ones that differ. */
async function find_stale_indexes(repo_root: string, docs_rel: string, staged_indexes: string[]): Promise<string[]> {
  const scratch = mkdtempSync(join(tmpdir(), 'hewtd-guard-'));
  try {
    const listed = run_git(repo_root, ['ls-files', '-z', '--cached', '--', docs_rel || '.']);
    if (listed.status !== 0) throw new Error(`git ls-files failed: ${listed.stderr.trim()}`);
    const checkout = run_git(repo_root, ['checkout-index', `--prefix=${scratch}/`, '-z', '--stdin'], listed.stdout);
    if (checkout.status !== 0) throw new Error(`git checkout-index failed: ${checkout.stderr.trim()}`);
    const docs_scratch = join(scratch, docs_rel);
    const read_index = (path: string): string | undefined => (existsSync(join(docs_scratch, path)) ? readFileSync(join(docs_scratch, path), 'utf8') : undefined);
    const staged = new Map(staged_indexes.map((path) => [path, read_index(path)]));
    await regenerate_indexes({ docs_root: docs_scratch, silent: true });
    return staged_indexes.filter((path) => { const fresh = read_index(path); return fresh === undefined || strip_stamp(fresh) !== strip_stamp(staged.get(path) ?? ''); });
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}
