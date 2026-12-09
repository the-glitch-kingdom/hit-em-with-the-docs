import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join, resolve } from 'path';
import { validate_metadata, validate_partial_metadata } from '../../../src/core/metadata/schema.js';
import { custom_domain_schema } from '../../../src/utils/config.js';

// no-regression-390: audit, integrate and the library API print these validation messages. The table was captured
// from the 3.8.0 build (zod 3) on the same inputs; zod 4 words them differently, so the wording is pinned here.
const expected: Record<string, string[]> = JSON.parse(readFileSync(join(resolve(__dirname, '../../..'), 'tests/fixtures/zod-messages-380.json'), 'utf-8'));
const good = { title: 'T', tier: 'guide', domains: ['architecture'], status: 'active', last_updated: '2026-01-01', version: '1.0.0' };
const metadata_inputs: unknown[] = [{}, { ...good, tier: 'overview' }, { ...good, title: 5 }, { ...good, title: '' }, { ...good, domains: 'x' }, { ...good, domains: [] }, { ...good, domains: [1] }, { ...good, last_updated: 'yesterday' }, { ...good, version: 3 }, { ...good, version: 'abc' }, { ...good, tags: 'x' }, { ...good, tags: [1] }, { ...good, title: null }, { ...good, title: ['a'] }, null, 'str', [], { ...good, tier: undefined }, { ...good, load_priority: 0 }, { ...good, load_priority: 11 }, { ...good, load_priority: 'x' }, { ...good, review_frequency: 'daily' }, { ...good, implementation_status: 'x' }, { ...good, audience: ['nobody'] }, { ...good, last_verified: 5 }, { ...good, title: true }];
const domain_inputs: unknown[] = [{}, { id: 'Bad Id', name: '', description: '', keywords: [], loadPriority: 0, category: 'x' }, { id: 'ok', name: 'n', description: 'd', keywords: ['k'], loadPriority: 1.5, category: 'x' }, { id: 'ok', name: 'n', description: 'd', keywords: [''], loadPriority: 11, category: 'guide' }, { id: 1, name: 2, description: 3, keywords: 'k', loadPriority: '1', category: 4 }, null];

describe('validation messages keep their 3.8.0 wording (zod 4)', () => {
  it('has the whole captured table', () => expect(Object.keys(expected)).toHaveLength(metadata_inputs.length * 2 + domain_inputs.length));
  metadata_inputs.forEach((input, index) => {
    it(`metadata input ${index}: full`, () => expect(validate_metadata(input).errors).toEqual(expected[`full${index}`]));
    it(`metadata input ${index}: partial`, () => expect(validate_partial_metadata(input).errors).toEqual(expected[`partial${index}`]));
  });
  domain_inputs.forEach((input, index) => {
    it(`domain input ${index}`, () => {
      const result = custom_domain_schema.safeParse(input);
      const errors = result.success ? [] : result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
      expect(errors).toEqual(expected[`domain${index}`]);
    });
  });
});
