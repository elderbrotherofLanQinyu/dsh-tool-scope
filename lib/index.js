/**
 * dsh-tool-steward —— 插件和功能管家
 *
 * 两级：
 *   一级（设置页，只有人能动）：按工作区给每个会话定上限 —— 哪些工具绝对不给。
 *   二级（会话里，硅基生命自己能动）：在主人给的上限之内，把用不着的工具收起来、
 *        把要用到的放回来。这层由 `steward_toolset` 工具提供，只能做减法，越不过上限。
 *
 * 依据 DSH 0.2.2-rc.5 源码：
 *   - `agent/created` 载荷是 `{ agent, source, signal }`；
 *   - 可见名从 `agent.ctx.tools.view(agent.ctx).restrictableNames`（Set）取；
 *   - `agent.ctx.tools.restrict({ deny })` 单参数，未知名字抛错，返回 disposer；
 *   - 工具定义 `execute(args, exec)`，`exec.agent` 就是调用它的那个 agent。
 *
 * 两条铁律：只做减法；一次藏太多就拒绝。
 */

import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { registerApi } from './api.js'
import { probeCandidates, reportCapabilities } from './capabilities.js'
import { DEFAULT_GROUPS, DSH_HOME, STATE_FILE, cleanGroups, cleanRules, loadState, normalize, patternsOfRule, rememberSeen, saveState } from './store.js'

export const name = 'dsh-tool-steward'
export const inject = ['tools', 'webServer']

/** 版本从 package.json 读：手写常量迟早和它不一致，日志会撒小谎。 */
const VERSION = (() => {
  try {
    return createRequire(import.meta.url)('../package.json').version ?? 'unknown'
  } catch {
    return 'unknown'
  }
})()

const HOME = homedir()
const LOG_FILE = join(DSH_HOME, 'steward-probe.log')
const BOOT_AT = new Date().toISOString()
/** 这个工具本身永远不藏：藏了就没法再调回来。 */
export const SELF_TOOL = 'tool_steward'

/** 每个 agent 的账：主人给的上限（policyDeny）+ 它自己收起来的（selfHide）。 */
const sessions = new WeakMap()

