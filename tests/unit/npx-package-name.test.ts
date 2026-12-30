import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, resolve } from 'path';

const root = resolve(__dirname, '../..');
const list_files = (path: string): string[] =>
  statSync(path).isDirectory() ? readdirSync(path).flatMap((name) => list_files(join(path, name))) : [path];

// Without a local install, npx downloads the name it is given: `hit-em-with-the-docs` is the deprecated 1.0.0 package
// and `hewtd` is only an alias that npx may keep at an old version. `--no-install` never downloads, so the git hook lines are fine.
describe('npx commands we ship', () => {
  it('name the scoped package', () => {
    const shipped = ['src', 'hooks', 'scripts', 'skills', 'commands', 'templates', 'docs', 'README.md', 'MIGRATION.md', 'action.yml'];
    const wrong = shipped.flatMap((path) => list_files(join(root, path))).flatMap((file) =>
      readFileSync(file, 'utf8').split('\n').flatMap((line, i) =>
        (/\bnpx (?:-y |--yes )?(?:hit-em-with-the-docs|hewtd)\b/.test(line) ? [`${file.slice(root.length + 1)}:${i + 1}`] : [])));
    expect(wrong).toEqual([]);
  });
});
