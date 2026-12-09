import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { execFileSync, spawnSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';

// #123: `hewtd reference` writes one generated doc per declared list (schedules, alert rules, routes, CLI), from the coverage detectors. Built CLI.
const CLI = join(resolve(__dirname, '../..'), 'dist/cli/index.js');
let root: string;
const g = (...a: string[]) => execFileSync('git', ['-c', 'user.name=Ann', '-c', 'user.email=t@t', ...a], { cwd: root, encoding: 'utf-8' }).trim();
const hewtd = (args: string[]) => spawnSync('node', [CLI, ...args], { cwd: root, encoding: 'utf8' });
const put = (rel: string, text: string) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), text); };
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
const commit = () => { g('add', '-A'); g('commit', '-qm', 'c'); };
const REF = '.documentation/reference';
// values are built at runtime so no real-shape literal sits in this file
const HOST_PORT = ['db', 'internal'].join('.') + ':' + '5432';
const URL_TEXT = 'https://' + ['hooks', 'example', 'com'].join('.') + '/notify';
const TOKEN = 'gh' + 'p_' + 'a1B2c3D4'.repeat(5);
const IP_ALERT = 'High_' + [10, 0, 0, 5].join('.') + '_Down';

const APP = [
  '// lists the items a caller may read',
  "app.get('/items', h);",
  `// calls ${HOST_PORT} first`,
  "app.get('/orders', h);",
  `// posts to ${URL_TEXT} afterwards`,
  "app.post('/hooks', h);",
  `// uses ${TOKEN} to sign`,
  "app.put('/sign', h);",
  '',
].join('\n');

beforeAll(() => { if (!existsSync(CLI)) throw new Error('run `npm run build` before the integration tests'); });
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'reference-123-'));
  put('src/app.ts', APP);
  put('src/cli.ts', ".command('sync')\n.option('--verbose')\n");
  put('ops/crontab', '# nightly cleanup\n0 4 * * * /srv/bin/cleanup.sh\n');
  put('ops/alerts.yml', `# pages when errors climb\n- alert: HighErrors\n  expr: rate(errors[5m]) > 0.5\n  for: 17m\n- alert: ${IP_ALERT}\n`);
  put('.documentation/guide/hand.md', '---\ntitle: Hand\ndomains:\n  - guide\n---\n\n# Hand\n');
  put('.gitignore', '.hewtd/\n');
  g('init', '-q'); commit();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('hewtd reference writes one generated doc per list (#123)', () => {
  it('writes schedules, alert rules, routes and CLI docs with the marker, sources and no dates', () => {
    const run = hewtd(['reference']);
    expect(run.status, run.stderr).toBe(0);
    expect(readdirSync(join(root, REF)).filter((f) => f !== 'INDEX.md' && f !== 'REGISTRY.md').sort()).toEqual(['alert-rules.md', 'cli.md', 'routes.md', 'schedules.md']);
    const routes = read(`${REF}/routes.md`);
    expect(routes).toMatch(/^generated: true$/m);
    expect(routes).toMatch(/^generated_by: hewtd-reference$/m);
    expect(routes).toMatch(/sources:\n\s+- src\/app\.ts/);
    expect(routes).not.toMatch(/\d{4}-\d{2}-\d{2}|last_updated|last_verified/);
    expect(read(`${REF}/schedules.md`)).toContain('`cleanup` (ops/crontab:2)');
  });

  it('every entry carries its real file:line', () => {
    hewtd(['reference']);
    const line = APP.split('\n').indexOf("app.get('/items', h);") + 1;
    expect(read(`${REF}/routes.md`)).toContain(`\`/items\` (src/app.ts:${line})`);
    expect(read(`${REF}/alert-rules.md`)).toContain('`HighErrors` (ops/alerts.yml:2)');
    expect(read(`${REF}/cli.md`)).toContain('`--verbose` (src/cli.ts:2)');
  });

  it('a list with no entries writes nothing', () => {
    rmSync(join(root, 'ops'), { recursive: true }); commit();
    expect(hewtd(['reference']).status).toBe(0);
    expect(existsSync(join(root, REF, 'alert-rules.md'))).toBe(false);
    expect(existsSync(join(root, REF, 'schedules.md'))).toBe(false);
    expect(existsSync(join(root, REF, 'routes.md'))).toBe(true);
  });

  it('is byte-identical on a second run, and index and link-check still pass', () => {
    hewtd(['reference']);
    const first = ['routes', 'cli', 'schedules', 'alert-rules'].map((n) => read(`${REF}/${n}.md`));
    hewtd(['reference']);
    expect(['routes', 'cli', 'schedules', 'alert-rules'].map((n) => read(`${REF}/${n}.md`))).toEqual(first);
    expect(hewtd(['index']).status).toBe(0);
    expect(hewtd(['link-check']).status).toBe(0);
  });
});

