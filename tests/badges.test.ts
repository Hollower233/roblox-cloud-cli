import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import sharp from 'sharp';
import { createBadge, getFreeBadgeQuota, HttpClient, permissionFeatures } from '../src/index.js';

async function fixture(t: TestContext) {
  const backupDirectory = await mkdtemp(join(tmpdir(), 'rbx-badge-'));
  t.after(() => rm(backupDirectory, { recursive: true, force: true }));
  const image = join(backupDirectory, 'badge.png');
  await sharp({ create: { width: 32, height: 32, channels: 4, background: '#00aaff' } }).png().toFile(image);
  return { fields: { name: 'First Win', image }, backupDirectory };
}

test('offline preview needs no credentials and quota rejects invalid responses', async t => {
  const { fields, backupDirectory } = await fixture(t);
  const http = new HttpClient({ fetch: async () => assert.fail('Offline preview must not contact Roblox') });
  const result = await createBadge(http, '123', fields, { dryRun: true, backupDirectory });
  assert.equal(result.state, 'planned');
  assert.equal(result.request.body?.expectedCost, 0);
  assert.equal(result.request.body?.isActive, true);
  assert.equal(result.backupPath, undefined);

  const invalid = new HttpClient({ fetch: async () => Response.json(-1) });
  await assert.rejects(getFreeBadgeQuota(invalid, '123'), { code: 'INVALID_RESPONSE' });
  const requirement = permissionFeatures('badge-create')[0]?.requirements[0];
  assert.equal(requirement?.scope, 'legacy-universe.badge:manage-and-spend-robux');
  assert.equal(requirement?.target, 'none');
});

test('creation uploads the original icon for zero Robux and verifies its exact badge ID', async t => {
  const { fields, backupDirectory } = await fixture(t);
  const calls: string[] = [];
  const original = await readFile(fields.image);
  const badgeId = '9007199254740993';
  const iconImageId = '9007199254740995';
  const http = new HttpClient({ apiKey: 'fixture-key', intervalMs: 0, retries: 0, fetch: async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    calls.push(`${init?.method} ${url.hostname}${url.pathname}`);
    if (init?.method === 'POST') {
      const form = init.body as FormData;
      assert.equal(headers.get('x-api-key'), 'fixture-key');
      assert.deepEqual([...form.keys()], ['name', 'description', 'paymentSourceType', 'expectedCost', 'isActive', 'files']);
      assert.equal(form.get('name'), fields.name);
      assert.equal(form.get('description'), 'Win a round');
      assert.equal(form.get('expectedCost'), '0');
      assert.equal(form.get('isActive'), 'false');
      const icon = form.get('files') as File;
      assert.equal(icon.type, 'image/png');
      assert.deepEqual(Buffer.from(await icon.arrayBuffer()), original);
      return new Response(`{"id":${badgeId},"iconImageId":${iconImageId}}`);
    }
    assert.equal(headers.has('x-api-key'), false);
    assert.equal(headers.has('cookie'), false);
    if (url.pathname.endsWith('free-badges-quota')) return Response.json(1);
    return new Response(`{"id":${badgeId},"name":"First Win","description":"Win a round","enabled":false,"iconImageId":${iconImageId},"awardingUniverse":{"id":123}}`);
  } });
  const receipt = await createBadge(http, '123', { ...fields, description: 'Win a round', enabled: false }, { backupDirectory });
  assert.deepEqual(calls, [
    'GET badges.roblox.com/v1/universes/123/free-badges-quota',
    'POST apis.roblox.com/legacy-badges/v1/universes/123/badges',
    `GET badges.roblox.com/v1/badges/${badgeId}`,
  ]);
  assert.equal(receipt.state, 'verified');
  assert.equal(receipt.badgeId, badgeId);
  assert.equal(receipt.readback?.iconImageId, iconImageId);
  assert.equal(JSON.parse(await readFile(`${receipt.backupPath}.result.json`, 'utf8')).badgeId, badgeId);
});

test('creation stops at zero quota and never retries a rejected or uncertain POST', async t => {
  const { fields, backupDirectory } = await fixture(t);
  let quota = 0;
  let status = 400;
  let posts = 0;
  const http = new HttpClient({ apiKey: 'fixture-key', intervalMs: 0, fetch: async (_url, init) => {
    if (init?.method === 'GET') return Response.json(quota);
    posts++;
    assert.equal((init?.body as FormData).get('expectedCost'), '0');
    return new Response(null, { status });
  } });
  await assert.rejects(createBadge(http, '123', fields, { backupDirectory }), { code: 'BADGE_QUOTA_EXHAUSTED' });
  assert.equal(posts, 0);

  quota = 1;
  await assert.rejects(createBadge(http, '123', fields, { backupDirectory }), { httpStatus: 400 });
  assert.equal(posts, 1);
  status = 503;
  const receipt = await createBadge(http, '123', fields, { backupDirectory });
  assert.equal(posts, 2);
  assert.equal(receipt.state, 'unverified');
  assert.equal(receipt.badgeId, undefined);
  assert.equal(JSON.parse(await readFile(`${receipt.backupPath}.result.json`, 'utf8')).state, 'unverified');
});

test('readback mismatch preserves the created ID and reports an unverified result', async t => {
  const { fields, backupDirectory } = await fixture(t);
  const http = new HttpClient({ apiKey: 'fixture-key', intervalMs: 0, retries: 0, fetch: async (input, init) => {
    if (String(input).endsWith('free-badges-quota')) return Response.json(1);
    if (init?.method === 'POST') return Response.json({ id: 42, iconImageId: 43 });
    return Response.json({ id: 42, iconImageId: 43, name: fields.name, description: '', enabled: true, awardingUniverse: { id: 999 } });
  } });
  const receipt = await createBadge(http, '123', fields, { backupDirectory });
  assert.equal(receipt.state, 'unverified');
  assert.equal(receipt.badgeId, '42');
  assert.equal(receipt.readback?.universeId, '999');
  assert.equal(JSON.parse(await readFile(`${receipt.backupPath}.result.json`, 'utf8')).badgeId, '42');
});
