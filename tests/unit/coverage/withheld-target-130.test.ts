// #130: a facet that is only a value is never matched in code or shown, but a doc that already holds it still counts toward which doc is extended.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { plan_coverage_misses } from '../../../src/core/coverage/plan.js';
import { plugin_config_schema } from '../../../src/utils/config.js';

// built at run time so no real-shape secret literal sits in the repo
const pass = ['S3cr', '3tPass9'].join('');
let repo: string;
const write = (path: string, text: string): void => { mkdirSync(join(repo, path, '..'), { recursive: true }); writeFileSync(join(repo, path), text); };
const doc = (title: string, body: string): string => `---\ntitle: ${title}\ndomains:\n  - devops\ntier: guide\nlast_verified: "2026-01-01"\nsources:\n  - src/elsewhere.ts\n---\n\n# ${title}\n\n${body}\n`;
beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), 'withheld-target-'));
  write('.documentation/ops/worker.md', doc('Worker', `The worker starts with start_worker; its default is ${pass}.`));
  write('.documentation/ops/other.md', doc('Other', 'Nothing about workers here.'));
  write('src/boot.ts', `const DEFAULT_PASS = '${pass}';\nexport function start_worker() { return 1; }\n`);
  write('src/pool.ts', 'export function open_pool() { return 1; }\n');
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['add', '-A'], { cwd: repo });
  execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@a', 'commit', '-qm', 'i'], { cwd: repo });
});
afterAll(() => rmSync(repo, { recursive: true, force: true }));
const plan = (gaps: { id: string; query: string; facets: string[]; nearest_doc?: { path: string; facet_coverage: string; rank: number | null } }[]) => plan_coverage_misses({ repo_root: repo, docs_root: join(repo, '.documentation'), config: plugin_config_schema.parse({}), gaps, today: '2026-11-15' });

describe('withheld facets and the target doc', () => {
  it('the doc holding the value and a name is extended without the eval naming it, as when it does', async () => {
    const facets = [pass, 'start_worker', 'open_pool'];
    const bare = (await plan([{ id: 'w1', query: 'how does the worker start', facets }])).proposals[0]!;
    const near = (await plan([{ id: 'w1', query: 'how does the worker start', facets, nearest_doc: { path: 'ops/worker.md', facet_coverage: '2/3', rank: 1 } }])).proposals[0]!;
    expect([bare.kind, bare.doc]).toEqual(['extend', 'ops/worker.md']);
    expect([near.kind, near.doc]).toEqual([bare.kind, bare.doc]);
    expect(bare.withheld_facets).toBe(1);
    expect(bare.missing_facets).toEqual(['open_pool']);
  });
  it('a doc holding every other facet still does not cover the miss, and the value is never in the output', async () => {
    const result = await plan([{ id: 'w2', query: 'how does the worker start', facets: [pass, 'start_worker'] }]);
    const [proposal] = result.proposals;
    expect(proposal!.kind).toBe('extend');
    expect(proposal!.kind).not.toBe('covered');
    expect(JSON.stringify(result)).not.toContain(pass);
  });
  it('a doc that holds only the value, one of three facets, is not extended on it alone', async () => {
    write('.documentation/ops/other.md', doc('Other', `Only the default ${pass} is written here.`));
    write('.documentation/ops/worker.md', doc('Worker', 'Nothing here.'));
    const [proposal] = (await plan([{ id: 'w3', query: 'how does the worker start', facets: [pass, 'start_worker', 'open_pool'] }])).proposals;
    expect(proposal!.kind).toBe('new');
  });
});
