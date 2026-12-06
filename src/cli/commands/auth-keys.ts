import type { Command } from 'commander';
import { CredentialStore, managedKeySecretStore, robloxCookieCredential } from '../../auth/credentials.js';
import { ApiKeyManager, managedKeyId, parseApiKeySettings, type ApiKeySettings, type ApiKeyWriteResult } from '../../auth/managed-keys.js';
import { AppError } from '../../core/errors.js';
import { RobloxApi } from '../../roblox/api.js';
import type { LocalStore } from '../../storage/store.js';
import { HttpClient } from '../../transport/http-client.js';
import { readJsonFile } from '../context.js';
import { clean, emit } from '../output.js';

function writeOptions(command: Command): Command {
  return command.option('--dry-run', 'Preview the change without writing');
}

interface SettingsOptions { name?: string; file?: string; dryRun?: boolean }

async function settings(options: SettingsOptions): Promise<Partial<ApiKeySettings>> {
  const input = options.file ? parseApiKeySettings(await readJsonFile(options.file)) : {};
  return parseApiKeySettings(options.name === undefined ? input : { ...input, name: options.name });
}

export function registerAuthKeys(auth: Command, context: { store(): LocalStore; json(): boolean; signal: AbortSignal }): void {
  const keys = auth.command('keys').description('Manage personal Roblox API Keys using the saved session');

  async function manager(local: LocalStore, offline = false) {
    const robloxCookie = offline ? undefined : await new CredentialStore(local.home, robloxCookieCredential).get();
    return new ApiKeyManager(new HttpClient({ robloxCookie, signal: context.signal }));
  }

  function show(result: unknown) {
    emit(result, context.json(), JSON.stringify(result, null, 2).split('\n').map(clean).join('\n'));
  }

  async function write(
    options: { dryRun?: boolean },
    action: (api: ApiKeyManager, saveSecret: (id: string, secret: string) => Promise<void>) => Promise<ApiKeyWriteResult>,
    offline = false,
  ) {
    const local = context.store();
    const api = await manager(local, offline);
    const run = () => action(api, async (id, secret) => {
      await managedKeySecretStore(local.home, id).set(secret);
      if (await local.managedKeyId() === id) await new CredentialStore(local.home).set(secret);
    });
    const result = options.dryRun ? await run() : await local.locked(run);
    emit(result, context.json(), JSON.stringify(result, null, 2).split('\n').map(clean).join('\n'),
      result.state === 'unverified' ? [{ code: result.error?.code ?? 'UNVERIFIED',
        message: result.error?.message ?? 'Inspect the Key before retrying.', resource: result.keyId }] : []);
  }

  keys.command('list').description('List personal API Keys with IDs and status')
    .action(async () => {
      const all = await (await manager(context.store())).list();
      show({ keys: all.map(({ id, settings, hasBadStatus, createdAt, updatedAt }) => (
        { id, name: settings.name, enabled: settings.enabled, expiresAt: settings.expiresAt, hasBadStatus, createdAt, updatedAt })) });
    });
  keys.command('get <key>').description('Read settings and scopes by exact name or ID')
    .action(async (key: string) => show(await (await manager(context.store())).resolveKey(key)));
  keys.command('scopes').description('Read the Roblox scope and operation catalog')
    .option('--type <scope-type>', 'Show only this scope type')
    .action(async (options: { type?: string }) => {
      const catalog = await (await manager(context.store())).scopeCatalog();
      const operations = catalog.operations.filter(entry => options.type === undefined || entry.scopeType === options.type);
      show({ operations, targetTypes: catalog.targetTypes.filter(target => operations.some(operation => operation.targetType === target.name)) });
    });
  writeOptions(keys.command('create').description('Create a personal API Key and store its secret using DPAPI')
    .option('--name <name>').option('--file <path>', 'UTF-8 JSON settings'))
    .action(async (options: SettingsOptions) => {
      const input = await settings(options);
      if (!input.name) throw new AppError('ARGUMENT_ERROR', 'Supply a name in --name or --file.');
      await write(options, (api, saveSecret) => api.create({ ...input, name: input.name! }, { dryRun: options.dryRun, saveSecret }), Boolean(options.dryRun));
    });
  writeOptions(keys.command('update <key>').description('Update selected settings by exact Key name or ID')
    .option('--name <name>', 'New Key name').option('--file <path>', 'UTF-8 JSON settings to change'))
    .action(async (key: string, options: SettingsOptions) => {
      const input = await settings(options);
      await write(options, api => api.update(key, input, options));
    });
  writeOptions(keys.command('duplicate <key>').description('Create a new Key with the same settings and a new secret')
    .requiredOption('--name <name>', 'Name for the new Key'))
    .action((key: string, options: { name: string; dryRun?: boolean }) =>
      write(options, (api, saveSecret) => api.duplicate(key, options.name, { dryRun: options.dryRun, saveSecret })));
  writeOptions(keys.command('rotate <id>').description('Regenerate the specified Key secret; the old secret becomes invalid'))
    .action((id: string, options: { dryRun?: boolean }) => {
      managedKeyId(id);
      return write(options, (api, saveSecret) => api.rotate(id, { ...options, saveSecret }));
    });
  writeOptions(keys.command('delete <id>').description('Permanently delete the specified Key by ID'))
    .action((id: string, options: { dryRun?: boolean }) => {
      managedKeyId(id);
      return write(options, api => api.delete(id, options));
    });
  for (const action of ['grant', 'revoke'] as const) {
    writeOptions(keys.command(`${action} <key> <scope-type>`).description(`${action === 'grant' ? 'Add' : 'Remove'} explicit operations for one scope and target`)
      .requiredOption('--operation <operations...>', 'Exact Roblox operation names')
      .option('--target <parts...>', 'Ordered scope target parts (default: wildcard *)', ['*']))
      .action((key: string, scopeType: string, options: { operation: string[]; target: string[]; dryRun?: boolean }) =>
        write(options, api => api.changeGrant(key, { scopeType, operations: options.operation, targetParts: options.target }, action, options)));
  }
  keys.command('use <id>').description('Make a locally stored managed Key the active CLI Key')
    .action(async (id: string) => {
      managedKeyId(id);
      if (process.env.ROBLOX_API_KEY !== undefined) {
        throw new AppError('ARGUMENT_ERROR', 'Unset ROBLOX_API_KEY before changing the active CLI Key.');
      }
      const local = context.store();
      await local.locked(async () => {
        const secret = await managedKeySecretStore(local.home, id).get();
        await new RobloxApi(new HttpClient({ signal: context.signal }), secret).identity();
        await local.clearManagedKeyId();
        await new CredentialStore(local.home).set(secret);
      });
      show({ id, active: true });
    });
}
