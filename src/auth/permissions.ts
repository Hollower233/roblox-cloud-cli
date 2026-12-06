import { AppError, id } from '../core/errors.js';
import type { Identity, KeyScope } from '../universes/models.js';

export type PermissionTarget = 'none' | 'universe' | 'universe-datastore' | 'creator';
export interface PermissionRequirement { scope: string; system: string; operation: string; target: PermissionTarget }
export interface PermissionFeature { id: string; description: string; commands: string[]; requirements: PermissionRequirement[]; notes: string[] }
export interface PermissionCheckOptions { feature?: string; universeId?: string; datastore?: string }
export type PermissionState = 'configured' | 'missing' | 'out-of-scope' | 'unknown';
export interface PermissionCheckRow extends PermissionRequirement { state: PermissionState; reason: string }
export interface FeaturePermissionCheck { id: string; description: string; state: PermissionState; requirements: PermissionCheckRow[] }

// Based on the authenticated calls in src/ and Roblox's feature reference.
// Keep operations separate: grants for different operations may target different resources.
const requirements: Record<string, [string, PermissionTarget]> = {
  'legacy-group': ['Groups (Legacy)', 'none'], 'legacy-universe': ['Universes (Legacy)', 'none'],
  'legacy-asset': ['Assets (Legacy)', 'none'], universe: ['Universes', 'universe'],
  'universe.place': ['Universes / Places', 'universe'],
  'universe.event': ['Game Events', 'universe'],
  'legacy-universe.badge': ['Badges', 'none'],
  'universe.user-restriction': ['User Restrictions', 'universe'],
  'universe.ordered-data-store.scope.entry': ['Ordered Data Stores', 'universe'],
  'universe-datastores.objects': ['Data Stores / Objects', 'universe-datastore'],
  'universe-datastores.versions': ['Data Stores / Versions', 'universe-datastore'],
  'asset-permissions': ['Asset Permissions', 'creator'],
  'developer-product': ['Developer Products', 'universe'], group: ['Groups', 'none'], asset: ['Assets', 'creator'],
};
function feature(featureId: string, description: string, commands: string[], scopes: string[], notes: string[] = []): PermissionFeature {
  return { id: featureId, description, commands, notes, requirements: scopes.map(scope => {
    const [name, operation] = scope.split(':');
    const [system, target] = requirements[name!]!;
    return { scope, system, operation: operation!, target };
  }) };
}
const read = 'universe-datastores.objects:read';
const copy = [read, 'universe-datastores.objects:create', 'universe-datastores.objects:update'];
const history = ['universe-datastores.versions:list', read];
const rw = ['universe:read', 'universe:write'];
const iconRead = ['universe:read', 'asset:read'];
const iconWrite = [...iconRead, 'asset:write'];
const features: PermissionFeature[] = [
  feature('universe-scan', '扫描游戏目录', ['universe scan'], ['legacy-group:manage', 'legacy-universe:manage', 'universe:read']),
  feature('universe-refresh', '验证并刷新游戏目录', ['universe refresh', 'universe add'], ['legacy-universe:manage', 'universe:read']),
  feature('datastore-get', '读取单条存档', ['datastore get'], [read]),
  feature('datastore-list', '列出存档键', ['datastore list'], ['universe-datastores.objects:list'], ['--with-values 另需 datastore-get 的权限。']),
  feature('datastore-copy', '复制存档（目标游戏）', ['datastore copy'], copy, ['此项检查目标游戏；源游戏请使用 --for datastore-get 单独检查 read。']),
  feature('profile-copy', '复制 ProfileService 玩家存档（目标游戏）', ['profile copy'], copy, ['此项检查目标游戏；源游戏请使用 --for datastore-get 单独检查 read。默认 DataStore 为 Default。']),
  feature('profile-clear', '清除玩家存档', ['profile clear'], [read, 'universe-datastores.objects:delete']),
  feature('profile-history', '读取玩家历史存档', ['profile history'], history, ['历史内容实际通过 Cloud v2 entries 读取，需要 objects:read。']),
  feature('ordered-read', '读取排行榜和分数', ['datastore ordered list', 'datastore ordered get'], ['universe.ordered-data-store.scope.entry:read']),
  feature('devproduct-list', '查询开发者产品', ['devproduct list'], ['developer-product:read']),
  feature('devproduct-sync', '同步开发者产品', ['devproduct sync'], ['developer-product:read', 'developer-product:write']),
  feature('devproduct-icon', '上传开发者产品图标', ['devproduct icon'], ['developer-product:read', 'developer-product:write']),
  feature('subscription-products', '查询和管理体验订阅商品', ['subscription list', 'subscription get', 'subscription create', 'subscription update', 'subscription activate'], [],
    ['通过 rbx auth cookie set 配置有目标体验管理权限的 Roblox 会话。Key 检查不验证会话或账号权限。']),
  feature('configs-read', '读取配置草稿、发布值和历史', ['configs read', 'configs draft read', 'configs history'], ['universe:read']),
  feature('configs-write', '修改、发布和恢复配置', ['configs draft set', 'configs publish', 'configs restore'], rw),
  feature('experiments-read', '查询实验和异步操作', ['experiments list', 'experiments get', 'experiments operation', 'experiments stats'], ['universe:read']),
  feature('experiments-write', '创建和修改实验', ['experiments create', 'experiments update', 'experiments start', 'experiments schedule', 'experiments complete'], rw),
  feature('places-list', '查询 Place 与人数上限', ['places list'], ['universe:read', 'universe.place:read']),
  feature('places-update', '修改 Place 人数上限', ['places update'], ['universe:read', 'universe.place:read', 'universe.place:write']),
  feature('places-create', '创建并配置子 Place', ['places create'], ['universe:read', 'universe.place:read', 'universe.place:write'],
    ['创建使用 Roblox 会话，API Key 用于查询和配置。Key 检查不验证会话权限。']),
  feature('places-remove', '从目标宇宙移除子 Place', ['places remove'], ['universe:read', 'universe.place:read'],
    ['移除使用 Roblox 会话，API Key 用于核对目标。Key 检查不验证会话权限。']),
  feature('places-versions', '读取 Place 版本历史', ['places versions list'], ['universe.place:read']),
  feature('places-version-notes', '设置并核对 Place 版本备注', ['places version-notes set'], ['universe.place:read', 'universe.place:write']),
  feature('studio-save-title', '为 Studio 新保存的版本设置标题', ['studio save'], ['universe.place:write'],
    ['Studio 保存由本机编辑会话发起。未指定 --title 时无需 Roblox API Key。']),
  feature('studio-publish', '核对 Studio 批量发布的目标与版本', ['studio publish'], ['universe:read', 'universe.place:read'],
    ['API Key 用于核对目标和读取版本。实际发布权限由 Studio 登录账号决定。']),
  feature('places-social-slots', '查询和修改 Place 的 Social Slots', ['places social-slots read', 'places social-slots write'], [],
    ['通过 rbx auth cookie set 配置有目标 Place 管理权限的 Roblox 会话。Key 检查不验证 Cookie 或账号的 Place 权限。']),
  feature('servers-status', '预估服务器重启影响', ['servers status'], ['universe:read']),
  feature('events-read', '查询游戏活动', ['events list', 'events get'], ['universe.event:read']),
  feature('badge-create', '创建免费体验徽章', ['badge create'], ['legacy-universe.badge:manage-and-spend-robux'],
    ['Roblox 不为此权限提供单体验范围，实际体验访问权由 Roblox 校验。创建请求固定预期费用为 0 Robux。badge quota 为公开只读查询。']),
  feature('badge-read', '查询体验徽章和徽章详情', ['badge list', 'badge get', 'badge quota'], [],
    ['badge list 使用 Roblox 会话。Roblox 仅对有管理权限的会话返回停用徽章。badge get 和 badge quota 可免凭证查询。']),
  feature('badge-status', '启用或停用已创建的徽章', ['badge enable', 'badge disable'], ['legacy-universe.badge:write'],
    ['Roblox 不为此权限提供单体验范围。命令只修改启用状态，实际访问权由 Roblox 校验。']),
  feature('events-write', '创建、修改与删除游戏活动', ['events create', 'events update', 'events delete'], ['universe.event:read', 'universe.event:write'], ['修改、删除前读取原值；创建与修改后回读。不包含旧版更新通知。']),
  feature('events-image', '上传活动图片', ['events upload-image'], ['asset:read', 'asset:write'], ['图片属于指定用户或群组；返回 mediaId 用于 --thumbnail，不代表审核通过或显示正常。']),
  feature('events-image-read', '查询活动图片上传操作', ['events image-operation'], ['asset:read']),
  feature('servers-restart', '重启服务器', ['servers restart'], ['universe:write'], ['可用 --place 限定单个 Place；省略时重启所有活跃 Place。--all 指所有版本，不扩大 Place 范围。']),
  feature('restriction-get', '查询玩家封禁', ['ban-status'], ['universe.user-restriction:read']),
  feature('restriction-write', '封禁或解封玩家', ['ban', 'unban'], ['universe.user-restriction:write']),
  feature('group-read', '查询群组角色和成员', ['group roles', 'group member'], ['group:read']),
  feature('group-write', '添加或移除群组角色', ['group role grant', 'group role revoke'], ['group:read', 'group:write']),
  feature('asset-download', '下载素材原图或音频', ['asset download'], ['legacy-asset:manage'], ['下载目标素材的实际访问权仍由 Roblox 校验。']),
  feature('asset-upload', '上传图片素材', ['asset upload'], ['asset:read', 'asset:write'], ['素材归属由指定的 User 或 Group 决定；实际创建权限由 Roblox 校验。']),
  feature('asset-list', '查询群组发布的素材', ['asset list'], [],
    ['通过 rbx auth cookie set 配置能查看该群组开发素材的 Roblox 会话。Key 检查不验证会话或群组权限。']),
  feature('asset-grant', '向体验授予素材使用权限', ['asset grant'], ['asset-permissions:write'],
    ['素材与目标体验的实际管理权限由 Roblox 校验。体验授权是永久的。']),
  feature('asset-operation', '查询素材上传操作', ['asset operation'], ['asset:read']),
  feature('icon-generate', '获取当前图标并合成倒计时', ['icon generate'], [...iconRead, 'legacy-asset:manage']),
  feature('icon-countdown', '自动生成并运行图标倒计时', ['icon countdown', 'icon now', 'icon restore', 'icon resume'], [...iconWrite, 'legacy-asset:manage'], ['旧文件夹模式不下载底图，无需 legacy-asset:manage。素材的 Owner 范围需要单独核实。']),
  feature('localization-read', '读取游戏标题和简介', ['localization read'], ['universe:read']),
  feature('localization-write', '修改游戏标题和简介', ['localization write'], ['universe:read', 'legacy-universe:manage', 'universe.place:write'], ['仅修改其他语言时无需 universe.place:write；源语言通过根 Place 修改。']),
  feature('local', '本机及公开查询功能', ['universe list', 'player', 'game', 'play', 'cache clear', 'studio open', 'studio patch', 'studio close', 'studio list', 'studio save', 'studio screenshot', 'icon status', 'localization table read', 'localization table write', 'localization table translate', 'events categories', 'events rules'], [], ['本地缓存、玩家和游戏清单、公开游戏搜索、Player 启动及 Studio 本机操作无需 Roblox API Key。Studio 保存附加标题时需要 Key。游戏内缺译通过 DeepSeek 补齐时使用独立 Key。']),
  feature('api-key-management', '管理个人 Roblox API Key', ['auth keys list', 'auth keys get', 'auth keys scopes', 'auth keys create', 'auth keys duplicate', 'auth keys update', 'auth keys grant', 'auth keys revoke', 'auth keys rotate', 'auth keys delete'], [],
    ['通过 rbx auth cookie set 配置 Key 持有人的 Roblox 会话。Key 检查不验证会话权限。']),
];