function log(...parts) {
  const line = parts
    .map((p) => {
      if (typeof p === 'string') return p
      try { return JSON.stringify(p) } catch { return String(p) }
    })
    .join(' ')
  try {
    mkdirSync(DSH_HOME, { recursive: true })
    appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`, 'utf8')
  } catch {
    /* 日志失败不影响插件 */
  }
}

/** 路径/名字匹配：`*` 只在一段内，`**` 跨段；省略即匹配。 */
export function matchPath(pattern, value) {
  if (!pattern) return true
  const norm = (s) => String(s || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  const p = norm(pattern)
  const v = norm(value)
  if (p === '*' || p === '**') return true
  if (p === v) return true
  const rx = new RegExp(
    '^' + p.replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*/g, '\u0000')
      .replace(/\*/g, '[^/]*')
      .replace(/\u0000/g, '.*') + '$',
  )
  return rx.test(v)
}

/** 第一条命中的规则；没有就 undefined。 */
export function pickRule(rules, cwd) {
  for (const rule of rules) {
    if (matchPath(rule.workspace, cwd)) return rule
  }
  return undefined
}

/** 把 glob 展开成真实工具名（只用于 deny）。 */
export function expandNames(known, patterns) {
  const out = new Set()
  if (!Array.isArray(patterns)) return []
  for (const pattern of patterns) {
    if (typeof pattern !== 'string' || pattern === '') continue
    for (const name of known) {
      if (matchPath(pattern, name)) out.add(name)
    }
  }
  return [...out]
}

/**
 * 一个功能只能属于一个组：返回被两个以上组同时命中的功能。
 *
 * 组是名单的零件：同一个功能落在两个组里，两条规则就会互相拆台。宁可当场报错，也不猜你想要哪个。
 */
export function overlappingTools(known, groups) {
  const names = Array.isArray(known) ? known : []
  const list = Array.isArray(groups) ? groups : []
  const out = []
  if (names.length === 0) {
    // 没有工具清单时退化：完全相同的模式出现在两个组里才算冲突
    const seen = new Map()
    for (const group of list) {
      for (const pattern of group.patterns) {
        const key = String(pattern).toLowerCase()
        if (!seen.has(key)) seen.set(key, [])
        seen.get(key).push(group.label)
      }
    }
    for (const [pattern, labels] of seen) if (labels.length > 1) out.push({ tool: pattern, groups: labels })
    return out
  }
  for (const name of names) {
    const hit = list.filter((group) => group.patterns.some((pattern) => matchPath(pattern, name)))
    if (hit.length > 1) out.push({ tool: name, groups: hit.map((group) => group.label) })
  }
  return out
}

/** 每个组在这台机器上能匹配到几个工具。
 *  换台机器、装了新插件、删了插件之后，指向不存在的组会变成 0——
 *  设置页拿它把这些“死组”标红，看一眼就知道哪些可以删。 */
export function groupToolHits(known, groups) {
  const names = Array.isArray(known) ? known : []
  const out = {}
  for (const group of Array.isArray(groups) ? groups : []) {
    const patterns = Array.isArray(group.patterns) ? group.patterns : []
    let hits = 0
    for (const name of names) {
      if (patterns.some((pattern) => matchPath(pattern, name))) hits += 1
    }
    out[group.id] = hits
  }
  return out
}

/** 这个功能已经在哪些组里（可以排除一个组）。 */
export function groupsOwning(groups, name, excludeId) {
  const list = Array.isArray(groups) ? groups : []
  return list.filter(
    (group) => (excludeId === undefined || group.id !== excludeId)
      && group.patterns.some((pattern) => matchPath(pattern, name)),
  )
}

/**
 * 一次应用的结果：命中哪些工具、哪些名字根本没找到、有没有被护栏拦。
 *
 * 抽成纯函数有两个原因：好测；以及「没找到」和「被拒绝」要能被设置页看见——
 * 以前这两种情况都只是"少做点事"，日志里一行，用户看不到。
 */
export function decideApply({ known, patterns, maxHideRatio, enforce }) {
  if (!enforce) return { denied: [], unknown: [], refused: null }
  const matched = []
  const unknown = []
  for (const pattern of patterns) {
    if (typeof pattern !== 'string' || pattern === '') continue
    const hit = expandNames(known, [pattern])
    if (hit.length === 0) unknown.push(pattern)
    else matched.push(...hit)
  }
  const denied = [...new Set(matched)]
  if (denied.length > 0 && known.length > 0 && denied.length / known.length > maxHideRatio) {
    return { denied: [], unknown, refused: 'ratio' }
  }
  return { denied, unknown, refused: null }
}

/** 上限 ∪ 自选，永远不含 SELF_TOOL。 */
function maskOf(record) {
  const deny = new Set(record.policyDeny)
  for (const name of record.selfHide) deny.add(name)
  deny.delete(SELF_TOOL)
  return [...deny]
}

/** 重新落一次限制：先撤旧的，再按新集合施加。 */
function applyMask(agent, record, verbose) {
  const scoped = agent?.ctx?.tools
  if (!scoped || typeof scoped.restrict !== 'function') return false
  if (typeof record.disposer === 'function') {
    try { record.disposer() } catch { /* 已经撤过就算了 */ }
    record.disposer = undefined
  }
  const deny = maskOf(record)
  if (deny.length === 0) {
    if (verbose) log('[tool-steward] mask cleared')
    return true
  }
  record.disposer = scoped.restrict({ deny })
  if (verbose) log('[tool-steward] mask', JSON.stringify(deny))
  return true
}

function registerSelfTool(ctx, getState, setState) {
  const tools = ctx.tools
  if (!tools || typeof tools.register !== 'function') {
    log('[tool-steward] tools.register 不可用，二级菜单没挂上')
    return
  }

  const dispose = tools.register({
    name: SELF_TOOL,
    description:
      '管理我自己这个会话里可见的工具。\n'
      + '主人给的规则是上限：被规则挡掉的工具，这里放不回来，只能收起更多。\n'
      + 'action=status 看现在有什么、哪些是收起来的；hide 收起（省上下文）；show 放回。\n'
      + '只影响我当前这个会话，不影响别人。\n'
      + 'group-add：只能往已有的组里加工具，不能新建组、不能改名、不能从组里删；'
      + '一个工具只能在一个组里。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['status', 'hide', 'show', 'group-add'] },
        group: { type: 'string' },
        tools: { type: 'array', items: { type: 'string' } },
      },
      required: ['action'],
    },
    output: {
      schema: { type: 'object', additionalProperties: true, properties: { text: { type: 'string' } }, required: ['text'] },
      render: (_args, value) => [{ type: 'text', text: String(value?.text ?? '') }],
    },
    execute: async (args, exec) => {
      const agent = exec?.agent
      const record = agent ? sessions.get(agent) : undefined
      if (!record) return { text: '这个会话没有登记到管家账上（工具表建立之前就说话了），这次调不动。' }

      const state = getState()
      const scoped = agent.ctx.tools
      const known = [...(scoped.view(agent.ctx)?.restrictableNames ?? [])]
      const visible = new Set(known)
      const requested = Array.isArray(args?.tools)
        ? args.tools.map((n) => String(n ?? '').trim()).filter((n) => n !== '')
        : []
      const action = String(args?.action ?? 'status')

      if (action === 'status') {
        return {
          text: '现在可见 ' + visible.size + ' 个工具。\n'
            + '主人规则挡住、我放不回来的：' + (record.policyDeny.length ? record.policyDeny.join(', ') : '（没有）') + '\n'
            + '我自己收起来的：' + (record.selfHide.size ? [...record.selfHide].join(', ') : '（没有）'),
        }
      }

      if (state.selfService?.enabled !== true) {
        return { text: '主人在设置里关掉了「二级」开关，这次不动。' }
      }
      // 二级范围：全放开，或只放开某几组。
      let allowedNames = null
      if (state.selfService.scope === 'groups') {
        const patterns = []
        const wanted = new Set(Array.isArray(state.selfService.groups) ? state.selfService.groups : [])
        for (const group of state.groups) if (wanted.has(group.id)) patterns.push(...group.patterns)
        allowedNames = new Set(expandNames(known, patterns))
      }

      if (requested.length === 0) return { text: '没说动哪个工具，什么都没改。' }

      if (action === 'group-add') {
        const wanted = String(args?.group ?? '').trim()
        if (wanted === '') return { text: '要说加到哪个组。' }
        const group = state.groups.find((one) => one.id === wanted || one.label === wanted)
        if (!group) {
          return {
            text: '没有这个组：' + wanted + '。组名得由主人在设置页里建，我只能往已有的组里加。',
          }
        }
        const added = []
        const already = []
        const busy = []
        const missing = []
        for (const name of requested) {
          if (!visible.has(name)) { missing.push(name); continue }
          if (groupsOwning([group], name).length > 0) { already.push(name); continue }
          const owners = groupsOwning(state.groups, name, group.id)
          if (owners.length > 0) {
            busy.push(name + '（已经在「' + owners.map((one) => one.label).join('、') + '」里）')
            continue
          }
          group.patterns.push(name)
          added.push(name)
        }
        if (added.length > 0) {
          try {
            setState(saveState(state))
          } catch (error) {
            return { text: '写不进规则文件：' + (error?.message ?? error) + '。这次一个都没加。' }
          }
        }
        log('[tool-steward] group-add', group.id, JSON.stringify(added))
        const lines = []
        lines.push(added.length ? '加进「' + group.label + '」：' + added.join(', ') : '没有加进去任何工具。')
        if (already.length) lines.push('本来就在这个组里：' + already.join(', '))
        if (busy.length) lines.push('没动：' + busy.join('；'))
        if (missing.length) lines.push('不存在的工具：' + missing.join(', '))
        return { text: lines.join('\n') }
      }

      if (action === 'hide') {
        const done = []
        const skipped = []
        for (const name of requested) {
          if (name === SELF_TOOL) { skipped.push(name + '（不能藏自己）'); continue }
          if (!visible.has(name)) { skipped.push(name + '（本来就看不到）'); continue }
          if (allowedNames !== null && !allowedNames.has(name)) { skipped.push(name + '（不在二级范围）'); continue }
          record.selfHide.add(name)
          done.push(name)
        }
        applyMask(agent, record, state.verbose)
        log('[tool-steward] self hide', JSON.stringify(done))
        return {
          text: (done.length ? '收起了：' + done.join(', ') : '没有收到任何工具。')
            + (skipped.length ? '\n没动：' + skipped.join(', ') : ''),
        }
      }

      const done = []
      const refused = []
      for (const name of requested) {
        if (record.policyDeny.includes(name)) { refused.push(name + '（主人规则挡住，放不回来）'); continue }
        if (allowedNames !== null && !allowedNames.has(name)) { refused.push(name + '（不在二级范围）'); continue }
        if (record.selfHide.delete(name)) done.push(name)
        else refused.push(name + '（本来就没收起来）')
      }
      applyMask(agent, record, state.verbose)
      log('[tool-steward] self show', JSON.stringify(done))
      return {
        text: (done.length ? '放回来了：' + done.join(', ') : '没有放回任何工具。')
          + (refused.length ? '\n没动：' + refused.join(', ') : ''),
      }
    },
  })

  ctx.effect(() => dispose, 'dsh-tool-steward: self service tool')
  log('[tool-steward] 二级菜单已挂上：', SELF_TOOL)
}


/** 外部能力（不是 DSH 插件，但想让人在管家页一眼看到）的状态探测。
 *  探什么完全由配置的 capabilities 决定，插件里不留任何本机路径/端口。 */
async function capabilityReport(capabilities) {
  try {
    return await reportCapabilities(capabilities)
  } catch {
    return []
  }
}

/** DSH 把工作区落在 <dsh home>/storages/workspace.json；注册表读不到时就翻这个。 */
function workspacesFromStorage() {
  const home = DSH_HOME
  try {
    const doc = JSON.parse(readFileSync(join(home, 'storages', 'workspace.json'), 'utf8'))
    const table = doc?.tables?.workspaces ?? {}
    const ids = Array.isArray(doc?.global?.workspaceIds) ? doc.global.workspaceIds : Object.keys(table)
    const list = []
    for (const id of ids) {
      const item = table[id]
      if (!item || typeof item.path !== 'string' || item.path === '') continue
      list.push({ id: String(id), title: String(item.title ?? ''), path: item.path })
    }
    return list
  } catch {
    return []
  }
}

/** DSH 里已经有的工作区（不是「见过的」）：先问注册表，问不到就翻存储文件。 */
function listWorkspaces(ctx) {
  try {
    let registry
    try {
      registry = typeof ctx?.get === 'function' ? ctx.get('workspaceRegistry') : undefined
    } catch {
      registry = undefined
    }
    if (registry && typeof registry.list === 'function') {
      const list = registry
        .list()
        .map((item) => ({
          id: String(item?.id ?? ''),
          title: String(item?.title ?? ''),
          path: String(item?.path ?? ''),
        }))
        .filter((item) => item.path !== '')
      if (list.length > 0) return dedupeWorkspaces(list)
    }
  } catch {
    /* 落到下面读文件 */
  }
  return dedupeWorkspaces(workspacesFromStorage())
}

function dedupeWorkspaces(list) {
  const seen = new Set()
  return list.filter((item) => {
    if (seen.has(item.path)) return false
    seen.add(item.path)
    return true
  })
}
/** 全局工具视图里的可限制工具名。不依赖「有没有新会话」——设置页一打开就该有。 */
function liveToolNames(ctx) {
  try {
    const view = ctx && ctx.tools && typeof ctx.tools.view === 'function' ? ctx.tools.view(undefined) : undefined
    const names = view && view.restrictableNames ? [...view.restrictableNames] : []
    return names.filter((name) => typeof name === 'string' && name !== '')
  } catch {
    return []
  }
}

export function apply(ctx, rawConfig) {
  const defaults = normalize(rawConfig, {})
  const loaded = loadState(defaults)
  let state = loaded.state
  let fromFile = loaded.fromFile
  let loadError = loaded.error
  let knownTools = []
  let toolsSeenAt = null
  // 宿主到底给不给 tools.view / restrict：第一次建会话就知道了，设置页要能据此报警
  let toolsApiSeen = null
  // 最近 20 次应用的回执，只放内存（这是运行态，不是配置）
  const recent = []
  const pushRecent = (receipt) => {
    recent.push(receipt)
    while (recent.length > 20) recent.shift()
  }

  // 启动就先取一遍：以前要等第一个新会话才有清单，热重载之后清单就空了，
  // 设置页的「从现成的工具里挑」会变成永远点不动的死按钮。
  ;(() => {
    const boot = liveToolNames(ctx)
    if (boot.length > 0) {
      knownTools = boot.slice().sort()
      toolsSeenAt = new Date().toISOString()
    }
  })()

  log('[tool-steward] loaded ' + VERSION + '; enforce=', state.enforce, 'rules=', state.rules.length, 'fromFile=', fromFile, 'selfService=', state.selfService.enabled, 'tools=', knownTools.length)

  registerApi(ctx, {
    capabilities: () => capabilityReport(state.capabilities),
    candidates: () => probeCandidates(state.capabilities).catch(() => []),
    workspaces: () => listWorkspaces(ctx),
    tools: () => liveToolNames(ctx).sort(),
    get() {
      const live = liveToolNames(ctx)
      if (live.length > 0) {
        const sorted = live.slice().sort()
        if (sorted.join('\n') !== knownTools.join('\n')) {
          knownTools = sorted
          toolsSeenAt = new Date().toISOString()
        }
      }
      return {
        state,
        groups: state.groups,
        tools: knownTools,
        toolsSeenAt,
        defaults,
        source: { file: STATE_FILE, fromFile, bootAt: BOOT_AT, version: VERSION },
        loadError,
        hasToolsApi: toolsApiSeen,
        groupHits: groupToolHits(live.length > 0 ? live : knownTools, state.groups),
        recent: recent.slice(),
      }
    },
    save(body) {
      if (body === null || typeof body !== 'object') return { ok: false, error: '请求体不是对象' }
      if (body.rules !== undefined && cleanRules(body.rules) === null) {
        return { ok: false, error: '规则表必须是数组' }
      }
      const next = normalize({ ...state, ...body }, defaults)
      if (body.rules !== undefined) {
        const cleaned = cleanRules(body.rules)
        if (cleaned === null) return { ok: false, error: '规则表必须是数组' }
        next.rules = cleaned
      }
      if (body.groups !== undefined) {
        if (!Array.isArray(body.groups)) return { ok: false, error: '分组必须是数组' }
        next.groups = cleanGroups(body.groups)
      }
      const groupIds = new Set(next.groups.map((group) => group.id))
      next.rules = next.rules.map((rule) => ({
        ...rule,
        groups: rule.groups.filter((id) => groupIds.has(id)),
      }))
      const live = liveToolNames(ctx)
      const conflicts = overlappingTools(live.length > 0 ? live : knownTools, next.groups)
      if (conflicts.length > 0) {
        const first = conflicts.slice(0, 3)
          .map((one) => one.tool + '（' + one.groups.join('、') + '）')
          .join('；')
        return { ok: false, error: '一个功能只能在一个组里，这些功能同时在两个组里：' + first }
      }
      try {
        state = saveState(next)
        fromFile = true
      } catch (error) {
        return { ok: false, error: `写入失败：${error?.message ?? error}` }
      }
      log('[tool-steward] saved; enforce=', state.enforce, 'rules=', state.rules.length)
      return { ok: true }
    },
  })

  registerSelfTool(ctx, () => state, (next) => { state = next })

  ctx.on('agent/created', (payload) => {
    const agent = payload?.agent ?? payload
    try {
      const header = agent?.session?.header ?? {}
      const cwd = String(header.cwd ?? '')
      if (cwd === '') {
        log('[tool-steward] no cwd on session header; skip')
        return
      }

      const scoped = agent?.ctx?.tools
      const known = scoped && typeof scoped.view === 'function'
        ? [...(scoped.view(agent.ctx)?.restrictableNames ?? [])]
        : []
      if (known.length > 0) {
        knownTools = known.slice().sort()
        toolsSeenAt = new Date().toISOString()
      }

      // 记下这个工作区，设置页就能做下拉，省得手打路径
      const seen = rememberSeen(state.seenWorkspaces, cwd)
      if (seen[0] && seen[0].path !== (state.seenWorkspaces[0] && state.seenWorkspaces[0].path)) {
        state.seenWorkspaces = seen
        try {
          saveState(state)
        } catch {
          /* 记不住不影响判定 */
        }
      }

      const hasToolsApi = !!(scoped && typeof scoped.view === 'function')
      toolsApiSeen = hasToolsApi

      const rule = pickRule(state.rules, cwd)
      const patterns = rule ? patternsOfRule(rule, state.groups) : []
      const decision = decideApply({ known, patterns, maxHideRatio: state.maxHideRatio, enforce: state.enforce })

      // 宿主不给 tools API 时不是"没规则"，是"根本用不了"——这两种要分开记
      const refused = hasToolsApi ? decision.refused : 'no-tools-api'
      const policyDeny = refused === null ? decision.denied : []

      const record = { cwd, policyDeny, selfHide: new Set(), disposer: undefined }

      sessions.set(agent, record)
      pushRecent({
        at: new Date().toISOString(),
        cwd,
        rule: rule ? rule.workspace : null,
        known: known.length,
        denied: policyDeny.slice(),
        unknown: decision.unknown,
        refused,
      })

      if (policyDeny.length > 0) {
        applyMask(agent, record, true)
        log('[tool-steward] policy applied', JSON.stringify(policyDeny), 'to', cwd)
      } else if (refused === 'ratio') {
        log('[tool-steward] REFUSED (ratio): would hide', decision.denied.length, 'of', known.length, 'tools in', cwd)
      } else if (refused === 'no-tools-api') {
        log('[tool-steward] host has no tools.view/restrict; nothing applied in', cwd)
      } else if (decision.unknown.length > 0) {
        log('[tool-steward] unknown tool names in rule:', JSON.stringify(decision.unknown), 'cwd=', cwd)
      } else if (state.verbose) {
        log('[tool-steward] no policy deny for', cwd)
      }
    } catch (error) {
      log('[tool-steward] error:', error?.message)
    }
  })
}