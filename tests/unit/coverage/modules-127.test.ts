// #127: opt-in `module` surfaces via coverage.modules, graded by citation plus explanation, reported apart from the ratio.
import { describe, it, expect, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run_coverage, render_coverage_table } from '../../../src/core/coverage/coverage.js';
import { plugin_config_schema } from '../../../src/utils/config.js';

const repos: string[] = [];
const body = (lines: number): string => Array.from({ length: lines }, (_, i) => `export const v${i} = ${i};`).join('\n') + '\n';
const doc = (name: string, sources: string[], text: string): [string, string] => [`.documentation/ops/${name}.md`, `---\ntitle: ${name}\ntier: guide\ndomains: [ops]\nstatus: active\nsources: [${sources.join(', ')}]\n---\n# ${name}\n\n${text}\n`];
const make_repo = (files: Record<string, string>): string => {
  const repo = mkdtempSync(join(tmpdir(), 'modules-'));
  repos.push(repo);
  for (const [path, text] of Object.entries(files)) { mkdirSync(join(repo, path, '..'), { recursive: true }); writeFileSync(join(repo, path), text); }
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['add', '-A'], { cwd: repo });
  execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@a', 'commit', '-qm', 'i'], { cwd: repo });
  return repo;
};
afterAll(() => { for (const repo of repos) rmSync(repo, { recursive: true, force: true }); });
const run = (repo: string, coverage: object) => run_coverage({ repo_root: repo, docs_root: join(repo, '.documentation'), config: plugin_config_schema.parse({ coverage }), today: '2026-12-09' });
const grade_of = (report: Awaited<ReturnType<typeof run>>, file: string) => report.modules?.entries.find((entry) => entry.file === file)?.grade;
const MODULES = { modules: { include: ['src/**'], exclude: ['src/skip/**'] } };

const files = {
  'src/limits.ts': 'export const MAX_UPLOAD_BYTES = 10;\n',
  'src/billing/invoice.ts': body(20),
  'src/billing/refund.ts': body(20),
  'src/billing/ledger.ts': body(20),
  'src/billing/tax.ts': body(20),
  'src/small.ts': body(3) + '\n\n\n\n\n\n\n\n\n\n\n\n\n\n',
  'src/skip/gone.ts': body(20),
  'src/api.test.ts': body(20),
  'src/gen.ts': '// @generated\n' + body(20),
  'src/migrations/001_init.ts': body(20),
  'src/node_modules/x.ts': body(20),
  'src/10.0.0.5/net.ts': body(20),
  'tests/unit/a.ts': body(20),
  ...Object.fromEntries([
    doc('explains', ['src/billing/invoice.ts'], 'The `invoice` module builds each customer invoice and sends it when the billing run fires every month.'),
    doc('names', [], 'See src/billing/refund.ts.'),
    doc('folder', ['src/billing/'], 'The billing folder holds the `ledger` module and the `tax` module, which compute totals for every invoice sent out.'),
  ]),
};

describe('coverage.modules (#127)', () => {
  it('unset: no modules key, no modules text, the headline and by_kind untouched', async () => {
    const repo = make_repo(files);
    const report = await run(repo, {});
    expect(report.modules).toBeUndefined();
    expect('modules' in JSON.parse(JSON.stringify(report))).toBe(false);
    expect(render_coverage_table(report)).not.toMatch(/module/i);
  });
  it('invalid config is off, never an error', () => {
    for (const modules of [{}, { include: [] }, { include: 'src' }, 5]) expect(plugin_config_schema.parse({ coverage: { modules } }).coverage.modules).toBeUndefined();
    expect(plugin_config_schema.parse({ coverage: { modules: { include: ['a'] } } }).coverage.modules).toEqual({ include: ['a'], exclude: [], min_lines: 15 });
  });
  it('lists included files of at least min_lines non-blank lines, never tests, generated, migrations, vendored or excluded', async () => {
    const repo = make_repo(files);
    const report = await run(repo, MODULES);
    const listed = report.modules!.entries.map((entry) => entry.file).sort();
    expect(listed).toEqual(['src/billing/invoice.ts', 'src/billing/ledger.ts', 'src/billing/refund.ts', 'src/billing/tax.ts']);
    // min_lines is honoured, and the always-excluded kinds stay out even when include names them
    const wide = await run(repo, { modules: { include: ['**'], min_lines: 3 } });
    const wide_files = wide.modules!.entries.map((entry) => entry.file);
    expect(wide_files).toContain('src/small.ts');
    for (const out of ['src/api.test.ts', 'src/gen.ts', 'src/migrations/001_init.ts', 'src/node_modules/x.ts', 'tests/unit/a.ts']) expect(wide_files).not.toContain(out);
  });

  it('never lists a credential store, key, env or secret-named file (review, #127)', async () => {
    const secret_files = ['.aws/credentials', 'infra/prod.tfvars', 'infra/terraform.tfstate', 'src/.pgpass', 'src/credentials.json', 'src/service-account.json', 'src/id_rsa.bak', 'src/x.env', 'src/secrets/vault.ts', 'src/db_password.ts'];
    const repo = make_repo({ ...Object.fromEntries(secret_files.map((file) => [file, body(20)])), 'src/plain.ts': body(20) });
    const listed = (await run(repo, { modules: { include: ['**'] } })).modules!.entries.map((entry) => entry.file);
    expect(listed).toContain('src/plain.ts');
    for (const file of secret_files) expect(listed, file).not.toContain(file);
  });
  it('grades a doc that cites and explains a file explained, a mention named, a folder citation named only', async () => {
    const report = await run(make_repo(files), MODULES);
    expect(grade_of(report, 'src/billing/invoice.ts')).toBe('explained');
    expect(grade_of(report, 'src/billing/refund.ts')).toBe('named');
    // the folder doc has real sentences about `ledger` and `tax`, but it cites a folder: it names, never explains
    expect(grade_of(report, 'src/billing/ledger.ts')).toBe('named');
    expect(grade_of(report, 'src/billing/tax.ts')).toBe('named');
    expect(report.modules).toMatchObject({ total: 4, absent: 0, named: 3, explained: 1 });
  });
  it('a bare stem outside backticks does not name a module', async () => {
    const repo = make_repo({ ...files, ...Object.fromEntries([doc('prose', [], 'The invoice and ledger and tax and refund are all discussed here at length.')]) });
    const report = await run(repo, MODULES);
    expect(grade_of(report, 'src/billing/invoice.ts')).toBe('explained'); // from its own doc
    expect(grade_of(report, 'src/billing/ledger.ts')).toBe('named'); // from the folder doc, not prose
  });
  it('is reported in its own row; the headline ratio and by_kind are the same with it on', async () => {
    const repo = make_repo(files);
    const [off, on] = [await run(repo, {}), await run(repo, MODULES)];
    expect(on.summary).toEqual(off.summary);
    expect(on.surfaces).toEqual(off.surfaces);
    const text = render_coverage_table(on);
    expect(text).toMatch(/Modules/);
    expect(text.split('By code area')[0]).not.toMatch(/module/);
  });
  it('a path that holds a value is held and never shown', async () => {
    const report = await run(make_repo(files), { modules: { include: ['src/**'] } });
    expect(report.modules!.held).toBe(1);
    expect(JSON.stringify(report)).not.toContain('10.0.0.5');
    expect(render_coverage_table(report)).not.toContain('10.0.0.5');
  });
});
