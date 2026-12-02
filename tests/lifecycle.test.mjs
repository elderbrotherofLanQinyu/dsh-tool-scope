/**
 * 生命周期测试：真跑 apply()，喂一个假宿主。
 *
 * 前面几组测的是纯函数（匹配、决策、状态清洗），这一组测的是「接上宿主之后到底发生了什么」：
 * 会话建起来的时候有没有真去 restrict、被规则挡住的会不会漏、自己那个工具会不会被自己藏掉。
 * 这些错了不会抛异常，只会安静地不生效——所以必须钉住。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

// 必须在 import 插件之前：store.js 在模块求值时就定下了 STATE_FILE
const HOME_DIR = mkdtempSync(join(tmpdir(), 'steward-life-'))
process.env.DSH_HOME = HOME_DIR

const KNOWN = ['bash', 'read', 'grep', 'qq_send', 'memory_save', 'sticker_pick', 'tool_steward']

function writeState(state) {
  writeFileSync(join(HOME_DIR, 'steward.json'), JSON.stringify(state), 'utf8')
}

writeState({
  enforce: true,
  maxHideRatio: 0.6,
  selfService: { enabled: true, scope: 'all', groups: [] },
  groups: [],
  rules: [{ workspace: 'D:/work/api', groups: [], hide: ['qq_*', 'memory_*'] }],
})

const { apply, SELF_TOOL } = await import('../lib/index.js')

/** 一个够用的假 ctx：只有 apply 用到的那几样。 */
function makeCtx({ known = KNOWN, withView = true } = {}) {
  const handlers = new Map()
  const registered = []
  const restrictCalls = []
  const ctx = {
    effect(fn) {
      return fn()
    },
    get() {
      return undefined
    },
    on(event, fn) {
      if (!handlers.has(event)) handlers.set(event, [])
      handlers.get(event).push(fn)
      return () => {}
    },
    tools: {
      register(def) {
        registered.push(def)
        return () => {}
      },
      view() {
        return withView ? { restrictableNames: new Set(known) } : undefined
      },
    },
  }
  return {
    ctx,
    registered,
    restrictCalls,
    emit(agent) {
      for (const fn of handlers.get('agent/created') ?? []) fn({ agent })
    },
    selfTool() {
      return registered.find((def) => def.name === SELF_TOOL)
    },
  }
}

/** 一个会话：cwd + 它自己那副工具表。 */
function makeAgent(cwd, { known = KNOWN, withView = true, restrictCalls = [] } = {}) {
  return {
    session: { header: { cwd } },
    ctx: {
      tools: {
        view() {
          return withView ? { restrictableNames: new Set(known) } : undefined
        },
        restrict(options) {
          restrictCalls.push(options)
          return () => {}
        },
      },
    },
  }
}

test('命中的工作区：建会话时真去 restrict，且只藏规则里那些', () => {
  const h = makeCtx()
  apply(h.ctx, {})
  const agent = makeAgent('D:/work/api', { restrictCalls: h.restrictCalls })

  h.emit(agent)

  assert.equal(h.restrictCalls.length, 1)
  assert.deepEqual(h.restrictCalls[0].deny.sort(), ['memory_save', 'qq_send'])
})

test('没命中的工作区：一次 restrict 都不调', () => {
  const h = makeCtx()
  apply(h.ctx, {})
  const agent = makeAgent('D:/work/other', { restrictCalls: h.restrictCalls })

  h.emit(agent)

  assert.deepEqual(h.restrictCalls, [])
})

test('会话头里没有 cwd：跳过，不报错', () => {
  const h = makeCtx()
  apply(h.ctx, {})
  const agent = makeAgent('', { restrictCalls: h.restrictCalls })

  assert.doesNotThrow(() => h.emit(agent))
  assert.deepEqual(h.restrictCalls, [])
})

test('宿主没有 tools.view：不炸、不 restrict（这条以前只能靠日志看）', () => {
  const h = makeCtx()
  apply(h.ctx, {})
  const agent = makeAgent('D:/work/api', { withView: false, restrictCalls: h.restrictCalls })

  assert.doesNotThrow(() => h.emit(agent))
  assert.deepEqual(h.restrictCalls, [])
})

