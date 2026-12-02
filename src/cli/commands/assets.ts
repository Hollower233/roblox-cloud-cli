import { join } from 'node:path';
import { grantAssetUse } from '../../assets/grant.js';
import { Option, type Command } from 'commander';
import { groupAssetTypes, listGroupAssets, type GroupAssetType } from '../../assets/list.js';
import { getAssetOperation, uploadAssetImage, type AssetUploadOptions } from '../../assets/upload.js';
import { AppError, id } from '../../core/errors.js';
import { HttpClient } from '../../transport/http-client.js';
import type { CommandContext } from '../context.js';

interface UploadFlags {
  type: AssetUploadOptions['type'];
  name: string;
  description?: string;
  group?: string;
  user?: string;
  dryRun?: boolean;
}

export function registerAssetUploads(asset: Command, context: CommandContext): void {
  asset.command('list').description('List published assets of one type owned by a Roblox group')
    .requiredOption('--group <id>', 'Creator group ID', id)
    .addOption(new Option('--type <type>', 'Asset type').choices(Object.keys(groupAssetTypes)).makeOptionMandatory())
    .option('--archived', 'List archived assets')
    .action(async (flags: { group: string; type: GroupAssetType; archived?: boolean }) => {
      const { http } = await context.connection('cookie');
      const archived = flags.archived ?? false;
      const assets = await listGroupAssets(http, { groupId: flags.group, type: flags.type, archived, signal: context.signal });
      context.output({ groupId: flags.group, type: flags.type, archived, count: assets.length, assets });
    });

  asset.command('grant <asset-ids...>').description('Permanently grant an experience Use permission for Roblox assets')
    .requiredOption('--universe <id>', 'Target Universe ID', id)
    .option('--dry-run', 'Validate and preview locally without granting permissions')
    .action(async (assetIds: string[], flags: { universe: string; dryRun?: boolean }) => {
      const options = { universeId: flags.universe, assetIds, dryRun: flags.dryRun, signal: context.signal };
      const http = flags.dryRun ? new HttpClient() : (await context.connection()).http;
      context.receipt(await grantAssetUse(http, options));
    });

  asset.command('upload <path>').description('Upload a PNG/JPEG as a creator-owned Image or Decal')
    .addOption(new Option('--type <type>', 'Asset type').choices(['image', 'decal']).default('image'))
    .requiredOption('--name <text>', 'Roblox asset display name')
    .option('--description <text>', 'Roblox asset description')
    .option('--group <id>', 'Creator group ID', id)
    .option('--user <id>', 'Creator user ID', id)
    .option('--dry-run', 'Validate and preview locally without uploading')
    .action(async (path: string, flags: UploadFlags) => {
      const creator = flags.group
        ? { type: 'Group' as const, id: flags.group }
        : flags.user ? { type: 'User' as const, id: flags.user } : undefined;
      if (!creator || (flags.group && flags.user)) throw new AppError('ARGUMENT_ERROR', 'Choose exactly one of --user or --group.');
      const options = { creator, type: flags.type, name: flags.name, description: flags.description, signal: context.signal };
      if (flags.dryRun) {
        context.receipt(await uploadAssetImage(new HttpClient(), path, { ...options, dryRun: true }));
        return;
      }
      const { http, local } = await context.connection();
      context.receipt(await uploadAssetImage(http, path, { ...options, backupDirectory: join(local.home, 'asset-backups') }));
    });

  asset.command('operation <operation-id>').description('Read the result of an asset upload without uploading again')
    .action(async (operationId: string) => {
      const { http } = await context.connection();
      context.receipt(await getAssetOperation(http, operationId));
    });
}
