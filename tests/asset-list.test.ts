import assert from 'node:assert/strict';
import test from 'node:test';
import { Command } from 'commander';
import { listGroupAssets } from '../src/assets/list.js';
import { registerAssetUploads } from '../src/cli/commands/assets.js';
import { LocalStore } from '../src/storage/store.js';
import { HttpClient } from '../src/transport/http-client.js';

const options = { groupId: '123', type: 'animation' } as const;
const endpoint = 'https://itemconfiguration.roblox.com/v1/creations/get-assets';

test('asset list uses the group session, follows cursors and preserves asset IDs', async () => {
  const calls: URL[] = [];
  const http = new HttpClient({
    robloxCookie: 'fixture-cookie', apiKey: 'fixture-key', intervalMs: 0, retries: 0,
    fetch: async (input, request) => {
      const url = new URL(String(input));
      calls.push(url);
      assert.equal(url.origin + url.pathname, endpoint);
      assert.equal(url.searchParams.get('groupId'), '123');
      assert.equal(url.searchParams.get('assetType'), '24');
      assert.equal(url.searchParams.get('isArchived'), 'true');
      assert.equal(url.searchParams.get('limit'), '50');
      const headers = new Headers(request?.headers);
      assert.equal(headers.get('cookie'), '.ROBLOSECURITY=fixture-cookie');
      assert.equal(headers.has('x-api-key'), false);
      assert.equal(request?.method, 'GET');
      assert.equal(request?.redirect, 'error');
      if (calls.length === 1) {
        assert.equal(url.searchParams.has('cursor'), false);
        return new Response('{"data":[{"assetId":9007199254740993,"name":"Idle"}],"nextPageCursor":"next/+"}');
      }
      assert.equal(url.searchParams.get('cursor'), 'next/+');
      return Response.json({ data: [{ assetId: '9007199254740993', name: 'Idle' }, { assetId: 2, name: 'Jump' }], nextPageCursor: null });
    },
  });
  const output: unknown[] = [];
  const program = new Command();
  registerAssetUploads(program.command('asset'), {
    async connection(auth) { assert.equal(auth, 'cookie'); return { local: new LocalStore('.'), http }; },
    async universe() { throw new Error('Unexpected universe lookup'); },
    receipt() { throw new Error('Unexpected write receipt'); },
    output(data) { output.push(data); },
    signal: new AbortController().signal,
  });
  await program.parseAsync(['asset', 'list', '--group', '123', '--type', 'animation', '--archived'], { from: 'user' });
  assert.equal(calls.length, 2);
  assert.deepEqual(output, [{
    groupId: '123', type: 'animation', archived: true, count: 2,
    assets: [{ assetId: '9007199254740993', name: 'Idle' }, { assetId: '2', name: 'Jump' }],
  }]);
});

test('group asset listing rejects malformed or repeating pagination', async () => {
  for (const nextPageCursor of ['repeated', 42]) {
    const http = new HttpClient({
      robloxCookie: 'fixture-cookie', intervalMs: 0,
      fetch: async () => Response.json({ data: [], nextPageCursor }),
    });
    await assert.rejects(() => listGroupAssets(http, options), { code: 'INVALID_RESPONSE' });
  }
});

test('the session allowlist rejects other methods, endpoints and extra query parameters', async () => {
  const http = new HttpClient({
    robloxCookie: 'fixture-cookie', intervalMs: 0, retries: 0,
    fetch: async () => { assert.fail('The request must be rejected before fetch'); },
  });
  const query = '?groupId=123&assetType=24&isArchived=false&limit=50';
  await assert.rejects(() => http.request(endpoint + query, { cookieAuth: true, method: 'POST' }), { code: 'ARGUMENT_ERROR' });
  await assert.rejects(() => http.request(endpoint + query + '&groupId=456', { cookieAuth: true }), { code: 'ARGUMENT_ERROR' });
  await assert.rejects(() => http.request(endpoint + '/other' + query, { cookieAuth: true }), { code: 'ARGUMENT_ERROR' });
  await assert.rejects(() => listGroupAssets(new HttpClient(), options), { code: 'AUTH_REQUIRED' });
});
