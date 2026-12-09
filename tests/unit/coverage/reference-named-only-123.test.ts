// #123: a hewtd reference doc names surfaces, never explains them; other generated docs stay skipped.
import { describe, it, expect, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load_doc_texts } from '../../../src/core/coverage/decide.js';
import { grade_surfaces, grade_modules } from '../../../src/core/coverage/grade.js';
import type { Surface } from '../../../src/core/coverage/surfaces/index.js';

const roots: string[] = [];
const surface: Surface = { kind: 'scheduled-job', name: 'purge_sessions', file: 'a/jobs.py', line: 1, source_kind: 'x' };
const SENTENCE = 'purge_sessions removes expired sessions every night and logs the count that was removed.';
const fm = (extra: string): string => `---\ntitle: t\ntier: reference\ndomains: [reference]\nstatus: active\nsources: [a/jobs.py]\n${extra}---\n# T\n\n${SENTENCE}\n`;
const make_docs = (files: Record<string, string>): string => {
  const root = mkdtempSync(join(tmpdir(), 'refnamed-'));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), text); }
  return root;
};
afterAll(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });
const REFERENCE = 'generated: true\ngenerated_by: hewtd-reference\n';
const grade_in = async (root: string, reference: boolean) => grade_surfaces([surface], await load_doc_texts(root, { with_reference: reference }))[0]!;

describe('reference docs in coverage (#123)', () => {
  it('a surface only in a reference doc is named, even with a copied sentence', async () => {
    const root = make_docs({ 'reference/jobs.md': fm(REFERENCE) });
    const graded = await grade_in(root, true);
    expect(graded.grade).toBe('named');
    expect(graded.named_in).toEqual(['reference/jobs.md']);
  });
  it('a hand-written doc explaining it upgrades to explained', async () => {
    const root = make_docs({ 'reference/jobs.md': fm(REFERENCE), 'ops/jobs.md': fm('').replace('tier: reference', 'tier: guide') });
    expect((await grade_in(root, true)).grade).toBe('explained');
  });
  it('a generated doc without the marker is still skipped', async () => {
    const root = make_docs({ 'reference/jobs.md': fm('generated: true\n') });
    expect((await grade_in(root, true)).grade).toBe('absent');
  });
  it('the reference doc is never loaded for drafting or extending (default load)', async () => {
    const root = make_docs({ 'reference/jobs.md': fm(REFERENCE) });
    expect(await load_doc_texts(root)).toEqual([]);
  });
  it('a reference doc citing a module file names it, never explains it', async () => {
    const root = make_docs({ 'reference/jobs.md': fm(REFERENCE) });
    const docs = await load_doc_texts(root, { with_reference: true });
    expect(grade_modules(['a/jobs.py'], docs)[0]!.grade).toBe('named');
  });
});
