import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { readAssetUploadImage } from '../assets/upload.js';
import { backup, object, saveWriteReceipt, uncertain, type WriteOptions, type WriteReceipt } from '../cloud/common.js';
import { AppError, errorInfo, id } from '../core/errors.js';
import type { HttpClient } from '../transport/http-client.js';

const badgeApi = 'https://badges.roblox.com/v1';

export interface CreateBadgeFields {
  name: string;
  description?: string;
  image: string;
  enabled?: boolean;
}

export interface BadgeCreationReceipt extends WriteReceipt {
  badgeId?: string;
}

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
      (key === 'id' || key === 'iconImageId') && typeof value === 'number'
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
  const url = `https://apis.roblox.com/legacy-badges/v1/universes/${universeId}/badges`;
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
    const resultReadback = await http.request<{ text: string }>(`${badgeApi}/badges/${receipt.badgeId}`, { rawResponse: true });
    const badge = parseBadge(resultReadback.text);
    const awardingUniverse = object(badge.awardingUniverse, true);
    const iconImageId = responseId(badge.iconImageId);
    receipt.readback = {
      badgeId: responseId(badge.id), universeId: responseId(awardingUniverse.id),
      name: badge.name, description: badge.description, enabled: badge.enabled, iconImageId,
    };
    if (receipt.readback.badgeId !== receipt.badgeId || receipt.readback.universeId !== universeId
      || badge.name !== name || badge.description !== description || badge.enabled !== enabled
      || (created.iconImageId !== undefined && responseId(created.iconImageId) !== iconImageId)) {
      throw new AppError('INVALID_RESPONSE', 'The created badge did not match the requested configuration on readback.');
    }
    receipt.state = 'verified';
  } catch (error) {
    const httpStatus = error instanceof AppError ? error.httpStatus : undefined;
    const ambiguous = uncertain(error) || (httpStatus !== undefined && httpStatus >= 500);
    if (!receipt.badgeId && !ambiguous) throw error;
    receipt.state = 'unverified';
    receipt.error = errorInfo(error);
  }
  return saveWriteReceipt(receipt);
}
