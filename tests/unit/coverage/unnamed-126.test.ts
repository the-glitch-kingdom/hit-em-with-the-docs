// #126: a surface whose name is a placeholder can never be matched by a doc; it is reported as unnamed, outside the ratio.
import { describe, it, expect, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { list_graded_surfaces, run_coverage, render_coverage_table } from '../../../src/core/coverage/coverage.js';
import { plugin_config_schema } from '../../../src/utils/config.js';

const repos: string[] = [];
const make_repo = (files: Record<string, string>): string => {
  const repo = mkdtempSync(join(tmpdir(), 'unnamed-'));
  repos.push(repo);
  mkdirSync(join(repo, '.documentation/ops'), { recursive: true });
  writeFileSync(join(repo, '.documentation/ops/a.md'), '# a\n');
  for (const [path, text] of Object.entries(files)) { mkdirSync(join(repo, path, '..'), { recursive: true }); writeFileSync(join(repo, path), text); }
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['add', '-A'], { cwd: repo });
  execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@a', 'commit', '-qm', 'i'], { cwd: repo });
  return repo;
};
afterAll(() => { for (const repo of repos) rmSync(repo, { recursive: true, force: true }); });
const config = plugin_config_schema.parse({});
// a host-shaped route name holds a value, so screen_name replaces it with a placeholder; the value is built at run time
const host = ['svc', 'internal', 'example', 'com'].join('.');
const files = { 'app/h.ts': `app.get('/${host}/x', h);\napp.get('/plain', h);\n`, 'ops/crontab': '0 1 * * * x\n0 2 * * * /opt/bin/nightly_job\n', 'deploy/10.0.0.5/crontab': '0 1 * * * /opt/bin/rotate\n' };

describe('unnamed surfaces', () => {
  it('are split from the graded ones and carry kind, file and line only', async () => {
    const repo = make_repo(files);
    const result = await list_graded_surfaces({ repo_root: repo, docs_root: join(repo, '.documentation'), config });
    expect(result.graded.map((surface) => surface.name).sort()).toEqual(['/plain', 'nightly_job']);
    expect(result.unnamed.map((entry) => entry)).toEqual(expect.arrayContaining([{ kind: 'http-route', file: 'app/h.ts', line: 1 }, { kind: 'scheduled-job', file: 'ops/crontab', line: 1 }]));
    expect(result.unnamed).toHaveLength(2);
    expect(result.unnamed.every((entry) => Object.keys(entry).sort().join() === 'file,kind,line')).toBe(true);
    // a path that holds a value stays held, not unnamed
    expect(result.held.some((entry) => entry.reason === 'value in file path')).toBe(true);
  });
  it('are outside the ratio, listed in the text output and under unnamed in the report, never by name', async () => {
    const repo = make_repo(files);
    const report = await run_coverage({ repo_root: repo, docs_root: join(repo, '.documentation'), config, today: '2026-12-08' });
    expect(report.summary.total.total).toBe(2);
    expect(report.unnamed).toEqual({ total: 2, by_kind: { 'http-route': 1, 'scheduled-job': 1 }, entries: expect.any(Array) });
    expect(report.surfaces.some((surface) => surface.placeholder)).toBe(false);
    const text = render_coverage_table(report);
    expect(text).toContain('2 surface(s) unnamed');
    expect(text).toContain('app/h.ts:1');
    expect(text).toContain('ops/crontab:1');
    for (const output of [text, JSON.stringify({ ...report, held: undefined })]) { expect(output).not.toContain(host); expect(output).not.toMatch(/route at |scheduled job at /); }
  });
  it('a report without any has no unnamed line', async () => {
    const repo = make_repo({ 'app/h.ts': "app.get('/plain', h);\n" });
    const report = await run_coverage({ repo_root: repo, docs_root: join(repo, '.documentation'), config, today: '2026-12-08' });
    expect(report.unnamed.total).toBe(0);
    expect(render_coverage_table(report)).not.toContain('unnamed');
  });
});
