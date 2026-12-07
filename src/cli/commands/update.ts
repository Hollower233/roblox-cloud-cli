import { access } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Command } from 'commander';
import { AppError } from '../../core/errors.js';
import { clean, emit } from '../output.js';

interface UpdateResult {
  status: 'up_to_date' | 'update_available' | 'updated';
  currentBuild: number;
  latestBuild: number;
  previousBuild?: number;
}

interface WindowsUpdater {
  checkLatest(root: string, fetchRelease: typeof fetch, signal: AbortSignal): Promise<UpdateResult>;
  installLatest(root: string, fetchRelease: typeof fetch, signal: AbortSignal): Promise<UpdateResult | undefined>;
}

function renderUpdate(result: UpdateResult): string {
  if (result.status === 'update_available') {
    return `Build ${result.currentBuild} installed. Build ${result.latestBuild} is available. Run rbx update to install it.`;
  }
  if (result.status === 'updated') {
    return `Updated from build ${result.previousBuild} to build ${result.currentBuild}. The next rbx command will use it.`;
  }
  return `rbx is up to date (build ${result.currentBuild}).`;
}

export function registerUpdate(program: Command, json: () => boolean, signal: AbortSignal): void {
  program.command('update')
    .description('Check for and install the latest Windows CLI build')
    .option('--check', 'Check for a new build without downloading or installing it')
    .action(async ({ check }: { check?: boolean }) => {
      if (process.platform !== 'win32') {
        throw new AppError('UNSUPPORTED_PLATFORM', 'rbx update requires the managed Windows installation.');
      }
      const packageDirectory = new URL('../../../', import.meta.url);
      const versions = dirname(fileURLToPath(packageDirectory));
      const moduleUrl = new URL('install-rbx.mjs', packageDirectory);
      if (basename(versions) !== 'versions' || !/^[1-9]\d*$/.test(basename(fileURLToPath(packageDirectory)))) {
        throw new AppError('ARGUMENT_ERROR', 'rbx update requires installation with install-rbx.mjs.');
      }
      try {
        await access(moduleUrl);
      } catch {
        throw new AppError('ARGUMENT_ERROR', 'rbx update requires installation with install-rbx.mjs.');
      }

      let result: UpdateResult | undefined;
      try {
        const updater: WindowsUpdater = await import(moduleUrl.href);
        const root = dirname(versions);
        result = check
          ? await updater.checkLatest(root, fetch, signal)
          : await updater.installLatest(root, fetch, signal);
      } catch (error) {
        if (signal.aborted) throw new AppError('CANCELLED', 'Update cancelled.');
        const detail = error instanceof Error ? clean(error.message) : 'Unknown error.';
        throw new AppError('UPDATE_FAILED', `Could not ${check ? 'check for updates' : 'update rbx'}. ${detail}`);
      }
      if (!result) throw new AppError('STORAGE_LOCKED', 'An rbx update is already running. Try again when it finishes.');
      emit(result, json(), renderUpdate(result));
    });
}
