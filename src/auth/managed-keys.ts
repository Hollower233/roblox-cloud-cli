import { isDeepStrictEqual } from 'node:util';
import { object, uncertain } from '../cloud/common.js';
import { AppError, errorInfo } from '../core/errors.js';
import type { HttpClient } from '../transport/http-client.js';
import { validateKey } from './credentials.js';

const endpoint = 'https://apis.roblox.com/cloud-authentication/v1';
const token = /^[\w.-]{1,150}$/;
const keyIdPattern = /^[A-Za-z0-9_-]{1,150}$/;

export interface ApiKeyGrant {
  scopeType: string;
  targetParts: string[];
  operations: string[];
  allowAllOperations?: boolean;
}

export interface ApiKeySettings {
  name: string;
  description?: string;
  enabled?: boolean;
  expiresAt?: string | null;
  allowedCidrs?: string[];
  scopes?: ApiKeyGrant[];
}

export interface ManagedApiKey {
  id: string;
  ownerId?: string;
  settings: ApiKeySettings;
  createdAt?: string;
  updatedAt?: string;
  lastGeneratedAt?: string;
  hasBadStatus: boolean;
}

export interface ApiKeyWriteResult {
  state: 'planned' | 'verified' | 'unverified';
  action: 'create' | 'duplicate' | 'update' | 'rotate' | 'delete';
  keyId?: string;
  before?: ManagedApiKey;
  settings?: ApiKeySettings;
  readback?: ManagedApiKey;
  secretSaved?: boolean;
  error?: ReturnType<typeof errorInfo>;
}

export interface ApiKeyWriteOptions { dryRun?: boolean }
export interface ApiKeySecretOptions extends ApiKeyWriteOptions {
  saveSecret?: (keyId: string, secret: string) => Promise<void>;
}

export function managedKeyId(value: string): string {
  if (typeof value !== 'string' || !keyIdPattern.test(value)) throw new AppError('ARGUMENT_ERROR', 'Invalid managed API Key ID.');
  return value;
}

function textList(value: unknown, validate: (s: string) => boolean, response = false): string[] {
  if (!Array.isArray(value) || !value.every(item => typeof item === 'string' && validate(item))) {
    throw new AppError(response ? 'INVALID_RESPONSE' : 'ARGUMENT_ERROR', 'Expected a list of valid strings in API Key configuration.');
  }
  return [...value];
}

function grants(value: unknown, response = false): ApiKeyGrant[] {
  const invalid = () => new AppError(response ? 'INVALID_RESPONSE' : 'ARGUMENT_ERROR', 'Invalid API Key scope configuration.');
  if (!Array.isArray(value)) throw invalid();
  const seen = new Set<string>();
  return value.map(raw => {
    const { scopeType, targetParts, operations, allowAllOperations } = object(raw, response);
    if (typeof scopeType !== 'string' || !token.test(scopeType)
      || (allowAllOperations !== undefined && typeof allowAllOperations !== 'boolean')) throw invalid();
    const parts = textList(targetParts ?? (response ? [] : undefined), value => Boolean(value.trim()), response);
    const ops = textList(operations ?? (allowAllOperations || response ? [] : undefined), value => token.test(value), response);
    if (!response && !allowAllOperations && ops.length === 0) throw invalid();
    const identity = JSON.stringify([scopeType, parts]);
    if (seen.has(identity)) throw invalid();
    seen.add(identity);
    return { scopeType, targetParts: parts, operations: [...new Set(ops)], allowAllOperations: allowAllOperations ?? false };
  });
}

export function parseApiKeySettings(value: unknown): Partial<ApiKeySettings> {
  const data = object(value);
  const allowed = ['name', 'description', 'enabled', 'expiresAt', 'allowedCidrs', 'scopes'];
  if (Object.keys(data).some(field => !allowed.includes(field))) throw new AppError('ARGUMENT_ERROR', 'Unexpected API Key settings field.');
  const result: Partial<ApiKeySettings> = {};
  if (data.name !== undefined) {
    if (typeof data.name !== 'string' || !data.name.trim()) throw new AppError('ARGUMENT_ERROR', 'An API Key name is required.');
    result.name = data.name.trim();
  }
  if (data.description !== undefined) {
    if (typeof data.description !== 'string') throw new AppError('ARGUMENT_ERROR', 'API Key description must be a string.');
    result.description = data.description;
  }
  if (data.enabled !== undefined) {
    if (typeof data.enabled !== 'boolean') throw new AppError('ARGUMENT_ERROR', 'API Key enabled state must be a boolean.');
    result.enabled = data.enabled;
  }
  if (data.expiresAt !== undefined) {
    if (data.expiresAt !== null && (typeof data.expiresAt !== 'string'
      || !/T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:\d{2})$/i.test(data.expiresAt) || !Number.isFinite(Date.parse(data.expiresAt)))) {
      throw new AppError('ARGUMENT_ERROR', 'Use an ISO timestamp with timezone or null for no expiration.');
    }
    result.expiresAt = data.expiresAt === null ? null : new Date(data.expiresAt).toISOString();
  }
  if (data.allowedCidrs !== undefined) result.allowedCidrs = textList(data.allowedCidrs, value => Boolean(value.trim()));
  if (data.scopes !== undefined) result.scopes = grants(data.scopes);
  return result;
}

