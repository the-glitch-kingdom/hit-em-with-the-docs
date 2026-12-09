// #125: decorator-shaped text in docstrings, block comments and line comments is not a route the file serves.
import { describe, it, expect, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detect_surfaces } from '../../../src/core/coverage/surfaces/index.js';

const repos: string[] = [];
const routes_of = async (files: Record<string, string>): Promise<string[]> => {
  const repo = mkdtempSync(join(tmpdir(), 'route-prose-'));
  repos.push(repo);
  mkdirSync(join(repo, '.documentation'), { recursive: true });
  for (const [path, text] of Object.entries(files)) { mkdirSync(join(repo, path, '..'), { recursive: true }); writeFileSync(join(repo, path), text); }
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['add', '-A'], { cwd: repo });
  execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@a', 'commit', '-qm', 'i'], { cwd: repo });
  const surfaces = await detect_surfaces({ repo_root: repo, docs_root: join(repo, '.documentation') });
  return surfaces.filter((surface) => surface.kind === 'http-route').map((surface) => `${surface.file}:${surface.line} ${surface.name}`).sort();
};
afterAll(() => { for (const repo of repos) rmSync(repo, { recursive: true, force: true }); });

describe('route-shaped text in prose declares no route', () => {
  it('a docstring usage example is skipped, a real decorator after it is kept', async () => {
    const text = 'def require_role(*roles):\n    """Usage:\n        @router.get("/admin/users")\n        @require_role("admin")\n    """\n\n@router.get("/real")\ndef real():\n    pass\n';
    expect(await routes_of({ 'app/guard.py': text })).toEqual(['app/guard.py:7 /real']);
  });
  it('a # comment line in python and a // comment line in typescript are skipped', async () => {
    const py = '# @router.get("/commented")\n    # @app.route("/indented")\n@router.get("/live")\ndef f(): pass\n';
    const ts = "// app.get('/commented', handler);\n  // router.post('/indented', handler);\napp.get('/live', handler);\n";
    expect(await routes_of({ 'a/v.py': py, 'a/s.ts': ts })).toEqual(['a/s.ts:3 /live', 'a/v.py:3 /live']);
  });
  it('a block comment in typescript is skipped', async () => {
    const ts = "/**\n * Example:\n *   app.get('/in-block', handler)\n */\napp.get('/after', handler);\n";
    expect(await routes_of({ 'a/s.ts': ts })).toEqual(['a/s.ts:5 /after']);
  });
  it('a trailing comment after real code does not hide the route', async () => {
    expect(await routes_of({ 'a/s.ts': "app.get('/real', h); // note\n" })).toEqual(['a/s.ts:1 /real']);
  });
  it('a file the lexer gives up on keeps today\'s behaviour (U+2028 in python: the docstring route stays)', async () => {
    const text = 'def f():\n    """Usage:\n        @router.get("/admin/users")\n    """ #  \n';
    expect(await routes_of({ 'app/guard.py': text })).toEqual(['app/guard.py:3 /admin/users']);
  });
});
