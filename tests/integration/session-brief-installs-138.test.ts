import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';

// #138: npm installs register only session-start.js, the plugin runs session-start.js and session-brief.js. Whatever is
// installed, a session gets the brief exactly once.
const PACKAGE = resolve(__dirname, '../..');
const PLUGIN = 'hit-em-with-the-docs@some-marketplace';
const BRIEF_MARK = 'is managed by hit-em-with-the-docs (hewtd)';

let base: string;
let home: string;
let project: string;
const put = (path: string, text: string): void => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const enable = (path: string, on: boolean): void => put(path, JSON.stringify({ enabledPlugins: { [PLUGIN]: on } }));

/** Runs one hook as Claude Code does and returns its additionalContext; the output must be one JSON response. */
function run_hook(name: string, extra: Record<string, string> = {}): string {
  const { CLAUDE_PLUGIN_ROOT: _root, CLAUDE_CONFIG_DIR: _config, CI: _ci, GITHUB_ACTIONS: _actions, ...env } = process.env;
  const result = spawnSync('node', [join(PACKAGE, 'hooks', name)], {
    cwd: project, encoding: 'utf8',
    env: { ...env, HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: project, HIT_EM_WITH_THE_DOCS_UPDATE_POLICY: 'off', ...extra },
  });
  expect(result.status).toBe(0);
  if (!result.stdout.trim()) return '';
  const lines = result.stdout.trim().split('\n');
  expect(lines).toHaveLength(1);
  const output = JSON.parse(lines[0]!).hookSpecificOutput;
  expect(output.hookEventName).toBe('SessionStart');
  return output.additionalContext ?? '';
}
const run_npm = (extra = {}): string => run_hook('session-start.js', extra);
const run_plugin = (): string => {
  const as_plugin = { CLAUDE_PLUGIN_ROOT: PACKAGE };
  return run_hook('session-start.js', as_plugin) + run_hook('session-brief.js', as_plugin);
};
const count_briefs = (context: string): number => context.split(BRIEF_MARK).length - 1;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'hewtd-installs-'));
  home = join(base, 'home');
  project = join(base, 'project');
  mkdirSync(join(project, '.documentation'), { recursive: true });
  mkdirSync(home);
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe('the session brief', () => {
  it('appears once with only the npm package', () => {
    expect(count_briefs(run_npm())).toBe(1);
  });

  it('appears once with only the plugin', () => {
    expect(count_briefs(run_plugin())).toBe(1);
  });

  it.each([
    ['user settings', () => join(home, '.claude/settings.json')],
    ['project settings', () => join(project, '.claude/settings.json')],
    ['local settings', () => join(project, '.claude/settings.local.json')],
  ])('appears once with both, plugin enabled in %s', (_name, get_path) => {
    enable(get_path(), true);
    expect(count_briefs(run_npm())).toBe(0);
    expect(count_briefs(run_npm() + run_plugin())).toBe(1);
  });

  it('comes from npm when the project turns the user plugin off', () => {
    enable(join(home, '.claude/settings.json'), true);
    enable(join(project, '.claude/settings.json'), false);
    expect(count_briefs(run_npm())).toBe(1);
  });

  it('is silent in a repo without .documentation', () => {
    rmSync(join(project, '.documentation'), { recursive: true });
    expect(run_npm() + run_plugin()).toBe('');
  });

  it('survives an unreadable settings file, and never edits settings', () => {
    const path = join(project, '.claude/settings.json');
    put(path, '{ not json');
    expect(count_briefs(run_npm())).toBe(1);
    expect(readFileSync(path, 'utf8')).toBe('{ not json');
  });

  it('is added after the update message, which stays as it was', () => {
    put(join(project, 'node_modules/@theglitchking/hit-em-with-the-docs/package.json'), '{"name":"@theglitchking/hit-em-with-the-docs","version":"0.0.1"}');
    put(join(project, '.claude/.hit-em-with-the-docs-update-cache.json'), JSON.stringify({ latest: '99.0.0', checkedAt: Date.now() }));
    const context = run_npm({ HIT_EM_WITH_THE_DOCS_UPDATE_POLICY: 'nudge' });
    expect(context).toMatch(/^💡 hit-em-with-the-docs v0\.0\.1 → v99\.0\.0 available\./u);
    expect(count_briefs(context)).toBe(1);
  });
});
