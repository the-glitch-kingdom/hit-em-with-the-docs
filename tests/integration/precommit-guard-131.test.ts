import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { execFileSync, spawnSync } from 'child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';

// #131: the lifecycle guard also runs as `hewtd guard --staged` in the git pre-commit block, so unattended
// writers and plain `git rm` are covered. Warns (exit 0) by default; reconcile.require_guard blocks.
const CLI = join(resolve(__dirname, '../..'), 'dist/cli/index.js');
const OLD_CLI = '/tmp/claude-1000/s/028127564594/scratchpad/base-380/dist/cli/index.js';
const DOC = (title: string) => `---\ntitle: ${title}\ntier: guide\nstatus: active\nlast_updated: '2026-01-01'\ndomains:\n  - architecture\n---\n\n# ${title}\n\nBody of ${title}.\n`;
let root: string;
let home: string;

const g = (...a: string[]) => execFileSync('git', ['-c', 'user.name=Ann', '-c', 'user.email=t@t', ...a], { cwd: root, encoding: 'utf-8' }).trim();
const hewtd = (args: string[], cli = CLI) => spawnSync('node', [cli, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, HOME: home } });
const guard = (...extra: string[]) => hewtd(['guard', '--staged', ...extra]);
const put = (rel: string, text: string) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), text); };
const set_config = (reconcile: object, enforcement: object = {}) => put('.claude/hit-em-with-the-docs.json', JSON.stringify({ reconcile, enforcement }));
const all = (r: { stdout: string; stderr: string }) => `${r.stdout}\n${r.stderr}`;

beforeAll(() => { if (!existsSync(CLI)) throw new Error('run `npm run build` before the integration tests'); });
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'guard-131-'));
  home = mkdtempSync(join(tmpdir(), 'guard-131-home-'));
  put('.documentation/architecture/a.md', DOC('Alpha'));
  put('.documentation/architecture/b.md', DOC('Beta'));
  put('.gitignore', 'node_modules/\n.hewtd/\n');
  g('init', '-q');
  expect(hewtd(['index']).status).toBe(0);
  g('add', '-A'); g('commit', '-qm', 'init');
});
afterEach(() => { for (const dir of [root, home]) rmSync(dir, { recursive: true, force: true }); });

describe('staged doc deletion', () => {
  it('warns and exits 0 by default, naming the doc', () => {
    g('rm', '-q', '.documentation/architecture/a.md');
    const r = guard();
    expect(r.status).toBe(0);
    expect(all(r)).toContain('architecture/a.md');
  });
  it('blocks (exit 1) when reconcile.require_guard is true; --hook exits 3', () => {
    set_config({ require_guard: true });
    g('rm', '-q', '.documentation/architecture/a.md');
    expect(guard().status).toBe(1);
    expect(guard('--hook').status).toBe(3);
  });
  it('a rename into archive/ passes, even when the archive stamp rewrites the file', () => {
    set_config({ require_guard: true });
    mkdirSync(join(root, '.documentation/architecture/archive'), { recursive: true });
    g('mv', '.documentation/architecture/a.md', '.documentation/architecture/archive/a.md');
    expect(guard().status).toBe(0);
    expect(all(guard())).not.toContain('a.md');
    g('commit', '-qm', 'archive');
    g('rm', '-q', '-f', '.documentation/architecture/b.md');
    put('.documentation/architecture/archive/b.md', `---\narchived_from: architecture/b.md\n---\n\n# totally different\n`);
    g('add', '-A');
    expect(guard().status).toBe(0);
  });
  it('an unrelated same-named file added under archive/ is not an archive move (review)', () => {
    set_config({ require_guard: true });
    mkdirSync(join(root, '.documentation/architecture/ops'), { recursive: true });
    g('rm', '-q', '-f', '.documentation/architecture/b.md');
    put('.documentation/archive/b.md', '# unrelated\n');
    g('add', '-A');
    expect(all(guard())).toContain('architecture/b.md');
    expect(guard().status).toBe(1);
  });
  it('a doc outside the docs root and a doc already in archive/ are not flagged', () => {
    set_config({ require_guard: true });
    put('notes/x.md', '# x\n'); put('.documentation/architecture/archive/old.md', '# old\n');
    g('add', '-A'); g('commit', '-qm', 'more');
    g('rm', '-q', 'notes/x.md', '.documentation/architecture/archive/old.md');
    expect(guard().status).toBe(0);
  });
  it('enforcement.block_doc_deletion false opts out', () => {
    set_config({ require_guard: true }, { block_doc_deletion: false });
    g('rm', '-q', '.documentation/architecture/a.md');
    expect(guard().status).toBe(0);
  });
});

