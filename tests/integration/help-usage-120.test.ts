import { describe, it, expect } from 'vitest';
import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';
import { join, resolve } from 'path';

// The terminal --help says how to use coverage and reconcile --gaps, not just what each flag is (#120). Built CLI.
const CLI = join(resolve(__dirname, '../..'), 'dist/cli/index.js');
const help = (command: string): string => execFileSync('node', [CLI, command, '--help'], { encoding: 'utf8' });

describe('--help carries the usage guide (#120)', () => {
  it('coverage --help names every step, output field and config key', () => {
    const text = help('coverage');
    for (const term of ['hewtd coverage --write-review', '/hit-em-with-the-docs:coverage', 'hewtd reconcile --apply', '"verdict": null', 'needs_human', 'security_adjacent', 'withheld_facets', 'for_judge', 'coverage.ignore', 'targets.code_coverage', 'docs/coverage.md'])
      expect(text, term).toContain(term);
  });
  it('coverage --help says what is skipped and how names match (#128)', () => {
    const text = help('coverage');
    for (const term of ['What is skipped and how names match', 'generated: true', 'generated code files', 'backticks', 'ci-job', 'cli-command', 'ci-workflow', 'route prefix', 'docstring', 'unnamed'])
      expect(text, term).toContain(term);
  });
  it('docs/coverage.md and commands/coverage.md carry the same section (#128)', () => {
    const root = resolve(__dirname, '../..');
    const doc = readFileSync(join(root, 'docs/coverage.md'), 'utf8');
    expect(doc).toMatch(/^## What is skipped and how names match$/m);
    for (const term of ['generated: true', 'backticks', 'GENERIC_KINDS', 'include_router', 'app.use', 'docstring', '## Unnamed surfaces']) expect(doc, term).toContain(term);
    const command = readFileSync(join(root, 'commands/coverage.md'), 'utf8');
    for (const term of ['What is skipped and how names match', 'docs/coverage.md']) expect(command, term).toContain(term);
  });
  it('reconcile --help names the review and the gaps flow', () => {
    const text = help('reconcile');
    for (const term of ['--write-review', '/hit-em-with-the-docs:reconcile', 'hewtd reconcile --apply', '--include-blind', 'needs_human', 'review-<batch>-gaps.md', 'review-<batch>-coverage.md', 'docs/reconcile.md', 'docs/gaps-format.md'])
      expect(text, term).toContain(term);
  });

  it('reconcile --help says what 3.9.0 changed (#122, #129)', () => {
    const text = help('reconcile');
    for (const term of ['generated: true', 'regenerate', 'file.ext:N', 'both input forms'])
      expect(text, term).toContain(term);
  });
  it('reference --help names the command, marker, check and safety rules (#123)', () => {
    const text = help('reference');
    for (const term of ['hewtd reference --check', 'generated_by: hewtd-reference', 'reference/schedules.md', 'never copied', 'file:line', 'never overwritten', 'docs/reference-command.md'])
      expect(text, term).toContain(term);
  });
  it('guard --help names the staged checks, the config key and the exit codes (#131)', () => {
    const text = help('guard');
    for (const term of ['hewtd guard --staged', 'archive/', 'reconcile.require_guard', '--hook', 'exit 3', 'enforcement.block_doc_deletion', 'docs/enforcement.md'])
      expect(text, term).toContain(term);
  });
  it('the 3.9.0 docs carry each change (#122-#133)', () => {
    const root = resolve(__dirname, '../..');
    const read = (file: string): string => readFileSync(join(root, file), 'utf8');
    const expected: Record<string, string[]> = {
      'CHANGELOG.md': ['## [3.9.0]', '#122', '#124', '#125', '#126', '#128', '#129', '#130', '#131', '#132', '#133', '#49'],
      'docs/reconcile.md': ['generated: true', 'file.ext:N', 'regenerate it'],
      'docs/gaps-format.md': ['question-set JSONL', 'both input forms', 'gate:gaps'],
      'docs/enforcement.md': ['require_guard'],
      'docs/write-time-guards.md': ['guard --staged', 'require_guard'],
      'docs/upgrade-check.md': ['guard --staged'],
      'docs/indexing.md': ['anchor', '#132'],
      'commands/reconcile.md': ['generated: true', 'file.ext:N'],
      'commands/help.md': ['guard --staged'],
      'docs/LLM-GUIDE.md': ['guard --staged', 'unnamed'],
      'README.md': ['**3.9.0**', 'guard --staged'],
    };
    for (const [file, terms] of Object.entries(expected)) for (const term of terms) expect(read(file), `${file}: ${term}`).toContain(term);
  });
  it('coverage --help names modules and reference docs as named only (#127, #123)', () => {
    const text = help('coverage');
    for (const term of ['coverage.modules', 'min_lines', 'hewtd reference', 'named only', 'docs/reference-command.md'])
      expect(text, term).toContain(term);
  });
  it('the 3.10.0 docs carry each change (#127, #123)', () => {
    const root = resolve(__dirname, '../..');
    const read = (file: string): string => readFileSync(join(root, file), 'utf8');
    const expected: Record<string, string[]> = {
      'CHANGELOG.md': ['## [3.10.0]', '#127', '#123', 'coverage.modules', 'named only'],
      'docs/coverage.md': ['coverage.modules', 'named only', 'hewtd reference'],
      'docs/reference-command.md': ['hewtd reference --check', 'generated_by: hewtd-reference', 'named only'],
      'docs/docs-targets.md': ['code_coverage_module'],
      'commands/coverage.md': ['coverage.modules', 'hewtd reference'],
      'commands/help.md': ['reference [--check', 'coverage.modules'],
      'docs/LLM-GUIDE.md': ['hewtd reference', 'coverage.modules', 'docs/reference-command.md'],
      'README.md': ['**3.10.0**', 'hewtd reference', 'coverage.modules'],
    };
    for (const [file, terms] of Object.entries(expected)) for (const term of terms) expect(read(file), `${file}: ${term}`).toContain(term);
    const notes = JSON.parse(read('upgrade-notes.json'))['3.10.0'];
    // opt-in, so --fix never writes it (as targets.code_coverage in 3.7.0)
    expect(notes.config_keys).toEqual([]);
    expect(notes.behaviour_changes[0].note).toContain('coverage.modules');
    expect(notes.hook_block).toBeNull();
    expect(notes.behaviour_changes.map((entry: { issue: number }) => entry.issue)).toEqual([127, 123]);
  });
});
