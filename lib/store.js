/**
 * store.js —— 规则表与分组的持久化。
 *
 *   ~/.dsh/steward.json
 *   {
 *     enforce, verbose, maxHideRatio,
 *     groups: [{ id, label, patterns: [] }],       // 自己归的组：一组工具，一个名字
 *     rules:  [{ workspace, groups: [id…], hide: [] }]  // 规则 = 工作区 + 选中的组 + 手写的额外项
 *   }
 *
 * 为什么规则存组 id 而不是展开后的名字：改了组的定义，所有用它的规则跟着变。
 * 兼容旧数据：只有 hide、没有 groups 的规则照样能用。
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { cleanCapabilities } from './capabilities.js'

export const STATE_FILE = join(homedir(), '.dsh', 'steward.json')

const MAX_RULES = 50
const MAX_GROUPS = 30
const MAX_SEEN = 20

/** 首屏自带的几个组。名字可以改，内容可以删。 */
export const DEFAULT_GROUPS = [
  { id: 'qq', label: 'QQ 桥接', patterns: ['qq_*'] },
  { id: 'memory', label: '长期记忆', patterns: ['memory_*', 'reminder_*'] },
  { id: 'sticker', label: '表情包', patterns: ['sticker_*'] },
  { id: 'bili', label: 'B 站通道', patterns: ['bili_*'] },
  { id: 'remote', label: '远程会话', patterns: ['remote_*'] },
  { id: 'team', label: '多智能体', patterns: ['team_*', 'subagent', 'subagent_fork', 'send_message', 'list_agents', 'wait_agent'] },
]

function cleanPatterns(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  for (const item of raw) {
    const text = typeof item === 'string' ? item.trim() : ''
    if (text === '' || text.length > 128 || out.includes(text)) continue
    out.push(text)
    if (out.length >= 64) break
  }
  return out
}

function slugify(text, fallback) {
  const base = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return base === '' ? fallback : base.slice(0, 32)
}

export function cleanGroups(raw, fallback) {
  if (!Array.isArray(raw)) return fallback !== undefined ? fallback : DEFAULT_GROUPS
  const out = []
  const used = new Set()
  for (const item of raw.slice(0, MAX_GROUPS)) {
    if (item === null || typeof item !== 'object') continue
    const label = typeof item.label === 'string' ? item.label.trim().slice(0, 48) : ''
    const patterns = cleanPatterns(item.patterns)
    if (label === '') continue
    let id = typeof item.id === 'string' ? slugify(item.id, '') : ''
    if (id === '' || used.has(id)) id = slugify(label, 'group')
    let n = 2
    const base = id
    while (used.has(id)) {
      id = `${base}-${n}`
      n += 1
    }
    used.add(id)
    out.push({ id, label, patterns })
  }
  return out
}

function cleanRule(raw) {
  if (raw === null || typeof raw !== 'object') return null
  const workspace = typeof raw.workspace === 'string' ? raw.workspace.trim().slice(0, 512) : ''
  if (workspace === '') return null
  const groups = Array.isArray(raw.groups)
    ? raw.groups.filter((v) => typeof v === 'string' && v.trim() !== '').map((v) => v.trim()).slice(0, 30)
    : []
  return { workspace, groups, hide: cleanPatterns(raw.hide) }
}

export function cleanRules(raw) {
  if (!Array.isArray(raw)) return null
  const out = []
  for (const item of raw.slice(0, MAX_RULES)) {
    const rule = cleanRule(item)
    if (rule !== null) out.push(rule)
  }
  return out
}

/**
 * 老数据迁移：只有 hide、没有 groups 的规则，能整组对上就换成组引用。
 * 这样旧的 `qq_*, sticker_*, memory_*, reminder_*` 会变成"勾了三个组"，界面上不再是裸名字。
 */
function migrateRuleGroups(rule, groups) {
  if (Array.isArray(rule.groups) && rule.groups.length > 0) return rule
  let remaining = rule.hide.slice()
  const picked = []
  for (const group of groups) {
    if (!group.patterns || group.patterns.length === 0) continue
    if (group.patterns.every((pattern) => remaining.includes(pattern))) {
      picked.push(group.id)
      remaining = remaining.filter((pattern) => !group.patterns.includes(pattern))
    }
  }
  if (picked.length === 0) return rule
  return { workspace: rule.workspace, groups: picked, hide: remaining }
}

