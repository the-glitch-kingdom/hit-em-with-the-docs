// #127 review findings: invalid exclude, boundary-aware citations, ignored files held, sensitive and linked files, backslash globs.
import { describe, it, expect, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run_coverage } from '../../../src/core/coverage/coverage.js';
import { plugin_config_schema } from '../../../src/utils/config.js';

const repos: string[] = [];
const body = (lines: number): string => Array.from({ length: lines }, (_, i) => `export const v${i} = ${i};`).join('\n') + '\n';
const make_repo = (files: Record<string, string>, links: Record<string, string> = {}): string => {
  const repo = mkdtempSync(join(tmpdir(), 'modules-review-'));
  repos.push(repo);
  for (const [path, text] of Object.entries(files)) { mkdirSync(join(repo, path, '..'), { recursive: true }); writeFileSync(join(repo, path), text); }
  for (const [path, target] of Object.entries(links)) { mkdirSync(join(repo, path, '..'), { recursive: true }); symlinkSync(target, join(repo, path)); }
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['add', '-A'], { cwd: repo });
  execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@a', 'commit', '-qm', 'i'], { cwd: repo });
  return repo;
};
afterAll(() => { for (const repo of repos) rmSync(repo, { recursive: true, force: true }); });
const run = (repo: string, coverage: object) => run_coverage({ repo_root: repo, docs_root: join(repo, '.documentation'), config: plugin_config_schema.parse({ coverage }), today: '2026-12-09' });
const doc = (text: string): Record<string, string> => ({ '.documentation/y.md': `---\ntitle: y\ntier: guide\ndomains: [ops]\nstatus: active\n---\n# y\n\n${text}\n` });

describe('modules review (#127)', () => {
  it('an invalid exclude turns modules off instead of dropping the exclusion', () => {
    for (const exclude of ['lib/a.ts', ['lib/a.ts', 5]]) expect(plugin_config_schema.parse({ coverage: { modules: { include: ['lib/**'], exclude } } }).coverage.modules).toBeUndefined();
  });
  it('a path inside a longer path does not cite the file', async () => {
    const files = { 'lib/a.ts': body(20), 'lib/b.ts': body(20), ...doc('The module other/lib/a.ts is the billing adapter and handles retries for invoices. The file other/lib/b.ts.tsx is the billing adapter and handles retries.') };
    const report = await run(make_repo(files), { modules: { include: ['lib/**'] } });
    expect(report.modules!.explained).toBe(0);
    const real = await run(make_repo({ 'lib/a.ts': body(20), ...doc('The file lib/a.ts is the billing adapter and handles retries for invoices.') }), { modules: { include: ['lib/**'] } });
    expect(real.modules!.entries[0]!.grade).toBe('explained');
  });
  it('a file held by coverage.ignore is counted as held', async () => {
    const report = await run(make_repo({ 'lib/a.ts': body(20), 'lib/b.ts': body(20) }), { modules: { include: ['lib/**'] }, ignore: ['lib/a.ts'] });
    expect(report.modules).toMatchObject({ total: 1, held: 1 });
  });
  it('env, key and certificate files and links leaving the repo are never listed', async () => {
    const repo = make_repo({ 'lib/a.ts': body(20), 'lib/.env.production': body(20), 'lib/id_rsa': body(20), 'lib/server.pem': body(20) }, { 'lib/linked.ts': '/etc/hostname' });
    const report = await run(repo, { modules: { include: ['**'], min_lines: 1 } });
    expect(report.modules!.entries.map((entry) => entry.file)).toEqual(['lib/a.ts']);
  });
  it('a backslash include matches like a slash one', async () => {
    const report = await run(make_repo({ 'lib/sub/a.ts': body(20) }), { modules: { include: ['lib\\sub\\*'] } });
    expect(report.modules!.total).toBe(1);
  });
});
