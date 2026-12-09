import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { generate_root_index } from '../../../src/generators/index-generator.js';
import { reset_registry } from '../../../src/core/domains/registry.js';
import { DOMAINS } from '../../../src/core/domains/constants.js';
import { extract_heading_anchors } from '../../../src/core/links/anchors.js';

const custom = (id: string, name: string) => ({ id, name, description: `${name} docs`, keywords: [id], loadPriority: 7, category: 'features' });
let dir: string, cwd: string;
beforeEach(() => { cwd = process.cwd(); dir = mkdtempSync(join(tmpdir(), 'index-132-')); reset_registry(); });
afterEach(() => { process.chdir(cwd); reset_registry(); rmSync(dir, { recursive: true, force: true }); });
const with_domains = (domains: unknown[]): string => {
  mkdirSync(join(dir, '.claude'), { recursive: true });
  writeFileSync(join(dir, '.claude', 'hit-em-with-the-docs.json'), JSON.stringify({ domains }));
  process.chdir(dir); reset_registry();
  return generate_root_index();
};
const table_links = (text: string): string[] => [...text.matchAll(/^\| \[[^\]]*\]\(#([^)]+)\) \|/gm)].map((match) => match[1]!);

describe('root INDEX.md domain links resolve (#132)', () => {
  it('a custom domain whose name does not slugify to its id links the written heading', () => {
    const text = with_domains([custom('codebase', 'Codebase guide')]);
    const anchors = extract_heading_anchors(text);
    expect(table_links(text)).toContain('codebase-guide');
    for (const link of table_links(text)) expect(anchors.has(link), link).toBe(true);
  });
  it('duplicate names and the Overview heading get link-check suffixes', () => {
    const text = with_domains([custom('one', 'Codebase guide'), custom('two', 'Codebase guide'), custom('three', 'Overview')]);
    const anchors = extract_heading_anchors(text);
    const links = table_links(text);
    expect(links.slice(-3)).toEqual(['codebase-guide', 'codebase-guide-1', 'overview-1']);
    for (const link of links) expect(anchors.has(link), link).toBe(true);
  });
  it('built-in domains keep their id anchors, byte for byte', () => {
    const text = with_domains([]);
    expect(table_links(text).sort()).toEqual([...DOMAINS].sort());
    expect(text).toContain('| [API](#api) |');
  });
});
