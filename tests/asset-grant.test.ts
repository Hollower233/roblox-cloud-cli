import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { grantAssetUse, HttpClient, permissionFeatures } from '../src/index.js';

const universeId = '123456';
const assetIds = ['234567', 'rbxassetid://345678', '456789', 'rbxassetid://234567'];
const grant = { universeId, assetIds };

test('asset grant sends one authenticated PATCH and reports each requested asset in order', async () => {
  let calls = 0;
  const http = new HttpClient({ apiKey: 'fake', intervalMs: 0, fetch: async (url, request) => {
    calls++;
    assert.equal(String(url), 'https://apis.roblox.com/asset-permissions-api/v1/assets/permissions');
    assert.equal(request?.method, 'PATCH');
    assert.equal(new Headers(request?.headers).get('x-api-key'), 'fake');
    assert.deepEqual(JSON.parse(String(request?.body)), {
      subjectType: 'Universe', subjectId: universeId, action: 'Use',
      requests: [{ assetId: 234567 }, { assetId: 345678 }, { assetId: 456789 }],
    });
    return Response.json({
      successAssetIds: [234567, 567890],
      errors: [{ assetId: 345678, code: 'CannotManageAsset' }],
    });
  } });
  const partial = await grantAssetUse(http, grant);
  assert.equal(calls, 1);
  assert.equal(partial.state, 'unverified');
  assert.deepEqual(partial.results, [
    { assetId: '234567', status: 'granted' },
    { assetId: '345678', status: 'failed', code: 'CannotManageAsset' },
    { assetId: '456789', status: 'unconfirmed' },
  ]);
});

test('asset grant requires an explicit success for each asset and handles a conflicting receipt', async () => {
  const http = new HttpClient({ apiKey: 'fake', intervalMs: 0, fetch: async () => Response.json({
    successAssetIds: [234567], errors: [{ assetId: 234567, code: 'UnknownError' }],
  }) });
  assert.deepEqual((await grantAssetUse(http, { universeId, assetIds: ['234567'] })).results, [
    { assetId: '234567', status: 'unconfirmed' },
  ]);
  const successful = new HttpClient({ apiKey: 'fake', intervalMs: 0, fetch: async () => Response.json({
    successAssetIds: [234567], errors: null,
  }) });
  const receipt = await grantAssetUse(successful, { universeId, assetIds: ['234567'] });
  assert.equal(receipt.state, 'verified');
  assert.deepEqual(receipt.results, [{ assetId: '234567', status: 'granted' }]);
});

test('asset grant rejects invalid input locally and never retries ambiguous writes', async () => {
  let calls = 0;
  const http = new HttpClient({ apiKey: 'fake', intervalMs: 0, fetch: async () => {
    calls++;
    return new Response(null, { status: 503 });
  } });
  await assert.rejects(grantAssetUse(http, { ...grant, assetIds: [] }), { code: 'ARGUMENT_ERROR' });
  await assert.rejects(grantAssetUse(http, { ...grant, assetIds: ['9007199254740993'] }), { code: 'ARGUMENT_ERROR' });
  await assert.rejects(grantAssetUse(http, { ...grant, universeId: '0' }), { code: 'ARGUMENT_ERROR' });
  assert.equal(calls, 0);
  const receipt = await grantAssetUse(http, grant);
  assert.equal(calls, 1);
  assert.equal(receipt.state, 'unverified');
  assert.equal(receipt.error?.httpStatus, 503);
  assert.ok(receipt.results.every(item => item.status === 'unconfirmed'));
});

test('asset grant dry-run goes through the CLI without credentials and exposes its scope in auth permissions', () => {
  const result = spawnSync(process.execPath, [
    '--import', 'tsx', 'src/cli/main.ts', '--json', 'asset', 'grant', ...assetIds,
    '--universe', universeId, '--dry-run',
  ], { encoding: 'utf8', env: { ...process.env, ROBLOX_API_KEY: '' } });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const output = JSON.parse(result.stdout);
  assert.equal(output.data.state, 'planned');
  assert.deepEqual(output.data.request.body.requests.map((row: { assetId: number }) => row.assetId), [234567, 345678, 456789]);
  assert.equal(permissionFeatures('asset-grant')[0]?.requirements[0]?.scope, 'asset-permissions:write');
});
