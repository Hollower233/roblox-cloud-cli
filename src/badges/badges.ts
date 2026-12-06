import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { readAssetUploadImage } from '../assets/upload.js';
import { backup, object, saveWriteReceipt, uncertain, type WriteOptions, type WriteReceipt } from '../cloud/common.js';
import { AppError, errorInfo, id } from '../core/errors.js';
import type { HttpClient } from '../transport/http-client.js';

const badgeApi = 'https://badges.roblox.com/v1';
const badgeCloudApi = 'https://apis.roblox.com/legacy-badges/v1';

export interface CreateBadgeFields {
  name: string;
  description?: string;
  image: string;
  enabled?: boolean;
}

export interface BadgeCreationReceipt extends WriteReceipt {
  badgeId?: string;
}

export interface BadgeDetails {
  badgeId: string;
  universeId: string;
  name: string;
  description: string;
  enabled: boolean;
  iconImageId: string | null;
  displayName?: string;
  displayDescription?: string;
  displayIconImageId: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export type BadgeStatusFilter = 'all' | 'enabled' | 'disabled';

export async function getFreeBadgeQuota(http: HttpClient, universe: string): Promise<number> {
  const quota = await http.request<unknown>(`${badgeApi}/universes/${id(universe)}/free-badges-quota`);
  if (typeof quota !== 'number' || !Number.isSafeInteger(quota) || quota < 0) {
    throw new AppError('INVALID_RESPONSE', 'Roblox returned an invalid free badge quota.');
  }
  return quota;
}

function parseBadge(text: string) {
  try {
    return object(JSON.parse(text, (key, value, context?: { source?: string }) =>
      ['id', 'iconImageId', 'displayIconImageId'].includes(key) && typeof value === 'number'
        ? context?.source ?? value : value), true);
  } catch {
    throw new AppError('INVALID_RESPONSE', 'Roblox returned an invalid badge response.');
  }
}

function responseId(value: unknown): string {
  const digits = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof digits !== 'string' || !/^[1-9]\d{0,18}$/.test(digits)) {
    throw new AppError('INVALID_RESPONSE', 'Roblox returned an invalid badge, icon, or universe ID.');
  }
  return digits;
}

function iconId(value: unknown): string | null {
  return value === undefined || value === null || value === 0 || value === '0' ? null : responseId(value);
}

function badgeDetails(value: unknown, expected: { badgeId?: string; universeId?: string }): BadgeDetails {
  const badge = object(value, true);
  const badgeId = responseId(badge.id), universeId = responseId(object(badge.awardingUniverse, true).id);
  if ((expected.badgeId && badgeId !== expected.badgeId) || (expected.universeId && universeId !== expected.universeId)
    || typeof badge.name !== 'string' || typeof badge.description !== 'string' || typeof badge.enabled !== 'boolean') {
    throw new AppError('INVALID_RESPONSE', 'Roblox returned incomplete or mismatched badge information.');
  }
  return {
    badgeId, universeId, name: badge.name, description: badge.description, enabled: badge.enabled,
    iconImageId: iconId(badge.iconImageId), displayIconImageId: iconId(badge.displayIconImageId),
    displayName: typeof badge.displayName === 'string' ? badge.displayName : undefined,
    displayDescription: typeof badge.displayDescription === 'string' ? badge.displayDescription : undefined,
    createdAt: typeof badge.created === 'string' ? badge.created : undefined,
    updatedAt: typeof badge.updated === 'string' ? badge.updated : undefined,
  };
}

export function parseBadgeId(value: string): string {
  if (typeof value !== 'string' || !/^[1-9]\d{0,18}$/.test(value)) {
    throw new AppError('ARGUMENT_ERROR', 'Expected a positive decimal badge ID.');
  }
  return value;
}

/** Fetch one badge by ID, including disabled badges whose IDs are known. */
export async function getBadge(http: HttpClient, badgeId: string): Promise<BadgeDetails> {
  parseBadgeId(badgeId);
  const result = await http.request<{ text: string }>(`${badgeApi}/badges/${badgeId}`, { rawResponse: true });
  return badgeDetails(parseBadge(result.text), { badgeId });
}

/** List the experience badges visible to the Roblox session, including disabled badges for managers. */
export async function listBadges(http: HttpClient, universe: string, status: BadgeStatusFilter = 'all'): Promise<BadgeDetails[]> {
  const universeId = id(universe);
  if (!['all', 'enabled', 'disabled'].includes(status)) throw new AppError('ARGUMENT_ERROR', 'Use all, enabled, or disabled as the badge status.');
  const url = new URL(`${badgeApi}/universes/${universeId}/badges?limit=100&sortOrder=Asc`);
  const badges = new Map<string, BadgeDetails>(), cursors = new Set<string>();
  for (;;) {
    const page = object(await http.request(url.href, { cookieAuth: true }), true);
    if (!Array.isArray(page.data)) throw new AppError('INVALID_RESPONSE', 'Roblox did not return a badge list.');
    for (const row of page.data) {
      const badge = badgeDetails(row, { universeId });
      if (badges.has(badge.badgeId)) throw new AppError('INVALID_RESPONSE', 'Roblox returned a duplicate badge across pages.');
      badges.set(badge.badgeId, badge);
    }
    const cursor = page.nextPageCursor;
    if (cursor === null || cursor === undefined || cursor === '') break;
    if (typeof cursor !== 'string' || cursor.length > 4096 || cursors.has(cursor)) {
      throw new AppError('INVALID_RESPONSE', 'Roblox returned an invalid or repeated badge cursor.');
    }
    cursors.add(cursor);
    url.searchParams.set('cursor', cursor);
  }
  return [...badges.values()].filter(badge => status === 'all' || badge.enabled === (status === 'enabled'));
}