function readKey(value: unknown, expectedId?: string): ManagedApiKey {
  const raw = object(value, true);
  const cfg = object(raw.cloudAuthUserConfiguredProperties, true);
  if (typeof raw.id !== 'string' || !keyIdPattern.test(raw.id) || (expectedId !== undefined && raw.id !== expectedId)
    || typeof cfg.name !== 'string' || typeof cfg.isEnabled !== 'boolean'
    || !Array.isArray(cfg.scopes)) {
    throw new AppError('INVALID_RESPONSE', 'Roblox returned incomplete or mismatched API Key metadata.');
  }
  const string = (value: unknown) => typeof value === 'string' ? value : undefined;
  return { id: raw.id, ownerId: typeof raw.ownerId === 'string' || Number.isSafeInteger(raw.ownerId) ? String(raw.ownerId) : undefined, settings: {
    name: cfg.name, description: string(cfg.description) ?? '', enabled: cfg.isEnabled,
    expiresAt: string(cfg.expirationTime) ?? null, allowedCidrs: textList(cfg.allowedCidrs ?? [], value => Boolean(value.trim()), true),
    scopes: grants(cfg.scopes, true),
  }, createdAt: string(raw.createdTime), updatedAt: string(raw.updatedTime),
  lastGeneratedAt: string(raw.lastGeneratedTime), hasBadStatus: Array.isArray(raw.cloudAuthBadStatus) && raw.cloudAuthBadStatus.length > 0 };
}

function config(settings: ApiKeySettings) {
  return { name: settings.name, description: settings.description, isEnabled: settings.enabled,
    expirationTime: settings.expiresAt ?? undefined, allowedCidrs: settings.allowedCidrs, scopes: settings.scopes };
}

function comparable(settings: ApiKeySettings) {
  return { ...settings,
    expiresAt: settings.expiresAt ? Date.parse(settings.expiresAt) : null,
    allowedCidrs: [...(settings.allowedCidrs ?? [])].sort(),
    scopes: (settings.scopes ?? []).map(({ scopeType, targetParts, operations, allowAllOperations }) =>
      JSON.stringify([scopeType, targetParts, [...operations].sort(), Boolean(allowAllOperations)])).sort(),
  };
}

function reportFailure(result: ApiKeyWriteResult, error: unknown): ApiKeyWriteResult {
  return { ...result, state: 'unverified', error: errorInfo(error) };
}

function ambiguousWrite(error: unknown): boolean {
  return uncertain(error) || (error instanceof AppError && (error.httpStatus ?? 0) >= 500);
}

/** Personal Dashboard API Key management over the Roblox session cookie. */
export class ApiKeyManager {
  constructor(private http: HttpClient) {}

  async list(): Promise<ManagedApiKey[]> {
    const seen = new Set<string>();
    const keys = new Map<string, ManagedApiKey>();
    let cursor: string | undefined;
    do {
      const page = object(await this.http.request(`${endpoint}/apiKeys`, { cookieAuth: true, body: { cursor, limit: 25, reverse: false } }), true);
      if (!Array.isArray(page.cloudAuthInfo)) throw new AppError('INVALID_RESPONSE', 'Roblox did not return an API Key list.');
      for (const item of page.cloudAuthInfo) {
        const key = readKey(item);
        if (keys.has(key.id)) throw new AppError('INVALID_RESPONSE', 'Roblox returned a duplicate API Key ID across pages.');
        keys.set(key.id, key);
      }
      cursor = nextCursor(page.nextCursor, seen);
    } while (cursor);
    return [...keys.values()];
  }

  async get(id: string): Promise<ManagedApiKey> {
    const safeId = managedKeyId(id);
    const response = object(await this.http.request(`${endpoint}/apiKey/${safeId}`, { cookieAuth: true }), true);
    return readKey(response.cloudAuthInfo, safeId);
  }

  async resolveKey(input: string): Promise<ManagedApiKey> {
    const all = await this.list();
    const byId = all.find(key => key.id === input);
    if (byId) return this.get(byId.id);
    const matches = all.filter(key => key.settings.name === input);
    if (matches.length !== 1) throw new AppError('ARGUMENT_ERROR', matches.length ? 'API Key selector is ambiguous. Specify its ID.' : 'API Key was not found.');
    return this.get(matches[0]!.id);
  }

