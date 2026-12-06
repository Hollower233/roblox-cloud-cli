import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { ManagedCliAuth, planManagedGrants, requiredAccess } from '../src/auth/managed-auth.js';
import { CredentialStore } from '../src/auth/credentials.js';
import { LocalStore } from '../src/storage/store.js';

test('plans known resources and merges operations required by the same command', () => {
  assert.deepEqual(planManagedGrants(requiredAccess('badge create', { universeId: '123' })), [
    { scopeType: 'legacy-universe.badge', targetParts: ['*'], operations: ['manage-and-spend-robux'] },
  ]);
  assert.deepEqual(planManagedGrants(requiredAccess('profile-history')), []);
  assert.deepEqual(planManagedGrants(requiredAccess('profile history', { universeId: '123', datastore: 'Default' })), [
    { scopeType: 'universe-datastores.versions', targetParts: ['123', 'Default'], operations: ['list'] },
    { scopeType: 'universe-datastores.objects', targetParts: ['123', 'Default'], operations: ['read'] },
  ]);
});

const skip = process.platform !== 'win32' || process.env.ROBLOX_API_KEY !== undefined;
test('Cookie setup creates once, grants missing permissions, and rotates once on a blank installation', { skip }, async t => {
  const originalHome = await mkdtemp(join(tmpdir(), 'rbx-managed-original-'));
  const newHome = await mkdtemp(join(tmpdir(), 'rbx-managed-new-'));
  t.after(async () => {
    await rm(originalHome, { recursive: true, force: true });
    await rm(newHome, { recursive: true, force: true });
  });
  const first = new LocalStore(originalHome), second = new LocalStore(newHome);
  const remoteId = 'fixture-key-id';
  let config: Record<string, unknown> | undefined;
  let currentSecret = 'fixture-created-secret', generation = '2026-02-01T00:00:00Z';
  let creates = 0, updates = 0, rotations = 0, contacts = 0;
  const remote = () => ({ id: remoteId, ownerId: 123, lastGeneratedTime: generation, cloudAuthUserConfiguredProperties: config });
  const fetcher: typeof fetch = async (input, init) => {
    contacts++;
    const url = new URL(String(input));
    assert.equal(url.hostname, 'apis.roblox.com');
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (url.pathname === '/api-keys/v1/introspect') {
      if (body.apiKey !== currentSecret) return Response.json({}, { status: 401 });
      return Response.json({ name: 'RBX_CLI', authorizedUserId: 123, enabled: true, expired: false, scopes: [] });
    }
    assert.equal(new Headers(init?.headers).get('Cookie'), '.ROBLOSECURITY=fixture-cookie');
    if (url.pathname.endsWith('/apiKeys')) return Response.json({ cloudAuthInfo: config ? [remote()] : [] });
    if (url.pathname.endsWith('/regenerate')) {
      rotations++;
      currentSecret = 'fixture-rotated-secret';
      generation = '2026-02-02T00:00:00Z';
      return Response.json({ cloudAuthInfo: remote(), apikeySecret: currentSecret });
    }
    if (url.pathname.endsWith('/apiKey') && init?.method === 'POST') {
      creates++;
      config = body.cloudAuthUserConfiguredProperties;
      return Response.json({ cloudAuthInfo: remote(), apikeySecret: currentSecret });
    }
    if (url.pathname.endsWith('/apiKey') && init?.method === 'PATCH') {
      updates++;
      assert.equal(body.cloudAuthId, remoteId);
      config = body.cloudAuthUserConfiguredProperties;
    }
    return Response.json({ cloudAuthInfo: remote() });
  };
  const options = { fetch: fetcher, retries: 0, intervalMs: 0 };
  const original = new ManagedCliAuth(first, options);
  assert.deepEqual(await original.setup('fixture-cookie'), { action: 'created', keyId: remoteId });
  assert.deepEqual(await original.setup(), { action: 'reused', keyId: remoteId });

  const read = requiredAccess('datastore get', { universeId: '123', datastore: 'Inventory' });
  const beforePreview = contacts;
  assert.equal(await original.key(read, true), 'fixture-created-secret');
  assert.equal(contacts, beforePreview);
  assert.equal(await original.key(read), 'fixture-created-secret');
  await original.key(read);
  assert.equal(updates, 1);
  assert.deepEqual(config?.scopes, [
    { scopeType: 'universe', targetParts: ['*'], operations: ['read'], allowAllOperations: false },
    { scopeType: 'universe-datastores.objects', targetParts: ['123', 'Inventory'], operations: ['read'], allowAllOperations: false },
  ]);

  const fresh = new ManagedCliAuth(second, options);
  assert.deepEqual(await fresh.setup('fixture-cookie'), { action: 'rotated', keyId: remoteId });
  assert.deepEqual(await fresh.setup(), { action: 'reused', keyId: remoteId });
  assert.equal(await new CredentialStore(second.home).get(), 'fixture-rotated-secret');
  assert.equal(creates, 1);
  assert.equal(rotations, 1);
  assert.equal(updates, 1);

  const fixture = join(newHome, 'managed-command-fixture.mjs');
  await writeFile(fixture, `
let settings = ${JSON.stringify(config)};
let updated = false;
globalThis.fetch = async (input, init) => {
  const path = new URL(input).pathname;
  if (path === '/cloud-authentication/v1/apiKey') {
    const body = JSON.parse(init.body);
    if (init.method !== 'PATCH' || body.cloudAuthId !== '${remoteId}') throw new Error('Unexpected settings update');
    settings = body.cloudAuthUserConfiguredProperties;
    updated = settings.scopes.some(grant => grant.scopeType === 'universe-datastores.objects' && JSON.stringify(grant.targetParts) === '["456","Receipts"]' && grant.operations.includes('read'));
  }
  if (path.startsWith('/cloud-authentication/v1/apiKey')) return Response.json({ cloudAuthInfo: {id:'${remoteId}', cloudAuthUserConfiguredProperties:settings} });
  if (path.startsWith('/datastores/v1/universes/456/') && updated && new Headers(init.headers).get('x-api-key') === 'fixture-rotated-secret') {
    return new Response(null, {status:404});
  }
  throw new Error('The business request ran before the scoped Key update');
};
`, 'utf8');
  const command = spawnSync(process.execPath, ['--import', pathToFileURL(fixture).href, resolve('dist/cli/main.js'),
    '--home', newHome, '--json', 'datastore', 'get', '456', 'Receipts', 'Player_1'], { encoding: 'utf8' });
  assert.equal(command.status, 0, command.stdout + command.stderr);
  assert.equal(JSON.parse(command.stdout).data.entry, null);
});
