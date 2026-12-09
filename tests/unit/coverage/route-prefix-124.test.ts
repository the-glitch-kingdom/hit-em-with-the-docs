// #124: a route surface carries its router prefix (APIRouter(prefix=), include_router(..., prefix=), app.use('/p', router)), and a doc may write the full path.
import { describe, it, expect, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detect_surfaces } from '../../../src/core/coverage/surfaces/index.js';
import { grade_surfaces } from '../../../src/core/coverage/grade.js';
import type { Surface } from '../../../src/core/coverage/surfaces/index.js';

const repos: string[] = [];
const routes_of = async (files: Record<string, string>): Promise<Surface[]> => {
  const repo = mkdtempSync(join(tmpdir(), 'route-prefix-'));
  repos.push(repo);
  mkdirSync(join(repo, '.documentation'), { recursive: true });
  for (const [path, text] of Object.entries(files)) { mkdirSync(join(repo, path, '..'), { recursive: true }); writeFileSync(join(repo, path), text); }
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['add', '-A'], { cwd: repo });
  execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@a', 'commit', '-qm', 'i'], { cwd: repo });
  return (await detect_surfaces({ repo_root: repo, docs_root: join(repo, '.documentation') })).filter((surface) => surface.kind === 'http-route');
};
const shown = (surfaces: Surface[]): string[] => surfaces.map((surface) => `${surface.name} @ ${surface.prefix ?? '-'}`).sort();
afterAll(() => { for (const repo of repos) rmSync(repo, { recursive: true, force: true }); });

const ITEMS = 'from fastapi import APIRouter\nrouter = APIRouter(PREFIX)\n\n@router.get("/{item_id}")\ndef read_item(item_id): pass\n';
const items = (prefix: string): string => ITEMS.replace('PREFIX', prefix);

describe('route prefixes are recovered (#124)', () => {
  it('FastAPI: APIRouter(prefix=) in the same file', async () => {
    expect(shown(await routes_of({ 'app/items.py': items('prefix="/api/v1/items", tags=["items"]') }))).toEqual(['/{item_id} @ /api/v1/items']);
  });
  it('FastAPI: include_router in another file, by module import and by symbol import, joined with the router own prefix', async () => {
    const main = 'from fastapi import FastAPI\nfrom app.routers import items\nfrom app.routers.users import router as users_router\napp = FastAPI()\napp.include_router(items.router, prefix="/api/v1")\napp.include_router(users_router, prefix="/api/v2")\n';
    const users = 'from fastapi import APIRouter\nrouter = APIRouter()\n\n@router.delete("/{user_id}")\ndef rm(user_id): pass\n';
    const found = await routes_of({ 'app/main.py': main, 'app/routers/items.py': items('prefix="/items"'), 'app/routers/users.py': users });
    expect(shown(found)).toEqual(['/{item_id} @ /api/v1/items', '/{user_id} @ /api/v2']);
  });
  it('FastAPI: nested include (router into router into app)', async () => {
    const main = 'from app import api\napp.include_router(api.router, prefix="/api")\n';
    const api = 'from fastapi import APIRouter\nfrom app.routers import items\nrouter = APIRouter()\nrouter.include_router(items.router, prefix="/v1")\n';
    expect(shown(await routes_of({ 'app/main.py': main, 'app/api.py': api, 'app/routers/items.py': items('prefix="/items"') }))).toEqual(['/{item_id} @ /api/v1/items']);
  });
  it('Express: app.use(path, router) with the router required, imported, or declared in the same file', async () => {
    const router = "const router = require('express').Router();\nrouter.get('/:id', h);\nmodule.exports = router;\n";
    const app = "const items = require('./routes/items');\nconst users = require('./routes/users.js');\napp.use('/api/items', items);\napp.use('/api/users', auth, users);\n";
    const found = await routes_of({ 'src/app.js': app, 'src/routes/items.js': router, 'src/routes/users.js': router.replace('/:id', '/:uid') });
    expect(shown(found)).toEqual(['/:id @ /api/items', '/:uid @ /api/users']);
    const same = "const router = express.Router();\nrouter.get('/ping', h);\napp.use('/v1', router);\n";
    expect(shown(await routes_of({ 'src/same.ts': same }))).toEqual(['/ping @ /v1']);
    const esm = "import items from './routes/items.js';\napp.use('/api/items', items);\n";
    expect(shown(await routes_of({ 'src/app.ts': esm, 'src/routes/items.js': router }))).toEqual(['/:id @ /api/items']);
  });
  it('an unresolved prefix falls back to the local path: unknown import, non-literal prefix, a router mounted twice', async () => {
    const main = 'from somewhere import unknown\napp.include_router(unknown.router, prefix="/x")\napp.include_router(items.router, prefix=settings.PREFIX)\n';
    expect(shown(await routes_of({ 'app/main.py': main, 'app/routers/items.py': items('') }))).toEqual(['/{item_id} @ -']);
    const twice = 'from app.routers import items\napp.include_router(items.router, prefix="/a")\napp.include_router(items.router, prefix="/b")\n';
    expect(shown(await routes_of({ 'app/main.py': twice, 'app/routers/items.py': items('') }))).toEqual(['/{item_id} @ -']);
  });
  it('a route on the app itself has no prefix', async () => {
    expect(shown(await routes_of({ 'app/main.py': 'app = FastAPI()\n@app.get("/health")\ndef h(): pass\n' }))).toEqual(['/health @ -']);
  });
  it('a prefix holding a value placeholders the surface, like a path would', async () => {
    const found = await routes_of({ 'app/items.py': items('prefix="/hosts/10.20.30.40"') });
    expect(found).toHaveLength(1);
    expect(found[0]!.placeholder).toBe(true);
    expect(JSON.stringify(found)).not.toContain('10.20.30.40');
  });
});

describe('a route surface with a prefix is matched by the full path (#124)', () => {
  const route = (name: string, prefix?: string): Surface => ({ kind: 'http-route', name, file: 'app/items.py', line: 4, source_kind: 'decorator-route', ...(prefix && { prefix }) });
  const grade_of = (surface: Surface, text: string): string => grade_surfaces([surface], [{ path: 'api.md', text, sources: ['app/items.py'] }])[0]!.grade;
  it('prefix + path, method + full path, and the local path alone all name it', () => {
    const surface = route('/{item_id}', '/api/v1/items');
    expect(grade_of(surface, 'GET /api/v1/items/{item_id} returns one item by its id and 404 when it is missing.')).toBe('explained');
    expect(grade_of(surface, 'The `/{item_id}` route returns one item by its id and 404 when it is missing.')).toBe('explained');
  });
  it('the root of a router is its prefix', () => {
    expect(grade_of(route('/', '/api/v1/items'), 'GET /api/v1/items lists every item the caller may see.')).toBe('explained');
  });
  it('a wrong prefix, a longer path and an unprefixed surface do not match', () => {
    expect(grade_of(route('/{item_id}', '/api/v1/items'), 'GET /api/v2/items/{item_id} returns one item by its id and 404 when missing.')).toBe('absent');
    expect(grade_of(route('/{item_id}', '/api/v1/items'), 'GET /api/v1/items/{item_id}/history returns the history of one item.')).toBe('absent');
    expect(grade_of(route('/{item_id}'), 'GET /api/v1/items/{item_id} returns one item by its id.')).toBe('absent');
  });
});
