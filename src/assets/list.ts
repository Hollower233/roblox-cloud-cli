import { AppError, id } from '../core/errors.js';
import type { HttpClient } from '../transport/http-client.js';

export const groupAssetTypes = {
  animation: '24', audio: '3', decal: '13', image: '1', mesh: '4', meshpart: '40',
  model: '10', plugin: '38', video: '62',
} as const;

export type GroupAssetType = keyof typeof groupAssetTypes;
export interface GroupAssetListOptions {
  groupId: string;
  type: GroupAssetType;
  archived?: boolean;
  signal?: AbortSignal;
}
export interface GroupAsset {
  assetId: string;
  name: string;
}

export async function listGroupAssets(http: HttpClient, options: GroupAssetListOptions): Promise<GroupAsset[]> {
  const groupId = id(options.groupId);
  if (!Object.hasOwn(groupAssetTypes, options.type)) throw new AppError('ARGUMENT_ERROR', 'Unsupported group asset type.');
  const url = new URL('https://itemconfiguration.roblox.com/v1/creations/get-assets');
  url.search = new URLSearchParams({
    groupId, assetType: groupAssetTypes[options.type], isArchived: String(options.archived ?? false), limit: '50',
  }).toString();
  const assets = new Map<string, GroupAsset>();
  const seenCursors = new Set<string>();
  for (;;) {
    const page = await http.request<{ data?: unknown; nextPageCursor?: unknown }>(url.toString(), {
      cookieAuth: true, signal: options.signal,
    });
    if (!Array.isArray(page?.data)) throw new AppError('INVALID_RESPONSE', 'Roblox returned an invalid group asset list.');
    for (const entry of page.data) {
      const value: unknown = entry?.assetId;
      const assetId = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
      if (typeof assetId !== 'string' || !/^[1-9]\d*$/.test(assetId) || typeof entry?.name !== 'string') {
        throw new AppError('INVALID_RESPONSE', 'Roblox returned an invalid group asset.');
      }
      if (!assets.has(assetId)) assets.set(assetId, { assetId, name: entry.name });
    }
    const cursor = page.nextPageCursor;
    if (cursor == null || cursor === '') return [...assets.values()];
    if (typeof cursor !== 'string' || cursor.length > 4096 || seenCursors.has(cursor)) {
      throw new AppError('INVALID_RESPONSE', 'Roblox returned an invalid or repeated group asset cursor.');
    }
    seenCursors.add(cursor);
    url.searchParams.set('cursor', cursor);
  }
}
