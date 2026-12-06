import { join } from 'node:path';
import { Option, type Command } from 'commander';
import { createBadge, getBadge, getFreeBadgeQuota, listBadges, type BadgeStatusFilter } from '../../badges/badges.js';
import { HttpClient } from '../../transport/http-client.js';
import type { CommandContext } from '../context.js';

export function registerBadges(program: Command, context: CommandContext): void {
  const badges = program.command('badge').description('List, inspect and create experience badges');
  badges.command('list <game>').description('List badges visible to your Roblox session, including disabled badges for managers')
    .addOption(new Option('--status <status>', 'Filter by badge status').choices(['all', 'enabled', 'disabled']).default('all'))
    .action(async (game: string, options: { status: BadgeStatusFilter }) => {
      const { universeId, http } = await context.universe(game, 'cookie');
      const results = await listBadges(http, universeId, options.status);
      context.output({ universeId, status: options.status, badges: results });
    });
  badges.command('get <badge-id>').description('Read badge details, including a disabled badge with a known ID')
    .action(async (badgeId: string) => context.output(await getBadge(new HttpClient({ signal: context.signal }), badgeId)));
  badges.command('quota <game>').description('Read free badge slots remaining for the current UTC day')
    .action(async (game: string) => {
      const { universeId, http } = await context.universe(game, 'none');
      context.output({ universeId, freeQuota: await getFreeBadgeQuota(http, universeId) });
    });
  badges.command('create <game>').description('Create a badge with an expected price of 0 Robux')
    .requiredOption('--name <text>', 'Badge name')
    .requiredOption('--image <path>', 'PNG or JPEG icon')
    .option('--description <text>', 'Badge description')
    .option('--disabled', 'Create a disabled badge')
    .option('--dry-run', 'Validate and preview locally without contacting Roblox')
    .action(async (game: string, options: { name: string; image: string; description?: string; disabled?: boolean; dryRun?: boolean }) => {
      const { universeId, http, local } = await context.universe(game, options.dryRun ? 'none' : 'apiKey');
      const run = () => createBadge(http, universeId, {
        name: options.name, description: options.description, image: options.image, enabled: !options.disabled,
      }, { dryRun: options.dryRun, backupDirectory: join(local.home, 'badge-backups') });
      context.receipt(options.dryRun ? await run() : await local.locked(run));
    });
}