  async scopeCatalog() {
    const response = object(await this.http.request(`${endpoint}/scopes`, { cookieAuth: true }), true);
    if (!Array.isArray(response.scopes)) throw new AppError('INVALID_RESPONSE', 'Roblox did not return the scope catalog.');
    const operations = response.scopes.map(value => {
      const { scopeType, operation, targetType, description } = object(value, true);
      return { scopeType, operation, targetType, description };
    });
    const targetTypes = Array.isArray(response.targetTypes) ? response.targetTypes.map(value => {
      const { name, requiredParts, optionalParts } = object(value, true);
      return { name, requiredParts, optionalParts };
    }) : [];
    return { operations, targetTypes };
  }

  async create(settings: ApiKeySettings, options: ApiKeySecretOptions = {}): Promise<ApiKeyWriteResult> {
    const input = parseApiKeySettings(settings);
    if (!input.name) throw new AppError('ARGUMENT_ERROR', 'An API Key name is required.');
    const planned = { name: input.name, description: input.description ?? '', enabled: input.enabled ?? true,
      expiresAt: input.expiresAt ?? null, allowedCidrs: input.allowedCidrs ?? [], scopes: input.scopes ?? [] };
    return this.issue({ state: 'planned', action: 'create', settings: planned }, options);
  }

  async duplicate(source: string, name: string, options: ApiKeySecretOptions = {}): Promise<ApiKeyWriteResult> {
    const newName = parseApiKeySettings({ name }).name!;
    const before = await this.resolveKey(source);
    return this.issue({ state: 'planned', action: 'duplicate', before, settings: { ...before.settings, name: newName } }, options);
  }

  async rotate(id: string, options: ApiKeySecretOptions = {}): Promise<ApiKeyWriteResult> {
    const before = await this.get(id);
    return this.issue({ state: 'planned', action: 'rotate', keyId: before.id, before, settings: before.settings }, options);
  }

  async update(selector: string, changes: Partial<ApiKeySettings>, options: ApiKeyWriteOptions = {}): Promise<ApiKeyWriteResult> {
    const fields = parseApiKeySettings(changes);
    if (!Object.keys(fields).length) throw new AppError('ARGUMENT_ERROR', 'Specify at least one API Key settings change.');
    const before = await this.resolveKey(selector);
    return this.patch(before, { ...before.settings, ...fields }, options);
  }

  /** Add missing operations while preserving grants already covering the requested targets. */
  async ensureGrants(id: string, requested: ApiKeyGrant[], expectedName?: string): Promise<ApiKeyWriteResult> {
    const before = await this.get(id);
    if (expectedName !== undefined && before.settings.name !== expectedName) {
      throw new AppError('AUTH_INVALID', 'The managed Key name changed. Run rbx auth setup to reconnect it.');
    }
    if (before.settings.enabled === false || (before.settings.expiresAt && Date.parse(before.settings.expiresAt) <= Date.now())) {
      throw new AppError('AUTH_INVALID', 'The managed API Key is disabled or expired. Run rbx auth setup.');
    }
    const scopes = structuredClone(before.settings.scopes ?? []);
    for (const grant of grants(requested)) {
      const matching = scopes.filter(scope => scope.scopeType === grant.scopeType && coversTargets(scope.targetParts, grant.targetParts));
      const missing = grant.operations.filter(operation => !matching.some(scope => scope.allowAllOperations || scope.operations.includes(operation)));
      if (!missing.length) continue;
      const exact = matching.find(scope => isDeepStrictEqual(scope.targetParts, grant.targetParts));
      if (exact) exact.operations.push(...missing);
      else scopes.push({ ...grant, operations: missing });
    }
    return this.patch(before, { ...before.settings, scopes }, {});
  }

  async changeGrant(selector: string, grant: ApiKeyGrant, action: 'grant' | 'revoke', options: ApiKeyWriteOptions = {}): Promise<ApiKeyWriteResult> {
    const input = grants([grant])[0]!;
    if (input.allowAllOperations) throw new AppError('ARGUMENT_ERROR', 'Specify individual operations for grant or revoke.');
    const before = await this.resolveKey(selector);
    const scopes = before.settings.scopes ?? [];
    const current = scopes.find(scope => scope.scopeType === input.scopeType && isDeepStrictEqual(scope.targetParts, input.targetParts));
    if (current?.allowAllOperations && action === 'revoke') {
      throw new AppError('ARGUMENT_ERROR', 'To revoke part of an all-operations grant, replace it with an explicit scope list.');
    }
    if (current?.allowAllOperations) return this.patch(before, before.settings, options);
    const selected = (scope: ApiKeyGrant) => scope === current;
    const remaining = current?.operations.filter(operation => !input.operations.includes(operation)) ?? [];
    const next = action === 'grant'
      ? (current ? scopes.map(scope => selected(scope) ? { ...scope, operations: [...new Set([...scope.operations, ...input.operations])] } : scope) : [...scopes, input])
      : (remaining.length ? scopes.map(scope => selected(scope) ? { ...scope, operations: remaining } : scope) : scopes.filter(scope => !selected(scope)));
    return this.patch(before, { ...before.settings, scopes: next }, options);
  }

