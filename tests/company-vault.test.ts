import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import Fastify from 'fastify';
import {
  createCompanyVault,
  registerCompanyVault,
  vaultPath,
} from '../src/server/company-vault.ts';
import { actionTarget } from '../src/server/action-presentation.ts';
import { readAllowed } from '../src/server/trust-basis.ts';

test('company vaults keep notes and searches in their own root', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nod-vault-'));
  try {
    const first = createCompanyVault(join(directory, 'first'));
    const second = createCompanyVault(join(directory, 'second'));
    await first.save('Company.md', 'Al Narjis private details');
    await second.save('Company.md', 'Other company details');
    assert.equal((await first.read('Company.md')).text, 'Al Narjis private details');
    assert.equal((await second.list('Narjis')).entries.length, 0);
    const note = await first.read('Company.md');
    await first.save('Company.md', 'Updated facts', note.version);
    await assert.rejects(first.save('Company.md', 'Stale facts', note.version), /changed/);
    await assert.rejects(first.save('Company.md', 'Overwrite'), /changed/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('vault paths refuse traversal, hidden data and Windows aliases', () => {
  for (const path of [
    '../key',
    '/outside',
    'a/../../key',
    'a\\key',
    '.env',
    'a/.secret',
    'a/CON.txt',
    'a/key.pem',
    'file.md:stream',
  ]) {
    assert.throws(() => vaultPath(path));
  }
});

test('vault graph links resolve only files in the company vault', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nod-vault-'));
  try {
    const vault = createCompanyVault(directory);
    await vault.save('Index.md', '[[Projects/Launch]] and [Process](Process.md) and [[Missing]]');
    await vault.save('Projects/Launch.md', '[[Index]]');
    await vault.save('Process.md', 'Steps');
    const { links } = await vault.list();
    assert.deepEqual(links, [
      { source: 'Index.md', target: 'Projects/Launch.md' },
      { source: 'Index.md', target: 'Process.md' },
      { source: 'Projects/Launch.md', target: 'Index.md' },
    ]);
    await mkdir(join(vault.root, '.private'));
    await writeFile(join(vault.root, '.private', 'hidden.md'), 'Private');
    assert.equal((await vault.list()).entries.length, 3);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('vault refuses symlink directories', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nod-vault-'));
  try {
    const vault = createCompanyVault(directory);
    await vault.save('Index.md', 'Start');
    const outside = join(directory, 'outside');
    await mkdir(outside);
    await symlink(
      outside,
      join(vault.root, 'shortcut'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    await assert.rejects(vault.save('shortcut/Leak.md', 'Private'), /regular directories/);
    assert.equal((await vault.list()).entries.length, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('company vault HTTP routes preserve versions and attachment bytes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nod-vault-http-'));
  const app = Fastify();
  try {
    registerCompanyVault(app, directory);
    await app.ready();
    assert.equal((await app.inject('/api/company-vault/note?path=Missing.md')).statusCode, 404);
    assert.equal(
      (await app.inject('/api/company-vault/note?path=Missing/Nested.md')).statusCode,
      404,
    );
    const created = await app.inject({
      method: 'PUT',
      url: '/api/company-vault/note',
      payload: { path: 'Company.md', text: 'Initial facts' },
    });
    assert.equal(created.statusCode, 200);
    const note = (await app.inject('/api/company-vault/note?path=Company.md')).json();
    assert.equal(note.text, 'Initial facts');
    assert.equal(note.version, created.json().version);
    const saved = await app.inject({
      method: 'PUT',
      url: '/api/company-vault/note',
      payload: { path: 'Company.md', text: 'Latest facts', version: note.version },
    });
    assert.equal(saved.statusCode, 200);
    assert.equal(
      (
        await app.inject({
          method: 'PUT',
          url: '/api/company-vault/note',
          payload: { path: 'Company.md', text: 'Stale facts', version: note.version },
        })
      ).statusCode,
      409,
    );
    const bytes = Buffer.from([0, 1, 2, 127, 255]);
    const uploaded = await app.inject({
      method: 'POST',
      url: '/api/company-vault/attachment',
      payload: { path: 'Attachments/report.bin', data: bytes.toString('base64') },
    });
    assert.equal(uploaded.statusCode, 200);
    const downloaded = await app.inject(
      '/api/company-vault/attachment?path=Attachments/report.bin',
    );
    assert.equal(downloaded.statusCode, 200);
    assert.deepEqual(downloaded.rawPayload, bytes);
    assert.equal(downloaded.headers['x-content-type-options'], 'nosniff');
    assert.match(String(downloaded.headers['content-disposition']), /^attachment;/);
    assert.equal((await app.inject('/api/company-vault?q=Latest')).json().entries.length, 1);
    assert.equal((await app.inject('/api/company-vault/graph')).json().nodes.length, 2);
    assert.equal(
      (
        await app.inject({
          method: 'DELETE',
          url: '/api/company-vault/note',
          payload: { path: 'Company.md', version: note.version },
        })
      ).statusCode,
      409,
    );
    assert.equal(
      (
        await app.inject({
          method: 'DELETE',
          url: '/api/company-vault/note',
          payload: { path: 'Company.md', version: saved.json().version },
        })
      ).statusCode,
      200,
    );
    assert.equal((await app.inject('/api/company-vault/note?path=Company.md')).statusCode, 404);
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('company vault write actions require non-read trust basis and preflight validation', async () => {
  assert.equal(readAllowed('NOD_company_vault_save', { path: 'Company.md', text: 'x' }), false);
  assert.equal(
    readAllowed('NOD_company_vault_delete', { path: 'Company.md', version: '1' }),
    false,
  );
  assert.equal(readAllowed('NOD_company_vault_copy', { path: 'Attachments/a.pdf' }), true);
  assert.equal(actionTarget('NOD_company_vault_save', { path: 'Company.md' }), 'Company.md');

  const directory = await mkdtemp(join(tmpdir(), 'nod-vault-preflight-'));
  try {
    const vault = createCompanyVault(directory);
    await assert.rejects(vault.preflight('company_vault_copy', { path: 'Missing.pdf' }), /exist/);
    await assert.rejects(
      vault.preflight('company_vault_delete', { path: 'Missing.md', version: '1' }),
      /exist/,
    );
    await assert.rejects(
      vault.preflight('company_vault_save', { path: 'Bad.txt', text: 'x' }),
      /\.md/,
    );
    await vault.preflight('company_vault_save', { path: 'Company.md', text: 'Valid' });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
