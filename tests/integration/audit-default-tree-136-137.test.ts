import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';

// #136 and #137: a tree hewtd made itself, with facts in its vault, passes its own audit.
const CLI = join(resolve(__dirname, '../..'), 'dist/cli/index.js');
const FACT = `---
id: example-fact
title: Deploys need a warm cache
tier: fact
domains: [devops]
status: active
last_updated: '2099-01-01'
confidence: high
last_verified: '2099-01-01'
provenance:
  - manual
purpose: Why a deploy needs a warm cache before it starts serving any traffic.
symptoms:
  - first requests after a deploy are slow
---

# Deploys need a warm cache

Warm it first.
`;

let root: string;
const hewtd = (...args: string[]) => spawnSync('node', [CLI, ...args], { cwd: root, encoding: 'utf8' });
const put = (path: string, text: string): void => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
interface Issue { file: string; rule: string }
/** Every issue but DOCS_UNREVIEWED, which asks for a review of any new doc and never fails a run. */
const audit = (...args: string[]) => {
  const result = JSON.parse(hewtd('audit', '--json', ...args).stdout) as { issues: Issue[]; health_score: number };
  return { ...result, issues: result.issues.filter((issue) => issue.rule !== 'DOCS_UNREVIEWED').map((issue) => `${issue.rule} ${issue.file}`) };
};

beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'hewtd-default-tree-')); spawnSync('git', ['init', '-q'], { cwd: root }); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('a new docs tree passes its own audit (#137)', () => {
  it('has no issue after init, and none after maintain --fix', () => {
    expect(hewtd('init').status).toBe(0);
    expect(audit()).toMatchObject({ issues: [], health_score: 100 });
    expect(hewtd('audit').status).toBe(0);
    expect(hewtd('audit', '--strict').status).toBe(0);
    expect(hewtd('maintain', '--fix').status).toBe(0);
    expect(audit().issues).toEqual([]);
  });

  it('still reports a README someone wrote without frontmatter', () => {
    hewtd('init');
    put('.documentation/README.md', '# Docs\n\nWhere things live.\n');
    expect(audit().issues).toContain('metadata-required README.md');
    expect(hewtd('audit').status).toBe(1);
  });
});

describe('vault docs are in the right place (#136)', () => {
  it('default vault root', () => {
    hewtd('init');
    put('.documentation/knowledge-base/facts/example-fact.md', FACT);
    expect(audit().issues).toEqual([]);
  });

  it('custom vault root; the default folder is then an unknown folder', () => {
    hewtd('init');
    put('.claude/hit-em-with-the-docs.json', JSON.stringify({ vault: { root: '.documentation/kb/' } }));
    put('.documentation/kb/facts/example-fact.md', FACT);
    expect(audit().issues).toEqual([]);
    put('.documentation/knowledge-base/facts/other-fact.md', FACT.replace('Deploys need', 'Restarts need'));
    expect(audit().issues).toContain('placement knowledge-base/facts/other-fact.md');
  });

  it('a docs folder in a sub-package, and a custom vault set at the git root for docs deeper down', () => {
    hewtd('init', '-p', 'packages/app/.documentation');
    put('packages/app/.documentation/knowledge-base/facts/example-fact.md', FACT);
    expect(audit('-p', 'packages/app/.documentation').issues).toEqual([]);
    put('.claude/hit-em-with-the-docs.json', JSON.stringify({ vault: { root: 'packages/app/.documentation/kb' } }));
    put('packages/app/.documentation/kb/facts/other-fact.md', FACT.replace('Deploys need', 'Restarts need'));
    expect(audit('-p', 'packages/app/.documentation').issues).toEqual([]);
  });

  it('a vault that is also registered as a domain', () => {
    hewtd('init');
    expect(hewtd('domain', 'add', 'knowledge-base', '--description', 'Facts and incidents', '--keywords', 'fact').status).toBe(0);
    put('.documentation/knowledge-base/facts/example-fact.md', FACT);
    expect(audit().issues).toEqual([]);
  });
});
