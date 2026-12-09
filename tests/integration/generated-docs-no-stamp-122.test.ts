import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { execFileSync, spawnSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';

// #122: reconcile --apply never writes into a `generated: true` doc; the ledger keeps the review by content hash.
const CLI = join(resolve(__dirname, '../..'), 'dist/cli/index.js');
let root: string;
const g = (...a: string[]) => execFileSync('git', ['-c', 'user.name=Ann', '-c', 'user.email=t@t', ...a], { cwd: root, encoding: 'utf-8' }).trim();
const hewtd = (args: string[]) => spawnSync('node', [CLI, ...args], { cwd: root, encoding: 'utf8' });
const put = (rel: string, text: string) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), text); };
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
const GEN = '.documentation/api/generated.md';
const HAND = '.documentation/api/hand.md';
const review_file = () => join(root, '.hewtd/reconcile', readdirSync(join(root, '.hewtd/reconcile')).filter((f) => /^review-.*\.md$/.test(f)).sort().at(-1)!);
const doc_text = (title: string, generated: boolean) => `---\ntitle: ${title}\ndomains:\n  - api\ntier: guide\n${generated ? 'generated: true\n' : ''}sources:\n  - src/user.ts\n---\n\n# ${title}\n\nCalls \`fetchUser()\` in \`src/user.ts\`.\n`;
const fill = (patch: Record<string, unknown>): void => {
  const text = readFileSync(review_file(), 'utf8').replace(/```json\n([\s\S]*?)\n```/g, (_m, json) => '```json\n' + JSON.stringify({ ...JSON.parse(json), ...patch }, null, 2) + '\n```').replaceAll('- [ ] accept', '- [x] accept');
  writeFileSync(review_file(), text);
};
const changed = () => (JSON.parse(hewtd(['reconcile', '--changed', '--json']).stdout).docs as { path: string }[]).map((d) => d.path);

beforeAll(() => { if (!existsSync(CLI)) throw new Error('run `npm run build` before the integration tests'); });
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'generated-122-'));
  put('src/user.ts', 'export function fetchUser() { return 1; }\n');
  put('.gitignore', '.hewtd/\n');
  put(GEN, doc_text('Generated reference', true));
  put(HAND, doc_text('Hand guide', false));
  g('init', '-q'); g('add', '-A'); g('commit', '-qm', 'init');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('generated docs get no frontmatter write (#122)', () => {
  it('a verify verdict leaves the generated doc byte-identical, the ledger holds the review, every reader treats it as reviewed', () => {
    const before = read(GEN);
    expect(hewtd(['reconcile', '--changed', '--write-review']).status).toBe(0);
    fill({ verdict: 'verify' });
    const applied = hewtd(['reconcile', '--apply', review_file()]);
    expect(applied.status).toBe(0);
    expect(read(GEN)).toBe(before);
    expect(read(GEN)).not.toMatch(/last_verified/);
    expect(read(HAND)).toMatch(/last_verified/); // non-generated docs keep today's behaviour
    const ledger = JSON.parse(read('.hewtd/reconcile.json')).entries['api/generated.md'];
    expect(ledger.verdict).toBe('verify');
    expect(changed()).toEqual([]); // reconcile --changed
    const triage = JSON.parse(hewtd(['reconcile', 'api', '--json']).stdout).docs as { path: string; lane: string }[];
    expect(triage.find((d) => d.path === 'api/generated.md')!.lane).toBe('clean'); // triage
    expect(hewtd(['index']).status).toBe(0);
    expect(JSON.parse(read('.hewtd/graph.json')).docs['api/generated.md'].verdict).toBe('verified'); // graph export
    // an edit (a regeneration) makes it unreviewed again
    put(GEN, read(GEN) + '\nmore\n');
    expect(changed()).toContain('api/generated.md');
  });

  it('a patch or rewrite verdict on a generated doc is refused: regenerate instead', () => {
    expect(hewtd(['reconcile', '--changed', '--write-review']).status).toBe(0);
    const before = read(GEN);
    fill({ verdict: 'verify', patch: [{ old: 'Calls', new: 'It calls' }] });
    const out = hewtd(['reconcile', '--apply', review_file()]);
    expect(out.stdout + out.stderr).toMatch(/generated.*regenerate/i);
    expect(read(GEN)).toBe(before);
  });

  it('a fields or phrases verdict on a generated doc is refused, never silently dropped (review)', () => {
    expect(hewtd(['reconcile', '--changed', '--write-review']).status).toBe(0);
    const before = read(GEN);
    fill({ verdict: 'fields', frontmatter: { purpose: 'A purpose.' } });
    const out = hewtd(['reconcile', '--apply', review_file()]);
    expect(out.stdout + out.stderr).toMatch(/generated.*regenerate/i);
    expect(read(GEN)).toBe(before);
  });
});
