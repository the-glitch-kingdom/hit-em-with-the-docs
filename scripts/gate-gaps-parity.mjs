#!/usr/bin/env node
/**
 * gate:gaps parity (#130): the same 16 misses fed in both input forms (the eval question-set JSONL, and gaps.v1 with
 * tier, nearest_doc and missing_facets) against tests/fixtures/gaps-parity-130, scored against a hand key.
 * Exit 1 when either form is under the floor (14/16), when a miss gets a different target in the two forms, or when
 * the withheld value reaches any output. Usage: node scripts/gate-gaps-parity.mjs   (run `npm run build` first)
 */
import { execFileSync, spawnSync } from 'child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';

const root_dir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = join(root_dir, 'tests/fixtures/gaps-parity-130');
const cli = join(root_dir, 'dist/cli/index.js');
if (!existsSync(cli)) { console.error('gate:gaps parity: run `npm run build` first'); process.exit(2); }
const key = JSON.parse(readFileSync(join(fixture, 'key.json'), 'utf-8'));
// built here so no secret-shaped literal is committed; the fixture files hold the @@PASS@@ token
const value = ['S3cr', '3tPass9'].join('');
const fill = (text) => text.replaceAll('@@PASS@@', value);

const temp = mkdtempSync(join(tmpdir(), 'gate-parity-'));
const repo = join(temp, 'repo');
try {
  cpSync(join(fixture, 'repo'), repo, { recursive: true });
  for (const file of readdirSync(repo, { recursive: true })) {
    const abs_path = join(repo, file);
    if (/\.md$/.test(file)) writeFileSync(abs_path, fill(readFileSync(abs_path, 'utf-8')));
  }
  writeFileSync(join(repo, 'src/boot.ts'), `const DEFAULT_PASS = '${value}';\nexport function start_worker() { return 1; }\n`);
  writeFileSync(join(repo, 'src/pool.ts'), 'export function open_pool() { return 1; }\n');
  writeFileSync(join(repo, '.gitignore'), '.hewtd/\n*.input\n');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=gate', '-c', 'user.email=gate@example.com', ...args], { cwd: repo, encoding: 'utf-8' });
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'fixture');

  const forms = { 'question set': 'gaps.jsonl', 'gaps.v1': 'gaps.v1.json' };
  const targets = {};
  const outputs = [];
  for (const [form, file] of Object.entries(forms)) {
    writeFileSync(join(repo, `${form.replace(/\W/g, '')}.input`), fill(readFileSync(join(fixture, file), 'utf-8')));
    const result = spawnSync('node', [cli, 'reconcile', '--gaps', `${form.replace(/\W/g, '')}.input`, '--json'], { cwd: repo, encoding: 'utf-8', env: { ...process.env, HOME: temp } });
    let out;
    try { out = JSON.parse(result.stdout); } catch { throw new Error(`${form}: the CLI did not print JSON (exit ${result.status}): ${(result.stderr || result.stdout).slice(0, 300)}`); }
    outputs.push(result.stdout);
    targets[form] = Object.fromEntries(key.cases.map((spec) => {
      const proposal = out.coverage.proposals.find((found) => found.closes.some((closed) => closed.key === spec.id));
      return [spec.id, proposal ? `${proposal.kind}:${proposal.doc ?? 'new'}` : 'none'];
    }));
  }

  const problems = [];
  for (const form of Object.keys(forms)) {
    const right = key.cases.filter((spec) => targets[form][spec.id] === `${spec.kind}:${spec.doc ?? 'new'}`);
    const wrong = key.cases.filter((spec) => !right.includes(spec)).map((spec) => `${spec.id} (${targets[form][spec.id]}, expected ${spec.kind}:${spec.doc ?? 'new'})`);
    console.log(`${right.length >= key.floor ? 'ok  ' : 'FAIL'}  ${form}: ${right.length}/${key.cases.length} targets right (floor ${key.floor})${wrong.length ? `; wrong: ${wrong.join(', ')}` : ''}`);
    if (right.length < key.floor) problems.push(`${form} is under the floor`);
  }
  const [first, second] = Object.keys(forms);
  const differing = key.cases.filter((spec) => targets[first][spec.id] !== targets[second][spec.id]);
  console.log(`${differing.length ? 'FAIL' : 'ok  '}  the two forms agree on every target${differing.length ? `; differ: ${differing.map((spec) => `${spec.id} (${targets[first][spec.id]} vs ${targets[second][spec.id]})`).join(', ')}` : ''}`);
  if (differing.length) problems.push('the forms differ');
  const hewtd_files = readdirSync(join(repo, '.hewtd'), { recursive: true }).filter((file) => /\.(md|json|jsonl)$/.test(file)).map((file) => { try { return readFileSync(join(repo, '.hewtd', file), 'utf-8'); } catch { return ''; } });
  const leaked = [...outputs, ...hewtd_files].some((text) => text.includes(value));
  console.log(`${leaked ? 'FAIL' : 'ok  '}  no withheld value in any output`);
  if (leaked) problems.push('a value leaked');
  console.log(`\ngate:gaps parity ${problems.length ? 'FAILED' : 'passed'}`);
  process.exitCode = problems.length ? 1 : 0;
} finally {
  rmSync(temp, { recursive: true, force: true });
}