/** 二级：她能在自己会话里动哪些工具。 */
function normalizeSelfService(src, base) {
  const raw = src && typeof src.selfService === 'object' && src.selfService !== null ? src.selfService : {}
  const prev = base && typeof base.selfService === 'object' && base.selfService !== null ? base.selfService : {}
  const legacy = src && typeof src.allowSelfService === 'boolean' ? src.allowSelfService : undefined
  const enabled =
    typeof raw.enabled === 'boolean'
      ? raw.enabled
      : legacy !== undefined
        ? legacy
        : prev.enabled !== undefined
          ? prev.enabled === true
          : true
  const scope = raw.scope === 'groups' ? 'groups' : raw.scope === 'all' ? 'all' : prev.scope === 'groups' ? 'groups' : 'all'
  const groups = Array.isArray(raw.groups)
    ? raw.groups.filter((v) => typeof v === 'string' && v.trim() !== '').map((v) => v.trim())
    : Array.isArray(prev.groups)
      ? prev.groups
      : []
  return { enabled, scope, groups }
}

/** 把任意输入压成一份合法状态。非法字段用默认值，不抛错。 */
export function normalize(raw, fallback) {
  const base = fallback && typeof fallback === 'object' ? fallback : {}
  const src = raw && typeof raw === 'object' ? raw : {}
  const ratio = Number(src.maxHideRatio)
  const rules = cleanRules(src.rules)
  const groups = cleanGroups(src.groups, Array.isArray(base.groups) ? base.groups : DEFAULT_GROUPS)
  const baseRules = Array.isArray(base.rules) ? base.rules : []
  const chosen = rules !== null ? rules : baseRules
  return {
    enforce: typeof src.enforce === 'boolean' ? src.enforce : base.enforce === true,
    verbose: typeof src.verbose === 'boolean' ? src.verbose : base.verbose === true,
    // 二级：她能在自己会话里动哪些工具。enabled=开关，scope=all|groups，groups=允许自选的组。
    selfService: normalizeSelfService(src, base),
    maxHideRatio:
      Number.isFinite(ratio) && ratio > 0 && ratio <= 1
        ? ratio
        : typeof base.maxHideRatio === 'number'
          ? base.maxHideRatio
          : 0.6,
    groups,
    rules: chosen.map((rule) => migrateRuleGroups(rule, groups)),
    // 见过的工作区（设置页拿它做下拉）：不是规则，只是方便填。
    seenWorkspaces: cleanSeen(Array.isArray(src.seenWorkspaces) ? src.seenWorkspaces : base.seenWorkspaces),
    // 外部能力面板：探哪些东西完全由配置决定；空数组 = 面板不显示这一块。
    capabilities: Array.isArray(src.capabilities)
      ? cleanCapabilities(src.capabilities)
      : Array.isArray(base.capabilities)
        ? cleanCapabilities(base.capabilities)
        : [],
  }
}

/** 一条规则最终要藏哪些名字：组里的 + 手写的。 */
/** 见过的工作区：给设置页做下拉用，省得手打路径。只记路径和时间，不记别的。 */
export function cleanSeen(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const path = String(item.path ?? '').trim()
    if (path === '' || path.length > 512 || out.some((one) => one.path === path)) continue
    out.push({ path, at: typeof item.at === 'string' ? item.at : '' })
    if (out.length >= MAX_SEEN) break
  }
  return out
}

/** 把一个工作区提到最前面。返回新数组，不改原数组。 */
export function rememberSeen(existing, cwd, at = new Date().toISOString()) {
  const path = String(cwd ?? '').trim()
  const list = cleanSeen(existing).filter((item) => item.path !== path)
  if (path === '') return list
  list.unshift({ path, at })
  return list.slice(0, MAX_SEEN)
}

export function patternsOfRule(rule, groups) {
  const out = new Set()
  const byId = new Map()
  for (const group of Array.isArray(groups) ? groups : []) byId.set(group.id, group)
  for (const id of Array.isArray(rule?.groups) ? rule.groups : []) {
    const group = byId.get(id)
    if (!group) continue
    for (const pattern of group.patterns) out.add(pattern)
  }
  for (const pattern of Array.isArray(rule?.hide) ? rule.hide : []) out.add(pattern)
  return [...out]
}

export function loadState(fallback) {
  try {
    const text = readFileSync(STATE_FILE, 'utf8')
    const parsed = JSON.parse(text)
    return { state: normalize(parsed, fallback), fromFile: true, error: null }
  } catch (error) {
    if (error && error.code === 'ENOENT') return { state: normalize({}, fallback), fromFile: false, error: null }
    return { state: normalize({}, fallback), fromFile: false, error: String(error && error.message ? error.message : error) }
  }
}

export function saveState(state) {
  const clean = normalize(state, {})
  mkdirSync(join(homedir(), '.dsh'), { recursive: true })
  writeFileSync(STATE_FILE, `${JSON.stringify(clean, null, 2)}\n`, 'utf8')
  return clean
}