test('要藏的超过上限比例：整条拒绝，一个都不藏', () => {
  writeState({
    enforce: true,
    maxHideRatio: 0.6,
    selfService: { enabled: true, scope: 'all', groups: [] },
    groups: [],
    rules: [{ workspace: '*', groups: [], hide: ['*'] }],
  })
  const h = makeCtx()
  apply(h.ctx, {})
  const agent = makeAgent('D:/work/api', { restrictCalls: h.restrictCalls })

  h.emit(agent)

  assert.deepEqual(h.restrictCalls, [])
})

test('规则里写了 tool_steward：照样不藏——藏了自己就调不回来了', () => {
  writeState({
    enforce: true,
    maxHideRatio: 0.9,
    selfService: { enabled: true, scope: 'all', groups: [] },
    groups: [],
    rules: [{ workspace: '*', groups: [], hide: ['tool_steward', 'grep'] }],
  })
  const h = makeCtx()
  apply(h.ctx, {})
  const agent = makeAgent('D:/work/api', { restrictCalls: h.restrictCalls })

  h.emit(agent)

  assert.equal(h.restrictCalls.length, 1)
  assert.deepEqual(h.restrictCalls[0].deny, ['grep'])
})

test('enforce 关着：什么都不藏，但也不报错', () => {
  writeState({
    enforce: false,
    maxHideRatio: 0.6,
    selfService: { enabled: true, scope: 'all', groups: [] },
    groups: [],
    rules: [{ workspace: '*', groups: [], hide: ['qq_*'] }],
  })
  const h = makeCtx()
  apply(h.ctx, {})
  const agent = makeAgent('D:/work/api', { restrictCalls: h.restrictCalls })

  h.emit(agent)

  assert.deepEqual(h.restrictCalls, [])
})

// —— 二级：会话里自己收 / 自己放 ——

test('二级：hide 之后真去 restrict，show 之后把限制撤掉', async () => {
  writeState({
    enforce: true,
    maxHideRatio: 0.6,
    selfService: { enabled: true, scope: 'all', groups: [] },
    groups: [],
    rules: [],
  })
  const h = makeCtx()
  apply(h.ctx, {})
  const agent = makeAgent('D:/work/api', { restrictCalls: h.restrictCalls })
  h.emit(agent)

  const tool = h.selfTool()
  assert.ok(tool, '二级工具应该挂上了')

  const hidden = await tool.execute({ action: 'hide', tools: ['read'] }, { agent })
  assert.match(hidden.text, /收起了：read/)
  assert.deepEqual(h.restrictCalls.at(-1).deny, ['read'])

  const shown = await tool.execute({ action: 'show', tools: ['read'] }, { agent })
  assert.match(shown.text, /放回来了：read/)

  const again = await tool.execute({ action: 'show', tools: ['read'] }, { agent })
  assert.match(again.text, /本来就没收起来/)
})

test('二级：藏不了自己，也藏不了本来就看不见的', async () => {
  const h = makeCtx()
  apply(h.ctx, {})
  const agent = makeAgent('D:/work/api', { restrictCalls: h.restrictCalls })
  h.emit(agent)

  const result = await h.selfTool().execute(
    { action: 'hide', tools: ['tool_steward', 'nope_tool'] },
    { agent },
  )

  assert.match(result.text, /不能藏自己/)
  assert.match(result.text, /本来就看不到/)
  assert.deepEqual(h.restrictCalls, [])
})

test('二级：status 只读，不改工具表', async () => {
  const h = makeCtx()
  apply(h.ctx, {})
  const agent = makeAgent('D:/work/api', { restrictCalls: h.restrictCalls })
  h.emit(agent)

  const result = await h.selfTool().execute({ action: 'status' }, { agent })

  assert.match(result.text, /现在可见 7 个工具/)
  assert.deepEqual(h.restrictCalls, [])
})

test('二级：没登记过的会话拒绝执行（工具表建立之前就说话了）', async () => {
  const h = makeCtx()
  apply(h.ctx, {})
  const stranger = makeAgent('D:/work/api', { restrictCalls: h.restrictCalls })

  const result = await h.selfTool().execute({ action: 'status' }, { agent: stranger })

  assert.match(result.text, /没有登记到管家账上/)
})