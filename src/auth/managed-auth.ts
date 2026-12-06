import { AppError } from '../core/errors.js';
import { RobloxApi } from '../roblox/api.js';
import type { LocalStore } from '../storage/store.js';
import { HttpClient, type HttpOptions } from '../transport/http-client.js';
import { CredentialStore, managedKeySecretStore, robloxCookieCredential } from './credentials.js';
import { ApiKeyManager, type ApiKeyGrant, type ApiKeyWriteResult, type ManagedApiKey } from './managed-keys.js';
import { permissionFeatures } from './permissions.js';

export const managedCliKeyName = 'RBX_CLI';
export interface ManagedTarget { universeId?: string; datastore?: string }
export interface ManagedAccess extends ManagedTarget { feature?: string }

export function requiredAccess(command: string, target: ManagedTarget = {}): ManagedAccess[] {
  return permissionFeatures().filter(feature => feature.requirements.length && feature.commands.includes(command))
    .map(feature => ({ feature: feature.id, ...target }));
}

export function planManagedGrants(access: ManagedAccess[]): ApiKeyGrant[] {
  const plan = new Map<string, ApiKeyGrant>();
  for (const request of access) {
    if (!request.feature) continue;
    for (const requirement of permissionFeatures(request.feature)[0]!.requirements) {
      const scopeType = requirement.scope.slice(0, requirement.scope.lastIndexOf(':'));
      const targetParts = request.universeId && ['universe', 'universe-datastore'].includes(requirement.target)
        ? [request.universeId] : ['*'];
      if (request.universeId && request.datastore && requirement.target === 'universe-datastore') targetParts.push(request.datastore);
      const index = JSON.stringify([scopeType, targetParts]);
      const grant = plan.get(index) ?? { scopeType, targetParts, operations: [] };
      if (!grant.operations.includes(requirement.operation)) grant.operations.push(requirement.operation);
      plan.set(index, grant);
    }
  }
  return [...plan.values()];
}

function checked(result: ApiKeyWriteResult): string {
  if (result.state !== 'verified' || !result.keyId) {
    throw new AppError('MANAGED_KEY_UNVERIFIED', result.error?.message ?? 'Roblox did not verify the managed API Key change.');
  }
  return result.keyId;
}

export class ManagedCliAuth {
  constructor(private local: LocalStore, private httpOptions: HttpOptions = {}) {}

  private active() { return new CredentialStore(this.local.home); }

  private async manager(cookie?: string) {
    const robloxCookie = cookie ?? await new CredentialStore(this.local.home, robloxCookieCredential).get();
    return new ApiKeyManager(new HttpClient({ ...this.httpOptions, robloxCookie }));
  }

  /** Called explicitly during setup; routine commands never rotate a credential. */
  async setup(cookie?: string): Promise<{ action: 'created' | 'reused' | 'rotated' | 'environment'; keyId?: string }> {
    return this.local.locked(async () => {
      const saveCookie = () => cookie === undefined ? undefined : new CredentialStore(this.local.home, robloxCookieCredential).set(cookie);
      if (process.env.ROBLOX_API_KEY !== undefined) {
        await saveCookie();
        return { action: 'environment' };
      }
      const api = await this.manager(cookie);
      const matches = (await api.list()).filter(key => key.settings.name === managedCliKeyName);
      await saveCookie();
      if (matches.length > 1) throw new AppError('ARGUMENT_ERROR', 'More than one personal Key is named RBX_CLI. Keep one exact match and rerun rbx auth setup.');
      let issuedSecret: string | undefined;
      const saveSecret = async (id: string, secret: string) => {
        await managedKeySecretStore(this.local.home, id).set(secret);
        issuedSecret = secret;
      };
      const current = matches[0];
      if (!current) {
        const keyId = checked(await api.create({ name: managedCliKeyName,
          scopes: [{ scopeType: 'universe', operations: ['read'], targetParts: ['*'] }] }, { saveSecret }));
        await this.activate(keyId, issuedSecret!);
        return { action: 'created', keyId };
      }
      const reusable = await this.findLocalSecret(current);
      if (reusable) {
        await this.activate(current.id, reusable);
        return { action: 'reused', keyId: current.id };
      }
      const { enabled, expiresAt } = current.settings;
      const expired = !!expiresAt && Date.parse(expiresAt) <= Date.now();
      if (enabled === false || expired) {
        checked(await api.update(current.id, { ...(enabled === false ? { enabled: true } : {}), ...(expired ? { expiresAt: null } : {}) }));
      }
      const keyId = checked(await api.rotate(current.id, { saveSecret }));
      await this.activate(keyId, issuedSecret!);
      return { action: 'rotated', keyId };
    });
  }

  async key(access: ManagedAccess[] = [], readOnly = false): Promise<string> {
    const get = async () => {
      try { return await this.active().get(); }
      catch (error) {
        if (!(error instanceof AppError) || error.code !== 'AUTH_REQUIRED') throw error;
        throw new AppError('AUTH_REQUIRED', 'Run rbx auth cookie set for managed setup, rbx auth setup with a saved Cookie, or rbx auth set for a manual API Key.');
      }
    };
    if (readOnly || process.env.ROBLOX_API_KEY !== undefined || !access.length || !await this.local.managedKeyId()) return get();
    return this.local.locked(async () => {
      const secret = await get(), keyId = await this.local.managedKeyId();
      if (!keyId) return secret;
      const desired = planManagedGrants(access);
      if (desired.length) checked(await (await this.manager()).ensureGrants(keyId, desired, managedCliKeyName));
      return secret;
    });
  }

  private async activate(keyId: string, secret: string): Promise<void> {
    await this.local.clearManagedKeyId();
    await this.active().set(secret);
    await this.local.saveManagedKeyId(keyId);
  }

  private async findLocalSecret(key: ManagedApiKey): Promise<string | undefined> {
    for (const slot of [managedKeySecretStore(this.local.home, key.id), this.active()]) {
      try {
        const secret = await slot.get();
        const identity = await new RobloxApi(new HttpClient(this.httpOptions), secret).inspectKey();
        if (identity.enabled && !identity.expired && identity.keyName === managedCliKeyName && identity.userId === key.ownerId) return secret;
      } catch (error) {
        if (!(error instanceof AppError) || (!['AUTH_REQUIRED', 'AUTH_INVALID'].includes(error.code)
          && ![400, 401, 403, 404].includes(error.httpStatus ?? 0))) throw error;
      }
    }
  }
}