describe('audit adds no issue for reference docs (no-regression, #123)', () => {
  it('reports nothing on a reference doc', () => {
    const issues = (): Array<{ file: string; rule: string }> => JSON.parse(hewtd(['audit', '--json']).stdout).issues;
    const before = issues().length;
    hewtd(['reference']);
    expect(issues().filter((issue) => issue.file.startsWith('reference/'))).toEqual([]);
    expect(issues().filter((issue) => issue.rule !== 'DOCS_UNREVIEWED' && !issue.file.startsWith('reference/')).length).toBeLessThanOrEqual(before);
  });
});

describe('--check (#123)', () => {
  it('exits 1 when missing, 0 when current, 1 after a source change, and ignores review fields', () => {
    expect(hewtd(['reference', '--check']).status).toBe(1);
    hewtd(['reference']);
    expect(hewtd(['reference', '--check']).status).toBe(0);
    const routes = read(`${REF}/routes.md`);
    put(`${REF}/routes.md`, routes.replace('generated: true', 'generated: true\nlast_verified: \'2026-01-01\'\nreviewed_by: ann'));
    expect(hewtd(['reference', '--check']).status).toBe(0);
    put('src/app.ts', APP + "app.get('/extra', h);\n"); commit();
    const drift = hewtd(['reference', '--check', '--json']);
    expect(drift.status).toBe(1);
    expect(JSON.parse(drift.stdout).drift).toContain('routes.md');
    expect(hewtd(['reference']).status).toBe(0);
    expect(hewtd(['reference', '--check']).status).toBe(0);
  });

  it('a hand edit of the body is drift; an extra list whose entries are gone is drift', () => {
    hewtd(['reference']);
    put(`${REF}/cli.md`, read(`${REF}/cli.md`) + '\nhand text\n');
    expect(hewtd(['reference', '--check']).status).toBe(1);
    hewtd(['reference']);
    rmSync(join(root, 'ops'), { recursive: true }); commit();
    expect(hewtd(['reference', '--check']).status).toBe(1);
    hewtd(['reference']);
    expect(existsSync(join(root, REF, 'schedules.md'))).toBe(false);
    expect(hewtd(['reference', '--check']).status).toBe(0);
  });
});

describe('never overwrites a doc a person wrote (#123)', () => {
  it.each([['no frontmatter flag', '---\ntitle: Routes\ndomains:\n  - reference\n---\n\nmine\n'], ['generated by something else', '---\ntitle: Routes\ndomains:\n  - reference\ngenerated: true\ngenerated_by: other\n---\n\nmine\n']])('refuses %s and writes nothing', (_n, text) => {
    put(`${REF}/routes.md`, text);
    const run = hewtd(['reference']);
    expect(run.status).not.toBe(0);
    expect(run.stderr + run.stdout).toMatch(/routes\.md/);
    expect(read(`${REF}/routes.md`)).toBe(text);
    expect(existsSync(join(root, REF, 'cli.md'))).toBe(false);
    expect(hewtd(['reference', '--check']).status).toBe(1);
  });
});

describe('security: nothing a value, nothing withheld (#123)', () => {
  it('copies no comment text, clean or not: names and file:line only', () => {
    hewtd(['reference']);
    const routes = read(`${REF}/routes.md`);
    expect(routes).not.toContain('lists the items a caller may read');
    expect(routes).toContain('`/orders`');
    for (const secret of [HOST_PORT, URL_TEXT, TOKEN, 'db.internal', 'hooks.example', 'calls', 'afterwards']) expect(routes, secret).not.toContain(secret);
    expect(routes).toContain('`/hooks`'); // the name stays, the text is gone
  });

  it('states no cron expression, threshold or duration, and names no value-bearing route', () => {
    hewtd(['reference']);
    const all = ['routes', 'cli', 'schedules', 'alert-rules'].map((n) => read(`${REF}/${n}.md`)).join('\n');
    for (const value of ['0 4 * * *', '0.5', '17m', '5m', '10.0.0.5']) expect(all, value).not.toContain(value);
    expect(read(`${REF}/schedules.md`)).not.toContain('nightly cleanup');
    expect(read(`${REF}/alert-rules.md`)).toContain('- alert rule (ops/alerts.yml:5)');
  });
});

describe('python docstrings (#123)', () => {
  it('no docstring is copied, clean or not', () => {
    put('src/jobs.py', `@app.route('/a')\ndef a():\n    """Lists the a records."""\n\n@app.route('/b')\ndef b():\n    """Reads ${HOST_PORT} directly."""\n`);
    commit();
    hewtd(['reference']);
    const routes = read(`${REF}/routes.md`);
    expect(routes).not.toContain('Lists the a records');
    expect(routes).toContain('`/a` (src/jobs.py:1)\n');
    expect(routes).not.toContain(HOST_PORT);
    expect(routes).toContain('`/b` (src/jobs.py:5)\n');
  });
});
