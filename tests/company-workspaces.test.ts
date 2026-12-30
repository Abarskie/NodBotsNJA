import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { registerCompanyWorkspaces } from '../src/server/company-workspaces.ts';

test('company registration survives concurrent creates without leaking connection secrets', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nod-companies-'));
  const app = Fastify();
  try {
    await registerCompanyWorkspaces(app, root);
    const results = await Promise.all(
      ['Company B', 'Company C'].map((name) =>
        app.inject({ method: 'POST', url: '/api/company-workspaces', payload: { name } }),
      ),
    );
    for (const result of results) assert.equal(result.statusCode, 200);
    const listing = (await app.inject('/api/company-workspaces')).json();
    assert.equal(listing.currentId, 'al-narjis');
    assert.deepEqual(
      new Set(listing.workspaces.map((item: { name: string }) => item.name)),
      new Set(['Al Narjis', 'Company B', 'Company C']),
    );
    assert.ok(
      listing.workspaces.every((item: object) => Object.keys(item).sort().join(',') === 'id,name'),
    );
    const registry = JSON.parse(await readFile(join(root, 'companies.json'), 'utf8'));
    assert.equal(new Set(registry.map((item: { port: number }) => item.port)).size, 3);
    const duplicate = await app.inject({
      method: 'POST',
      url: '/api/company-workspaces',
      payload: { name: 'company b' },
    });
    assert.equal(duplicate.statusCode, 409);
    const missing = await app.inject({
      method: 'POST',
      url: '/api/company-workspaces/unknown/open',
    });
    assert.equal(missing.statusCode, 404);
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
