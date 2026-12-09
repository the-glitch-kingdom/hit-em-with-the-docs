import { describe, it, expect } from 'vitest';
import { plugin_config_schema } from '../../../src/utils/config.js';
import { metadata_schema, partial_metadata_schema, validate_metadata, validate_partial_metadata } from '../../../src/core/metadata/schema.js';

// Pins the parsed output of the schemas, captured under zod 3 and held across the zod 4 move (#49),
// so a dependency bump cannot silently change a default or a fallback.
const parse_config = (raw: unknown) => plugin_config_schema.parse(raw);

describe('plugin config defaults are pinned', () => {
  it('an empty config fills every nested object', () => {
    const config = parse_config({});
    expect(config.docs_root).toBe('.documentation');
    expect(config.vault).toEqual({ root: '.documentation/knowledge-base/', playbook_paths: ['.documentation/**/*.md'], audit_window_days: 90 });
    expect(config.enforcement).toEqual({ block_index_edits: true, block_doc_deletion: true });
    expect(config.archive).toEqual({ honor_status_deprecated: true, candidate_after_days: 365, require_orphaned: true, auto: false });
    expect(config.retrieval).toMatchObject({ purpose_min_words: 8, oversized_chars: 15000, oversized_headings: 12, near_duplicate: true, near_duplicate_min_chars: 300, disabled: [] });
    expect(config.overview).toEqual({ min_cluster_size: 5, min_link_coverage: 0.6, backlinks: true, disabled: [] });
    expect(config.reconcile).toMatchObject({
      ledger_path: '.hewtd/reconcile.json', cold_root: '.documentation-cold', cold_scanner_allowlist: true, require_review: false, require_guard: false,
      related_repos: [], secrets: { allow: [], disabled_rules: [] }, gaps: { max_phrases_per_doc: 5 },
      team: { min_docs: 12, min_bytes: 250000, max_agents: 4, docs_per_agent: 8 },
    });
    expect(config.coverage).toEqual({ ignore: [] });
    expect(config.integrate).toEqual({ sources_max: 10 });
    expect(config.targets).toMatchObject({ purpose_real: { min: 0.9 }, unreviewed: { max: 0 }, secrets: { max: 0 }, flows: [], held: [] });
    expect([config.domains, config.status, config.cold_storage]).toEqual([[], [], []]);
    expect(config.graph_export).toBe(true);
    expect(config.reports_dir).toBeUndefined();
  });

  it('a partly given nested object keeps what was set and defaults the rest', () => {
    expect(parse_config({ vault: { root: 'v/' } }).vault).toEqual({ root: 'v/', playbook_paths: ['.documentation/**/*.md'], audit_window_days: 90 });
    expect(parse_config({ enforcement: { block_index_edits: false } }).enforcement).toEqual({ block_index_edits: false, block_doc_deletion: true });
    expect(parse_config({ overview: { min_cluster_size: 2 } }).overview).toMatchObject({ min_cluster_size: 2, min_link_coverage: 0.6 });
  });

  it('a wrong value falls back through .catch and never throws', () => {
    const config = parse_config({ retrieval: { purpose_min_words: -1, disabled: [1] }, overview: [], graph_export: 'x', targets: 'x', coverage: null });
    expect(config.retrieval).toMatchObject({ purpose_min_words: 8, disabled: [] });
    expect(config.overview).toMatchObject({ min_cluster_size: 5 });
    expect(config.graph_export).toBe(true);
    expect(config.targets.purpose_real.min).toBe(0.9);
    expect(config.coverage).toEqual({ ignore: [] });
  });

  it('malformed domains are dropped and unknown keys pass through', () => {
    const domain = { id: 'ops-x', name: 'Ops', description: 'd', keywords: ['k'], loadPriority: 3, category: 'core' };
    const config = parse_config({ domains: [domain, { id: 'Bad Id' }, 5], updatePolicy: 'auto', vault: { root: 'v/', extra: 1 } });
    expect(config.domains).toEqual([domain]);
    expect((config as Record<string, unknown>).updatePolicy).toBe('auto');
  });

  it('a hard-typed field still rejects and the message names it', () => {
    for (const [raw, field] of [[{ vault: 'x' }, 'vault'], [{ vault: { root: 5 } }, 'vault.root'], [{ docs_root: '' }, 'docs_root']] as const) {
      const result = plugin_config_schema.safeParse(raw);
      expect(result.success).toBe(false);
      if (!result.success) expect(result.error.issues.map((issue) => issue.path.join('.'))).toContain(field);
    }
  });
});

describe('frontmatter schema defaults and messages are pinned', () => {
  const base = { title: 'T', tier: 'guide', domains: ['d'], status: 'active', last_updated: '2026-01-01', version: '1.0.0' };

  it('the full schema fills audience and tags', () => {
    const data = metadata_schema.parse(base);
    expect(data.audience).toEqual(['all']);
    expect(data.tags).toEqual([]);
  });

  it('the partial schema invents no defaults', () => {
    expect(partial_metadata_schema.parse({ title: 'T' })).toEqual({ title: 'T' });
    expect(validate_partial_metadata({ title: 'T' }).data).toEqual({ title: 'T' });
  });

  it('errors keep the field path and the authored wording', () => {
    expect(validate_metadata({ ...base, kind: 'nope' }).errors).toContain('kind: Invalid kind "nope". Allowed values: overview');
    expect(validate_metadata({ ...base, last_updated: '01/02/2026' }).errors).toContain('last_updated: Must be YYYY-MM-DD format');
    expect(validate_metadata({ ...base, version: undefined }).errors).toContain('version: version is required unless tier is plan, fact, incident-narrative, or incident-facts');
    expect(validate_metadata({ ...base, status: 'zzz' }).errors.join('\n')).toMatch(/^status: status must be one of /m);
    expect(validate_metadata({ ...base, title: '' }).errors).toContain('title: Title is required');
    expect(validate_metadata({ ...base, last_updated: new Date('2026-03-04') }).data?.last_updated).toBe('2026-03-04');
  });
});
