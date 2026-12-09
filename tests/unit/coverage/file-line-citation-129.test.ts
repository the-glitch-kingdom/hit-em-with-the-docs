import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check_security_gate, find_value_in_name, is_constant_value, is_value_line } from '../../../src/core/security/gate.js';

const config = { allow: [], disabled_rules: [] };
let repo_root = '';

beforeAll(() => {
  repo_root = mkdtempSync(join(tmpdir(), 'citation-129-'));
  mkdirSync(join(repo_root, 'src'));
  writeFileSync(join(repo_root, 'index.ts'), 'line\n'.repeat(100));
  writeFileSync(join(repo_root, 'src', 'short.py'), 'a\nb\nc\n');
});
afterAll(() => rmSync(repo_root, { recursive: true, force: true }));

const rules_in = (text: string, root?: string): string[] => check_security_gate(text, 'draft', config, { citations: { repo_root: root } }).map((finding) => finding.rule);
const blocked = (text: string, root?: string): boolean => rules_in(text, root).length > 0;

describe('file:line citations in doc and draft text (#129)', () => {
  it('a path with a slash and a source extension is a citation, with or without a repo root', () => {
    for (const root of [undefined, repo_root]) {
      expect(blocked('see backend/app/services/payment_service.py:123 for it', root)).toBe(false);
      expect(blocked('see src/cli/index.ts:42.', root)).toBe(false);
      expect(blocked('see ./src/cli/index.ts:42', root)).toBe(false);
    }
  });
  it('a bare name passes only when that exact file exists at the repo root', () => {
    expect(blocked('see index.ts:42', repo_root)).toBe(false);
    expect(blocked('see index.ts:42')).toBe(true); // root unknown: fail closed
    expect(blocked('see handler.go:443', repo_root)).toBe(true); // no such file
    expect(blocked('see short.py:12', repo_root)).toBe(true); // a basename elsewhere is not a match
  });
  it('a number past the end of an existing file is not a line', () => {
    expect(blocked('see src/short.py:3', repo_root)).toBe(false);
    expect(blocked('see src/short.py:8080', repo_root)).toBe(true);
    expect(blocked('see index.ts:8000', repo_root)).toBe(true);
  });
  it('stays blocked: hosts, ports, urls, users, ips, and bare names that are not files', () => {
    for (const text of ['db.internal:5432', 'api.py:8000', 'internal.sh:8080', 'corp.md:443', 'redis:6379', 'handler.go:443', 'https://host.tld/path:8080', 'user@host:22', '10.0.0.1:5432', 'host.tld/app.py:8080', 'user@host/app.py:22', 'https://host.tld/x/app.py:8080', 'src/notes:8080', 'src/app.txt:8080']) {
      for (const root of [undefined, repo_root]) {
        expect(blocked(text, root), `${text} root=${root}`).toBe(true);
      }
    }
  });
  it('a host whose last label is also a source extension stays blocked behind a folder-like prefix, unless the file exists (review)', () => {
    for (const text of ['The DB is at x/pg-main.acme.sh:5432', 'x/vault.acme.py:8200', 'x/10-0-0-5.rs:8080', 'replica: x/billing-db.corp.md:5432']) {
      expect(rules_in(text, repo_root), text).toContain('host-port');
    }
    expect(blocked('see src/a.test.ts:12', repo_root)).toBe(false);
    expect(blocked('see src/my_file.py:12', repo_root)).toBe(false);
  });
  it('without the opt-in the gate is unchanged, and code-side detection never changes', () => {
    expect(check_security_gate('see backend/app/services/payment_service.py:123', 'draft', config).map((finding) => finding.rule)).toContain('host-port');
    expect(find_value_in_name('payment_service.py:123')).toBeDefined();
    expect(find_value_in_name('src/payment_service.py:123')).toBeDefined();
    expect(is_value_line('see src/payment_service.py:123', config)).toBe(false); // as before: not a value line
    expect(is_constant_value('src/a.py:123')).toBe(false);
  });
});
