import { join } from 'node:path';
import type { Command } from 'commander';
import { createBadge, getFreeBadgeQuota } from '../../badges/badges.js';
import type { CommandContext } from '../context.js';

export function registerBadges(program: Command, context: CommandContext): void {
  const badges = program.command('badge').description('Create free experience badges and check their quota');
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
