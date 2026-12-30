import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync, spawnSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { create_scaffold } from '../../src/generators/scaffold';
import { build_brief } from '../../hooks/brief.js';

// #138: the search commands hewtd tells an LLM to run. They are read out of the shipped text and run for real, in every
// shell present. CI's Windows job sets HEWTD_REQUIRE_SHELLS so a missing shell fails there instead of skipping.
const PACKAGE = resolve(__dirname, '../..');
const SEARCH_FIRST = 'A connected docs search tool (such as `search_hybrid`) comes first';
const is_windows = process.platform === 'win32';

const skill = readFileSync(join(PACKAGE, 'skills/documentation-lifecycle/SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
const section = /^## Finding a doc\n[\s\S]*?(?=^## )/m.exec(skill)?.[0] ?? '';
const list_blocks = (text: string, lang: string): string[] =>
  [...text.matchAll(new RegExp('^```' + lang + '\\n([\\s\\S]*?)^```', 'gm'))].map((match) => match[1]!.trim());
const [ranked_bash = '', filter_bash = ''] = list_blocks(section, 'bash');
const [ranked_powershell = '', filter_powershell = ''] = list_blocks(section, 'powershell');

interface Shell { name: string; command: string; args: string[]; ext: string; ranked: string; filter: string }
const git_bash = 'C:\\Program Files\\Git\\bin\\bash.exe'; // plain `bash` on Windows can be WSL
const BASH = { command: is_windows ? git_bash : 'bash', args: [] as string[], ext: 'sh' };
const POWERSHELL = { args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File'], ext: 'ps1', ranked: ranked_powershell, filter: filter_powershell };
const SHELLS: Shell[] = [
  { name: 'bash', ...BASH, ranked: ranked_bash, filter: filter_bash },
  { name: 'pwsh', command: 'pwsh', ...POWERSHELL },
  ...(is_windows ? [{ name: 'Windows PowerShell', command: 'powershell', ...POWERSHELL }] : []),
];
const is_present = (command: string, args: string[]): boolean => spawnSync(command, args, { stdio: 'ignore' }).status === 0;
function has_shell(shell: Shell): boolean {
  if (process.env.HEWTD_REQUIRE_SHELLS === '1') return true;
  return shell.ext === 'sh' ? is_present(shell.command, ['-c', 'exit 0']) : is_present(shell.command, ['-NoProfile', '-Command', 'exit 0']);
}

let base: string;
let root: string;
const put = (path: string, text: string): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
function run_in(shell: Shell, command: string): string[] {
  const file = join(base, `recipe.${shell.ext}`);
  writeFileSync(file, command + '\n');
  const result = spawnSync(shell.command, [...shell.args, file], { cwd: root, encoding: 'utf8' });
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  return result.stdout.split(/\r?\n/).map((line) => line.trim().replace(/\\/g, '/').replace(/(^| )\.\//, '$1')).filter(Boolean);
}
const with_words = (command: string, words: string): string => command.replace('word1|word2|word3', words);

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'hewtd-recipe-'));
  root = join(base, 'archive', 'repo'); // a repo stored under a folder with a skipped name must still be searched
  const all = 'vault token expired\n';
  put('.documentation/security/all-words.md', `---\ndomains:\n  - security\n---\n${all}`);
  put('.documentation/backend/one-word.md', `---\ndomains: [backend, security]\n---\n${'token '.repeat(30)}\n`);
  put('.documentation/backend/crlf.md', "---\r\ndomains:\r\n- 'security'\r\n---\r\nVault\r\ntoken\r\n");
  put('.documentation/backend/with space.md', '---\ndomains: [security-policy]\n---\nVAULT vault\n');
  for (let i = 0; i < 25; i++) put(`.documentation/features/filler-${i}.md`, 'expired\n');
  for (const path of ['archive/old.md', 'backend/archive/old.md', 'reports/r.md', 'drafts/d.md', 'INDEX.md', 'backend/INDEX.md', 'backend/REGISTRY.md']) {
    put(`.documentation/${path}`, all.repeat(5));
  }
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

describe.each(SHELLS)('search recipe in $name', (shell) => {
  const run_here = it.runIf(has_shell(shell));

  run_here('ranks live docs by distinct words, then hits, and lists at most 20', () => {
    const lines = run_in(shell, with_words(shell.ranked, 'vault|token|expired'));
    expect(lines.slice(0, 4)).toEqual([
      '3 3 .documentation/security/all-words.md',
      '2 2 .documentation/backend/crlf.md',
      '1 30 .documentation/backend/one-word.md',
      '1 2 .documentation/backend/with space.md',
    ]);
    expect(lines).toHaveLength(20);
    expect(lines.slice(4).every((line) => /^1 1 \.documentation\/features\/filler-\d+\.md$/.test(line))).toBe(true);
  }, 60_000);

  run_here('prints nothing, without an error, when no doc matches', () => {
    expect(run_in(shell, with_words(shell.ranked, 'zebra|quokka'))).toEqual([]);
  }, 60_000);

  run_here('filters by a frontmatter value in both list styles, quoted and CRLF', () => {
    expect(run_in(shell, shell.filter).sort()).toEqual([
      '.documentation/backend/crlf.md', '.documentation/backend/one-word.md', '.documentation/security/all-words.md',
    ]);
  }, 60_000);
});

describe('the copies of the recipe', () => {
  it('the skill has every form and puts a docs search tool first', () => {
    for (const command of [ranked_bash, ranked_powershell]) expect(command).toContain('word1|word2|word3');
    expect(section).toContain(SEARCH_FIRST);
    expect(/^description:.*\bfinding or searching for a doc\b/m.test(skill)).toBe(true);
  });

  it('the session brief carries the same commands, PowerShell only on Windows, and stays short', () => {
    const brief = build_brief('linux');
    expect(brief).toContain(SEARCH_FIRST);
    expect(brief).toContain(ranked_bash);
    expect(brief).not.toContain('Get-ChildItem');
    const windows = build_brief('win32');
    expect(windows).toContain(SEARCH_FIRST);
    expect(windows).toContain(ranked_bash);
    expect(windows).toContain(ranked_powershell);
    const bullet = brief.slice(brief.indexOf('- **Finding a doc'), brief.indexOf('\n- **', brief.indexOf('- **Finding a doc') + 1));
    expect(bullet.length).toBeLessThan(600); // loaded in every session
  });

  it('the README of a new tree carries the same commands', async () => {
    const docs_root = join(base, 'new-tree', '.documentation');
    await create_scaffold({ root_path: docs_root, silent: true });
    const readme = readFileSync(join(docs_root, 'README.md'), 'utf8');
    expect(readme).toContain(SEARCH_FIRST);
    expect(readme).toContain(ranked_bash);
    expect(readme).toContain(ranked_powershell);
  });

  it("hewtd's own guard allows every bash form", () => {
    expect(existsSync(join(PACKAGE, 'hooks/pre-tool-use.js'))).toBe(true);
    for (const command of [ranked_bash, filter_bash]) {
      expect(command).not.toBe('');
      const input = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: root, tool_input: { command } });
      const out = execFileSync('node', [join(PACKAGE, 'hooks/pre-tool-use.js')], { input, cwd: root, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: root } });
      expect(out).not.toContain('deny');
    }
  });
});