function readbackMayResolve(error: unknown): boolean {
  return uncertain(error) || (error instanceof AppError && (error.httpStatus ?? 0) >= 500);
}

/** Change only the enabled flag and verify the resulting state by badge ID. */
export async function setBadgeEnabled(http: HttpClient, badgeId: string, enabled: boolean,
  options: WriteOptions = {}): Promise<WriteReceipt> {
  if (typeof enabled !== 'boolean') throw new AppError('ARGUMENT_ERROR', 'Badge enabled state must be a boolean.');
  const before = await getBadge(http, badgeId);
  const url = `${badgeCloudApi}/badges/${before.badgeId}`;
  const receipt: WriteReceipt = {
    universeId: before.universeId, state: 'planned', request: { method: 'PATCH', url, body: { enabled } },
    readback: { ...before },
  };
  if (options.dryRun) return receipt;
  if (before.enabled === enabled) return { ...receipt, state: 'verified' };

  receipt.backupPath = await backup(options.backupDirectory, before.universeId, receipt.request, before);
  delete receipt.readback;
  try {
    const { status } = await http.request<{ status: number }>(url, { method: 'PATCH', auth: true, body: { enabled }, rawResponse: true });
    receipt.response = { badgeId: before.badgeId, status };
  } catch (error) {
    if (!readbackMayResolve(error)) throw error;
    receipt.error = errorInfo(error);
  }
  try {
    const badge = await getBadge(http, before.badgeId);
    receipt.readback = { ...badge };
    if (badge.universeId !== before.universeId || badge.enabled !== enabled) {
      throw new AppError('INVALID_RESPONSE', 'Roblox did not confirm the requested badge state on readback.');
    }
    receipt.state = 'verified';
    delete receipt.error;
  } catch (error) {
    receipt.state = 'unverified';
    receipt.error ??= errorInfo(error);
  }
  return saveWriteReceipt(receipt);
}

/** Create one badge using a free slot. The expected price is always zero. */
export async function createBadge(http: HttpClient, universe: string, fields: CreateBadgeFields,
  options: WriteOptions = {}): Promise<BadgeCreationReceipt> {
  const universeId = id(universe);
  const { description = '', enabled = true } = fields;
  const name = typeof fields.name === 'string' ? fields.name.trim() : '';
  if (!name || name.length > 50) throw new AppError('ARGUMENT_ERROR', 'Use a badge name of 1 to 50 UTF-16 units.');
  if (typeof description !== 'string' || description.length > 1000) {
    throw new AppError('ARGUMENT_ERROR', 'Use a badge description of at most 1000 UTF-16 units.');
  }
  if (typeof enabled !== 'boolean') throw new AppError('ARGUMENT_ERROR', 'Badge enabled state must be a boolean.');
  if (typeof fields.image !== 'string' || !fields.image.trim()) throw new AppError('ARGUMENT_ERROR', 'A badge icon file is required.');

  const path = resolve(fields.image);
  const { bytes, format, width, height } = await readAssetUploadImage(path);
  const url = `${badgeCloudApi}/universes/${universeId}/badges`;
  const fieldsToSend = { name, description, paymentSourceType: 1, expectedCost: 0, isActive: enabled };
  const receipt: BadgeCreationReceipt = {
    universeId, state: 'planned',
    request: { method: 'POST', url, body: {
      ...fieldsToSend,
      image: { path, format, width, height, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') },
    } },
  };
  if (options.dryRun) return receipt;

  const freeQuota = await getFreeBadgeQuota(http, universeId);
  if (freeQuota === 0) throw new AppError('BADGE_QUOTA_EXHAUSTED', 'This experience has no free badge slots left today (UTC).');
  const form = new FormData();
  for (const [key, value] of Object.entries(fieldsToSend)) form.set(key, String(value));
  form.set('files', new Blob([new Uint8Array(bytes)], { type: `image/${format}` }), `badge.${format}`);
  receipt.backupPath = await backup(options.backupDirectory, universeId, receipt.request, { freeQuota });

  try {
    const result = await http.request<{ text: string }>(url, { method: 'POST', auth: true, form, rawResponse: true });
    const created = parseBadge(result.text);
    receipt.badgeId = responseId(created.id);
    receipt.response = { badgeId: receipt.badgeId };
    const badge = await getBadge(http, receipt.badgeId);
    receipt.readback = {
      badgeId: badge.badgeId, universeId: badge.universeId,
      name: badge.name, description: badge.description, enabled: badge.enabled, iconImageId: badge.iconImageId,
    };
    if (badge.universeId !== universeId || badge.name !== name || badge.description !== description
      || badge.enabled !== enabled || !badge.iconImageId
      || (created.iconImageId !== undefined && responseId(created.iconImageId) !== badge.iconImageId)) {
      throw new AppError('INVALID_RESPONSE', 'The created badge did not match the requested configuration on readback.');
    }
    receipt.state = 'verified';
  } catch (error) {
    if (!receipt.badgeId && !readbackMayResolve(error)) throw error;
    receipt.state = 'unverified';
    receipt.error = errorInfo(error);
  }
  return saveWriteReceipt(receipt);
}
