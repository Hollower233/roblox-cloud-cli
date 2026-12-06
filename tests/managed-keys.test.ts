import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiKeyManager, HttpClient } from '../src/index.js';

const root = 'https://apis.roblox.com/cloud-authentication/v1';
const robloxCookie = 'fixture-session';
const originalSettings = {
  name: 'Fixture', description: 'Key description', isEnabled: true, allowedCidrs: ['192.0.2.0/24'],
  scopes: [{ scopeType: 'universe', targetParts: ['123'], operations: ['read'], allowAllOperations: false }],
};

function remoteKey(id: string, settings = originalSettings, lastGeneratedTime = '2026-01-01T00:00:00Z') {
  return { id, cloudAuthUserConfiguredProperties: settings, lastGeneratedTime,
    apikeySecretPreview: 'excluded-secret-preview', cloudAuthBadStatus: [] };
}

function setup(fetcher: typeof fetch) {
  const http = new HttpClient({ robloxCookie, fetch: fetcher, intervalMs: 0, retries: 0 });
  return { api: new ApiKeyManager(http), http };
}

test('lists all pages, responds to a verified CSRF challenge, and omits credential previews', async () => {
  const pages: unknown[] = [];
  const { api } = setup(async (url, init) => {
    assert.equal(String(url), root + '/apiKeys');
    assert.equal(init?.method, 'POST');
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('Cookie'), '.ROBLOSECURITY=' + robloxCookie);
    assert.equal(headers.has('x-api-key'), false);
    const body = JSON.parse(String(init?.body));
    pages.push(body.cursor ?? null);
    if (pages.length === 1) return Response.json({ errors: [{ code: 0, message: 'Token Validation Failed' }] },
      { status: 403, headers: { 'x-csrf-token': 'fixture-challenge' } });
    if (pages.length === 2) assert.equal(headers.get('x-csrf-token'), 'fixture-challenge');
    return body.cursor ? Response.json({ cloudAuthInfo: [remoteKey('key-2')] })
      : Response.json({ cloudAuthInfo: [remoteKey('key-1')], nextCursor: 'page-2' });
  });
  const result = await api.list();
  assert.deepEqual(result.map(key => key.id), ['key-1', 'key-2']);
  assert.deepEqual(pages, [null, null, 'page-2']);
  assert.doesNotMatch(JSON.stringify(result), /excluded-secret-preview/);
});

test('grant and revoke change exactly one scope and preserve other configuration', async () => {
  let current = structuredClone(originalSettings);
  let patches = 0;
  const { api } = setup(async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith('/apiKeys')) return Response.json({ cloudAuthInfo: [remoteKey('key-1', current)] });
    if (init?.method === 'PATCH') {
      patches++;
      const body = JSON.parse(String(init.body));
      assert.equal(body.cloudAuthId, 'key-1');
      const { scopes, ...rest } = body.cloudAuthUserConfiguredProperties;
      const { scopes: oldScopes, ...original } = originalSettings;
      assert.deepEqual(rest, original);
      assert.deepEqual(scopes[0], oldScopes[0]);
      current = body.cloudAuthUserConfiguredProperties;
    }
    return Response.json({ cloudAuthInfo: remoteKey('key-1', current) });
  });
  const badge = { scopeType: 'legacy-universe.badge', operations: ['manage-and-spend-robux'], targetParts: ['*'] };
  const preview = await api.changeGrant('Fixture', badge, 'grant', { dryRun: true });
  assert.equal(preview.state, 'planned');
  assert.equal(patches, 0);
  assert.equal((await api.changeGrant('Fixture', badge, 'grant')).state, 'verified');
  assert.deepEqual(current.scopes.at(-1), { ...badge, allowAllOperations: false });
  assert.equal((await api.changeGrant('Fixture', badge, 'grant')).state, 'verified');
  assert.equal(patches, 1);
  assert.equal((await api.changeGrant('Fixture', badge, 'revoke')).state, 'verified');
  assert.deepEqual(current, originalSettings);
});

test('create, duplicate and rotate save the one-time secret before readback', async () => {
  const saved: [string, string][] = [];
  const records = new Map([['source-1', remoteKey('source-1')]]);
  let next = 0;
  const { api } = setup(async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith('/apiKeys')) return Response.json({ cloudAuthInfo: [...records.values()] });
    if (init?.method === 'POST') {
      const rotate = path.endsWith('/regenerate');
      const id = rotate ? 'source-1' : `generated-${++next}`;
      const settings = rotate ? originalSettings : JSON.parse(String(init.body)).cloudAuthUserConfiguredProperties;
      const record = remoteKey(id, settings, '2026-02-01T00:00:00Z');
      records.set(id, record);
      return Response.json({ cloudAuthInfo: record, apikeySecret: `mock-secret-${id}` });
    }
    const id = path.split('/').at(-1)!;
    if (id.startsWith('generated-')) assert.ok(saved.some(entry => entry[0] === id));
    return Response.json({ cloudAuthInfo: records.get(id) });
  });
  const options = { saveSecret: async (id: string, secret: string) => { saved.push([id, secret]); } };
  const created = await api.create({ name: 'New Key', enabled: false }, options);
  assert.equal(created.state, 'verified');
  assert.equal(created.readback?.settings.enabled, false);
  const copied = await api.duplicate('Fixture', 'Copy', options);
  assert.equal(copied.state, 'verified');
  assert.deepEqual(copied.readback?.settings.scopes, originalSettings.scopes);
  const rotated = await api.rotate('source-1', options);
  assert.equal(rotated.state, 'verified');
  assert.deepEqual(saved.map(entry => entry[0]), ['generated-1', 'generated-2', 'source-1']);
  assert.doesNotMatch(JSON.stringify([created, copied, rotated]), /mock-secret|excluded-secret-preview/);
});

test('does not replay an uncertain Key write and validates deletion with a detail read', async () => {
  let present = true;
  let writes = 0;
  const { api } = setup(async (_url, init) => {
    if (init?.method === 'DELETE') {
      present = false;
      writes++;
      throw new Error('connection lost after deletion');
    }
    return present ? Response.json({ cloudAuthInfo: remoteKey('key-1') }) : new Response(null, { status: 404 });
  });
  assert.equal((await api.delete('key-1', { dryRun: true })).state, 'planned');
  assert.equal(writes, 0);
  assert.equal((await api.delete('key-1')).state, 'verified');
  assert.equal(writes, 1);
});

test('Key-management Cookie is restricted to its exact methods and paths', async () => {
  const { http } = setup(async () => assert.fail('Unsupported request must fail before fetch'));
  await assert.rejects(http.request(root + '/apiKey/key-1?secret=1', { cookieAuth: true }), { code: 'ARGUMENT_ERROR' });
  await assert.rejects(http.request(root + '/apiKey/key-1', { cookieAuth: true, method: 'POST', body: {} }), { code: 'ARGUMENT_ERROR' });
  await assert.rejects(http.request(root + '/apiKey/key-1/regenerate', { cookieAuth: true }), { code: 'ARGUMENT_ERROR' });
  await assert.rejects(http.request('https://badges.roblox.com/cloud-authentication/v1/apiKeys', { cookieAuth: true, body: {} }), { code: 'ARGUMENT_ERROR' });
});