/** Returns independent copies so SDK consumers cannot mutate the built-in catalog. */
export function permissionFeatures(featureId?: string): PermissionFeature[] {
  const selected = featureId === undefined ? features : features.filter(item => item.id === featureId);
  if (!selected.length) throw new AppError('ARGUMENT_ERROR', `Unknown permission feature. Valid --for values: ${features.map(item => item.id).join(', ')}.`);
  return structuredClone(selected);
}
function targetState(scope: KeyScope, requirement: PermissionRequirement, options: PermissionCheckOptions): Pick<PermissionCheckRow, 'state' | 'reason'> {
  const state = (value: PermissionState, reason: string) => ({ state: value, reason });
  if (requirement.target === 'none') return state('configured', '权限已配置；账号实际访问权仍由 Roblox 校验。');
  if (requirement.target === 'creator') return state('unknown', '权限已配置；此检查未核实素材所属用户或群组范围。');
  if (!options.universeId) return state('unknown', '权限已配置；请用 --universe 指定目标游戏以检查资源范围。');
  if (requirement.target === 'universe') {
    // Roblox user-owned keys may omit experience restrictions entirely.
    if (scope.universeIds === undefined || scope.universeIds.includes('*') || scope.universeIds.includes(options.universeId)) return state('configured', '游戏范围覆盖目标；未验证账号实际访问权。');
    return state('out-of-scope', '权限存在，但游戏范围未覆盖目标。');
  }
  if (scope.universeDatastores === undefined) return state('unknown', '响应未提供 DataStore 范围，无法确认。');
  const targets = scope.universeDatastores.filter(item => item.universeId === '*' || item.universeId === options.universeId);
  if (!targets.length) return state('out-of-scope', 'DataStore 权限未覆盖目标游戏。');
  if (targets.some(item => item.datastoreName === '*')) return state('configured', '目标游戏的全部 DataStore 已包含。');
  if (!options.datastore) return state('unknown', '权限限定了 DataStore；请用 --datastore 指定名称。');
  return targets.some(item => item.datastoreName === options.datastore)
    ? state('configured', 'DataStore 范围覆盖目标；未验证账号实际访问权。')
    : state('out-of-scope', '权限存在，但未覆盖目标 DataStore。');
}
export function checkKeyPermissions(identity: Identity, options: PermissionCheckOptions = {}) {
  if (options.universeId !== undefined) id(options.universeId);
  if (options.datastore !== undefined && (!options.datastore.trim() || !options.universeId)) throw new AppError('ARGUMENT_ERROR', '--datastore requires a non-empty name and --universe.');
  const aggregate = (states: PermissionState[]): PermissionState => states.includes('missing') ? 'missing' : states.includes('out-of-scope') ? 'out-of-scope' : states.includes('unknown') ? 'unknown' : 'configured';
  const results: FeaturePermissionCheck[] = permissionFeatures(options.feature).map(item => {
    const rows = item.requirements.map(requirement => {
      const split = requirement.scope.lastIndexOf(':'), name = requirement.scope.slice(0, split);
      const grants = identity.scopes.filter(scope => scope.name === name && scope.operations.includes(requirement.operation));
      if (!grants.length) return { ...requirement, state: 'missing' as const, reason: '缺少此操作权限。' };
      const targets = grants.map(scope => targetState(scope, requirement, options));
      const best = targets.find(row => row.state === 'configured') ?? targets.find(row => row.state === 'unknown') ?? targets[0]!;
      return { ...requirement, ...best };
    });
    return { id: item.id, description: item.description, state: aggregate(rows.map(row => row.state)), requirements: rows };
  });
  return { userId: identity.userId, enabled: identity.enabled, expired: identity.expired,
    keyState: !identity.enabled ? 'disabled' : identity.expired ? 'expired' : 'active',
    configurationState: aggregate(results.map(row => row.state)), universeId: options.universeId ?? null, datastore: options.datastore ?? null,
    features: results, businessAccessVerified: false as const };
}