describe('staged generated index', () => {
  it('a hand-edited INDEX.md warns by default, blocks with require_guard', () => {
    put('.documentation/architecture/INDEX.md', `${readFileSync(join(root, '.documentation/architecture/INDEX.md'), 'utf8')}\n| hand | row |\n`);
    g('add', '-A');
    const r = guard();
    expect(r.status).toBe(0);
    expect(all(r)).toContain('architecture/INDEX.md');
    set_config({ require_guard: true });
    expect(guard().status).toBe(1);
  });
  it('an index that matches a fresh render of the staged tree passes (a date line aside)', () => {
    set_config({ require_guard: true });
    put('.documentation/architecture/c.md', DOC('Gamma'));
    expect(hewtd(['index']).status).toBe(0);
    g('add', '-A');
    expect(guard().status).toBe(0);
  });
  it('is judged against the STAGED tree, not the working tree', () => {
    set_config({ require_guard: true });
    put('.documentation/architecture/c.md', DOC('Gamma'));
    expect(hewtd(['index']).status).toBe(0);
    g('add', '-A');
    put('.documentation/architecture/a.md', DOC('Alpha Renamed')); // unstaged: the staged index is still right
    expect(guard().status).toBe(0);
    // staging only the index, not the doc it lists, is a stale index
    g('reset', '-q', '.documentation/architecture/c.md');
    expect(guard().status).toBe(1);
  });
  it('enforcement.block_index_edits false opts out', () => {
    set_config({ require_guard: true }, { block_index_edits: false });
    put('.documentation/architecture/INDEX.md', 'hand written\n');
    g('add', '-A');
    expect(guard().status).toBe(0);
  });
  it('nothing staged: exits 0 quietly', () => { const r = guard(); expect(r.status).toBe(0); expect(all(r).trim()).toBe(''); });
});

describe('pre-commit block', () => {
  const install = () => expect(hewtd(['hooks', 'install']).status).toBe(0);
  const commit = () => spawnSync('git', ['-c', 'user.name=Ann', '-c', 'user.email=t@t', 'commit', '-qm', 'x'], { cwd: root, encoding: 'utf8', env: { ...process.env, HOME: home } });
  const use_cli = (cli: string) => { put('node_modules/.bin/hewtd', `#!/bin/sh\nexec node ${cli} "$@"\n`); chmodSync(join(root, 'node_modules/.bin/hewtd'), 0o755); };
  it('hooks install writes the guard line; an old block is upgraded in place', () => {
    put('.git/hooks/pre-commit', '#!/bin/sh\n# >>> hewtd secrets >>>\nnpx --no-install hewtd secrets --staged || exit 1\nnpx --no-install hewtd reconcile --changed --check --cached || exit 1\n# <<< hewtd secrets <<<\n');
    chmodSync(join(root, '.git/hooks/pre-commit'), 0o755);
    install();
    expect(readFileSync(join(root, '.git/hooks/pre-commit'), 'utf8')).toContain('hewtd guard --staged');
  });
  it('blocks a commit that deletes a doc when require_guard is true, and lets it through by default', () => {
    use_cli(CLI); install();
    g('rm', '-q', '.documentation/architecture/a.md');
    expect(commit().status).toBe(0);
    g('reset', '-q', '--hard', 'HEAD~1');
    set_config({ require_guard: true });
    g('rm', '-q', '.documentation/architecture/a.md');
    const blocked = commit();
    expect(blocked.status).not.toBe(0);
    expect(blocked.stdout + blocked.stderr).toContain('architecture/a.md');
  });
  it('version skew: an older hewtd (3.8.0, no guard command) never blocks the commit', () => {
    if (!existsSync(OLD_CLI)) return;
    use_cli(OLD_CLI); install();
    g('rm', '-q', '.documentation/architecture/a.md');
    const r = commit();
    expect(r.status, r.stdout + r.stderr).toBe(0);
  });
  it('upgrade-check reports a block without the guard line and how to refresh it', () => {
    put('.git/hooks/pre-commit', '#!/bin/sh\n# >>> hewtd secrets >>>\nnpx --no-install hewtd secrets --staged || exit 1\nnpx --no-install hewtd reconcile --changed --check --cached || exit 1\n# <<< hewtd secrets <<<\n');
    const items = JSON.parse(hewtd(['upgrade-check', '--json']).stdout).items as Array<{ id: string; status: string; fixable: boolean; detail: string[] }>;
    const hook = items.find((item) => item.id === 'hook')!;
    expect(hook).toMatchObject({ status: 'action', fixable: true });
    expect(hook.detail.join('\n')).toContain('hewtd guard --staged');
    expect(hook.detail.join('\n')).toContain('hewtd hooks install');
  });
});