  async delete(id: string, options: ApiKeyWriteOptions = {}): Promise<ApiKeyWriteResult> {
    const before = await this.get(id);
    const result: ApiKeyWriteResult = { state: 'planned', action: 'delete', keyId: before.id, before };
    if (options.dryRun) return result;
    try { await this.http.request(`${endpoint}/apiKey/${before.id}`, { cookieAuth: true, method: 'DELETE' }); }
    catch (error) { if (!ambiguousWrite(error)) throw error; }
    try { await this.get(before.id); }
    catch (error) {
      if (error instanceof AppError && error.httpStatus === 404) return { ...result, state: 'verified' };
      return reportFailure(result, error);
    }
    return reportFailure(result, new AppError('INVALID_RESPONSE', 'API Key deletion was not confirmed on readback.'));
  }

  private async patch(before: ManagedApiKey, settings: ApiKeySettings, options: ApiKeyWriteOptions): Promise<ApiKeyWriteResult> {
    const result: ApiKeyWriteResult = { state: 'planned', action: 'update', keyId: before.id, before, settings };
    if (options.dryRun) return result;
    if (isDeepStrictEqual(comparable(before.settings), comparable(settings))) return { ...result, state: 'verified', readback: before };
    try {
      await this.http.request(`${endpoint}/apiKey`, {
        cookieAuth: true, method: 'PATCH', body: { cloudAuthId: before.id, cloudAuthUserConfiguredProperties: config(settings) },
      });
    } catch (error) { if (!ambiguousWrite(error)) throw error; }
    return this.verify(result);
  }

  private async issue(result: ApiKeyWriteResult, options: ApiKeySecretOptions): Promise<ApiKeyWriteResult> {
    if (options.dryRun) return result;
    if (!options.saveSecret) throw new AppError('ARGUMENT_ERROR', 'A secure API Key secret destination is required.');
    const rotation = result.action === 'rotate';
    const url = rotation ? `${endpoint}/apiKey/${result.keyId}/regenerate` : `${endpoint}/apiKey`;
    try {
      const response = object(await this.http.request(url, { cookieAuth: true, method: 'POST',
        body: rotation ? undefined : { cloudAuthUserConfiguredProperties: config(result.settings!) } }), true);
      const { id } = object(response.cloudAuthInfo, true);
      if (typeof id !== 'string' || !keyIdPattern.test(id) || (rotation && id !== result.keyId)) {
        throw new AppError('INVALID_RESPONSE', 'Roblox returned an unexpected API Key ID.');
      }
      result.keyId = id;
      if (typeof response.apikeySecret !== 'string') throw new AppError('INVALID_RESPONSE', 'Roblox did not return the generated API Key secret.');
      try {
        await options.saveSecret(id, validateKey(response.apikeySecret));
        result.secretSaved = true;
      } catch {
        return reportFailure({ ...result, secretSaved: false },
          new AppError('STORAGE_ERROR', 'The Key was issued, but its secret could not be stored. Review the Key before retrying.'));
      }
    } catch (error) {
      if (!ambiguousWrite(error)) throw error;
      return reportFailure(result, error);
    }
    return this.verify(result);
  }

  private async verify(result: ApiKeyWriteResult): Promise<ApiKeyWriteResult> {
    try {
      const readback = await this.get(result.keyId!);
      if (!isDeepStrictEqual(comparable(readback.settings), comparable(result.settings!))
        || (result.action === 'rotate' && (!readback.lastGeneratedAt || result.before?.lastGeneratedAt === readback.lastGeneratedAt))) {
        return reportFailure({ ...result, readback }, new AppError('INVALID_RESPONSE', 'API Key configuration did not match on readback.'));
      }
      return { ...result, state: 'verified', readback };
    } catch (error) { return reportFailure(result, error); }
  }
}

function coversTargets(saved: string[], requested: string[]): boolean {
  if (saved.length === 1 && saved[0] === '*') return true;
  if (requested[0] === '*') return false;
  return saved.length <= requested.length && saved.length > 0
    && saved.every((part, index) => part === '*' || part === requested[index]);
}

function nextCursor(value: unknown, seen: Set<string>): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || value.length > 4096 || seen.has(value)) {
    throw new AppError('INVALID_RESPONSE', 'Roblox returned an invalid or repeated API Key cursor.');
  }
  seen.add(value);
  return value;
}
