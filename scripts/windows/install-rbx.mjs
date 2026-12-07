import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout } from 'node:timers/promises';

const repository = 'Hollower233/roblox-cloud-cli';
const archiveName = 'rbx-windows.zip';
const node = process.execPath;
const npm = join(dirname(node), 'node_modules', 'npm', 'bin', 'npm-cli.js');
const hour = 60 * 60 * 1000;

function run(executable, args, options = {}) {
  const result = spawnSync(executable, args, {
    encoding: 'utf8', windowsHide: true, timeout: 5 * 60 * 1000, ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${executable} failed (${result.status}): ${result.stderr.trim().slice(-1500)}`);
  }
  return result.stdout;
}

async function withLock(root, name, action) {
  const hash = createHash('sha256').update(resolve(root).toLowerCase()).digest('hex');
  const pipe = `\\\\.\\pipe\\roblox-cloud-cli-${name}-${hash}`;
  const server = createServer((socket) => socket.destroy());
  try {
    await new Promise((ready, reject) => {
      server.once('error', reject);
      server.listen(pipe, ready);
    });
  } catch (error) {
    if (error.code === 'EADDRINUSE') return;
    throw error;
  }
  try {
    return await action();
  } finally {
    server.close();
  }
}

async function currentBuild(root) {
  try {
    const build = (await readFile(join(root, 'current'), 'utf8')).trim();
    if (!/^[1-9]\d*$/.test(build)) throw new Error('Invalid installed build number.');
    return Number(build);
  } catch (error) {
    if (error.code === 'ENOENT') return 0;
    throw error;
  }
}

async function request(url, fetchRelease, signal) {
  const timeout = AbortSignal.timeout(90_000);
  const response = await fetchRelease(url, {
    headers: { 'User-Agent': 'roblox-cloud-cli-updater' },
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  });
  if (!response.ok) throw new Error(`GitHub request failed with HTTP ${response.status}.`);
  return response;
}

async function latestRelease(fetchRelease, signal) {
  const release = await (await request(`https://api.github.com/repos/${repository}/releases/latest`, fetchRelease, signal)).json();
  const match = /^rbx-build-([1-9]\d*)$/.exec(release.tag_name);
  if (!match) throw new Error('Unrecognized rbx release tag.');
  const build = Number(match[1]);
  if (!Number.isSafeInteger(build)) throw new Error('Invalid release build number.');
  return { build, tag: release.tag_name, assets: release.assets };
}

function archiveDigest(release) {
  const asset = release.assets?.find((entry) => entry.name === archiveName && entry.state === 'uploaded');
  const digest = /^sha256:([0-9a-f]{64})$/i.exec(asset?.digest);
  if (!digest) throw new Error('The Windows archive is missing its SHA-256 digest.');
  return digest[1].toLowerCase();
}

export async function checkLatest(root, fetchRelease = fetch, signal) {
  const release = await latestRelease(fetchRelease, signal);
  const installed = await currentBuild(root);
  if (release.build > installed) {
    archiveDigest(release);
    return { status: 'update_available', currentBuild: installed, latestBuild: release.build };
  }
  return { status: 'up_to_date', currentBuild: installed, latestBuild: release.build };
}

export async function installLatest(root, fetchRelease = fetch, signal) {
  await mkdir(root, { recursive: true });
  return withLock(root, 'install', async () => {
    const release = await latestRelease(fetchRelease, signal);
    const build = release.build;
    const previousBuild = await currentBuild(root);
    if (build <= previousBuild) {
      return { status: 'up_to_date', currentBuild: previousBuild, latestBuild: build };
    }
    const digest = archiveDigest(release);
    const url = `https://github.com/${repository}/releases/download/${release.tag}/${archiveName}`;
    const bytes = Buffer.from(await (await request(url, fetchRelease, signal)).arrayBuffer());
    if (createHash('sha256').update(bytes).digest('hex') !== digest) {
      throw new Error('The rbx update archive failed SHA-256 verification.');
    }

    const versions = join(root, 'versions');
    await mkdir(versions, { recursive: true });
    const stage = await mkdtemp(join(versions, '.stage-'));
    try {
      const archive = join(stage, archiveName);
      const unpacked = join(stage, 'package');
      await writeFile(archive, bytes);
      await mkdir(unpacked);
      run(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', archive, '-C', unpacked]);
      const metadata = JSON.parse(await readFile(join(unpacked, 'rbx-release.json'), 'utf8'));
      if (metadata.build !== build || !/^[0-9a-f]{40}$/.test(metadata.commit)) {
        throw new Error('The rbx archive metadata does not match the release.');
      }

      const installed = join(versions, String(build));
      if (!existsSync(installed)) {
        run(node, [npm, 'ci', '--omit=dev', '--no-audit', '--no-fund'], { cwd: unpacked });
        run(node, [join(unpacked, 'dist', 'cli', 'main.js'), '--version']);
        await rename(unpacked, installed);
      }
      // The target may already exist if a previous run stopped before activating it.
      run(node, [join(installed, 'dist', 'cli', 'main.js'), '--version']);
      const launcher = join(root, 'rbx-launcher.cjs');
      if (!existsSync(launcher)) await copyFile(join(installed, 'rbx-launcher.cjs'), launcher);

      const pointer = join(stage, 'current');
      await writeFile(pointer, String(build));
      signal?.throwIfAborted();
      await rename(pointer, join(root, 'current'));
      return { status: 'updated', previousBuild, currentBuild: build, latestBuild: build };
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  });
}

export async function writeCommand(root) {
  const bin = join(root, 'bin');
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, 'rbx.cmd'), '@echo off\r\nnode "%~dp0..\\rbx-launcher.cjs" %*\r\n');
  return bin;
}

const configureWindowsScript = String.raw`
$ErrorActionPreference = 'Stop'
if ($env:RBX_INSTALL_BIN) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
    try {
        $userPath = $key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
        if (($userPath -split ';') -notcontains $env:RBX_INSTALL_BIN) {
            $newPath = (@($env:RBX_INSTALL_BIN, $userPath) | Where-Object { $_ }) -join ';'
            $kind = if ($null -ne $key.GetValue('Path')) { $key.GetValueKind('Path') } else { 'ExpandString' }
            [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')
            $key.SetValue('Path', $newPath, $kind)
        }
    } finally {
        $key.Dispose()
    }
}

$shell = New-Object -ComObject WScript.Shell
$startup = if ($env:RBX_STARTUP_DIR) { $env:RBX_STARTUP_DIR } else { [Environment]::GetFolderPath('Startup') }
$path = Join-Path $startup 'Roblox Cloud CLI Update.lnk'
$shortcut = $shell.CreateShortcut($path)
$shortcut.TargetPath = $env:RBX_INSTALL_NODE
$shortcut.Arguments = '"' + $env:RBX_INSTALL_WORKER + '" launch "' + $path + '"'
$shortcut.WorkingDirectory = $env:RBX_INSTALL_ROOT
$shortcut.WindowStyle = 7
$shortcut.Save()
[Console]::OutputEncoding = [Text.Encoding]::UTF8
[Console]::Write($path)
`;

export function writeStartupShortcut(root, worker, { bin = '', startupDir = '' } = {}) {
  const powershell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return run(powershell, ['-NoProfile', '-NonInteractive', '-Command', configureWindowsScript], {
    env: {
      ...process.env, RBX_INSTALL_BIN: bin, RBX_STARTUP_DIR: startupDir,
      RBX_INSTALL_ROOT: root, RBX_INSTALL_NODE: node, RBX_INSTALL_WORKER: worker,
    },
  }).trim();
}

function startWatcher(worker, shortcut) {
  const child = spawn(node, [worker, 'watch', shortcut], {
    detached: true, windowsHide: true, stdio: 'ignore',
  });
  child.unref();
}

async function watch(root, shortcut) {
  await withLock(root, 'watch', async () => {
    while (existsSync(shortcut)) {
      const errorLog = join(root, 'last-update-error.txt');
      try {
        await installLatest(root);
        await rm(errorLog, { force: true });
      } catch (error) {
        await writeFile(errorLog, `${new Date().toISOString()} ${error.message}\n`);
      }
      await setTimeout(hour);
    }
  });
}

async function main() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (process.platform !== 'win32' || major < 22 || (major === 22 && minor < 13) || !existsSync(npm)) {
    throw new Error('The Windows installer requires Node.js 22.13 or later with npm.');
  }

  const script = fileURLToPath(import.meta.url);
  const [mode, shortcut] = process.argv.slice(2);
  if (mode === 'launch' && shortcut) {
    startWatcher(script, shortcut);
    return;
  }
  if (mode === 'watch' && shortcut) {
    await watch(dirname(script), shortcut);
    return;
  }
  if (mode) throw new Error('Usage: node install-rbx.mjs');

  const root = join(process.env.LOCALAPPDATA, 'roblox-cloud-cli-install');
  await installLatest(root);
  if (!await currentBuild(root)) throw new Error('Another installation is running. Try again once it finishes.');
  const bin = await writeCommand(root);
  const worker = join(root, 'update-rbx.mjs');
  await copyFile(script, worker);
  const startupLink = writeStartupShortcut(root, worker, { bin });
  startWatcher(worker, startupLink);
  console.log('rbx installed with hourly updates. Open a new terminal and run rbx --version.');
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
