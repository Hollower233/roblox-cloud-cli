import { uncertain, type WriteReceipt } from '../cloud/common.js';
import { AppError, errorInfo, id } from '../core/errors.js';
import type { HttpClient } from '../transport/http-client.js';
import { parseAssetId } from './download.js';

const url = 'https://apis.roblox.com/asset-permissions-api/v1/assets/permissions';
const grantErrorCodes = new Set([
  'UnknownError', 'InvalidRequest', 'AssetNotFound', 'CannotManageAsset', 'PublicAssetCannotBeGrantedTo',
  'CannotManageSubject', 'SubjectNotFound', 'AssetTypeNotEnabled', 'PermissionLimitReached', 'DependenciesLimitReached',
]);

export interface AssetGrantOptions {
  universeId: string;
  assetIds: readonly string[];
  dryRun?: boolean;
  signal?: AbortSignal;
}

export type AssetGrantItem =
  | { assetId: string; status: 'granted' | 'unconfirmed' }
  | { assetId: string; status: 'failed'; code: string };

export interface AssetGrantReceipt extends WriteReceipt {
  state: 'planned' | 'verified' | 'unverified';
  results: AssetGrantItem[];
}

export async function grantAssetUse(http: HttpClient, options: AssetGrantOptions): Promise<AssetGrantReceipt> {
  const universeId = id(options.universeId);
  const assetIds = [...new Set(options.assetIds.map(parseAssetId))];
  if (!assetIds.length) throw new AppError('ARGUMENT_ERROR', 'Specify at least one asset ID.');
  const body = { subjectType: 'Universe', subjectId: universeId, action: 'Use', requests: assetIds.map(assetId => ({ assetId: Number(assetId) })) };
  const request = { method: 'PATCH' as const, url, body };
  if (options.dryRun) return { universeId, request, state: 'planned', results: [] };

  let response: { successAssetIds?: unknown; errors?: unknown } | null;
  try {
    response = await http.request(url, { method: request.method, auth: true, body, signal: options.signal });
  } catch (error) {
    if (error instanceof AppError && error.code === 'FORBIDDEN') {
      throw new AppError('FORBIDDEN', 'Asset grant denied. Check asset-permissions:write and access to the assets and target experience.', 403);
    }
    if (!uncertain(error) && !(error instanceof AppError && (error.httpStatus ?? 0) >= 500)) throw error;
    return {
      universeId, request, state: 'unverified', error: errorInfo(error),
      results: assetIds.map(assetId => ({ assetId, status: 'unconfirmed' })),
    };
  }

  const successes = new Set(Array.isArray(response?.successAssetIds) ? response.successAssetIds : []);
  const failures = new Map<number, string>();
  if (Array.isArray(response?.errors)) {
    for (const row of response.errors) {
      if (!Number.isSafeInteger(row?.assetId)) continue;
      failures.set(row.assetId, grantErrorCodes.has(row.code) ? row.code : 'UnknownError');
    }
  }
  const results = assetIds.map((assetId): AssetGrantItem => {
    const reportedSuccess = successes.has(Number(assetId));
    const code = failures.get(Number(assetId));
    if (code && !reportedSuccess) return { assetId, status: 'failed', code };
    return { assetId, status: reportedSuccess && !code ? 'granted' : 'unconfirmed' };
  });
  return { universeId, request, results, state: results.every(row => row.status === 'granted') ? 'verified' : 'unverified' };
}
