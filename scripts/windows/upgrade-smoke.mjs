import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { installLatest, writeCommand, writeStartupShortcut } from './install-rbx.mjs';

function fixtureRelease(build, archive, digest = createHash('sha256').update(archive).digest('hex')) {
  let downloads = 0;
  return {
    downloads: () => downloads,
    async fetch(url) {
      if (url.endsWith('/releases/latest')) {
        return Response.json({
          tag_name: `rbx-build-${build}`,
          assets: [{ name: 'rbx-windows.zip', state: 'uploaded', digest: `sha256:${digest}` }],
        });
      }
      assert.ok(url.endsWith(`/rbx-build-${build}/rbx-windows.zip`), url);
      downloads += 1;
      return new Response(archive);
    },
  };
}

test('Windows CLI installs, rejects a corrupt update, and activates the next build', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rbx-upgrade-'));
  try {
    const archives = resolve(process.env.RBX_UPGRADE_TEST_DIR ?? 'upgrade-test');
    const oldArchive = await readFile(join(archives, 'old.zip'));
    const newArchive = await readFile(join(archives, 'new.zip'));
    const old = fixtureRelease(1, oldArchive);
    assert.equal(await installLatest(root, old.fetch), 1);
    const bin = await writeCommand(root);
    const shortcut = writeStartupShortcut(root, join(root, 'update-rbx.mjs'), { startupDir: root });
    assert.equal(shortcut, join(root, 'Roblox Cloud CLI Update.lnk'));
    await access(shortcut);
    const rbx = (...args) => execFileSync(process.env.ComSpec, ['/d', '/c', 'rbx.cmd', ...args], {
      cwd: bin, encoding: 'utf8', windowsHide: true,
    }).trim();
    assert.match(rbx('--version'), /\+build\.1$/);
    assert.equal(await installLatest(root, old.fetch), undefined);
    assert.equal(old.downloads(), 1);

    const corrupt = fixtureRelease(2, newArchive, '0'.repeat(64));
    await assert.rejects(installLatest(root, corrupt.fetch), /SHA-256 verification/);
    assert.match(rbx('--version'), /\+build\.1$/);

    const latest = fixtureRelease(2, newArchive);
    assert.equal(await installLatest(root, latest.fetch), 2);
    assert.match(rbx('--version'), /\+build\.2$/);
    assert.match(rbx('--help'), /Usage: rbx/);
    assert.equal(await installLatest(root, old.fetch), undefined);
    assert.match(rbx('--version'), /\+build\.2$/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
