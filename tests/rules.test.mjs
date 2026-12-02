/**
 * 一级规则的「只加不减」通道（rule-add），以及分段保存。
 *
 * 为什么值得单独测：
 *   - rule-add 是 agent 第一次能改**一级**规则。它只要有一点点"减"的能力，
 *     「一级只有主人能动」这句话就不成立了，所以每条约束都得钉住。
 *   - 保存拆成两段之后，最容易出的错是**悄悄覆盖另一半**——保存二级把规则冲掉，
 *     或者保存一级把二级开关冲回默认。这种错不会报错，只会让人下次打开发现设置没了。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const HOME_DIR = mkdtempSync(join(tmpdir(), 'steward-rules-'))
process.env.DSH_HOME = HOME_DIR

const KNOWN = ['memory_save', 'memory_search', 'qq_send', 'qq_wait', 'read', 'bash', 'tool_steward']

const BASE = {
  enforce: true,
  maxHideRatio: 0.8,
  selfService: { enabled: true, scope: 'all', groups: [] },
  groups: [
    { id: 'memory', label: '长期记忆', patterns: ['memory_save'] },
    { id: 'qq', label: 'QQ 桥', patterns: ['qq_*'] },
  ],
  rules: [{ workspace: 'D:/work/api', groups: ['memory'], hide: ['bash'] }],
}

function writeState(state) {
  writeFileSync(join(HOME_DIR, 'steward.json'), JSON.stringify(state), 'utf8')
}

writeState(BASE)

const { apply, SELF_TOOL, classifyUnmatched, lateMatch, planSave, decideApply } =
  await import('../lib/index.js')
const { loadState, normalize } = await import('../lib/store.js')

function harness() {
  const handlers = new Map()
  const registered = []
  const ctx = {
    effect(fn) { return fn() },
    get() { return undefined },
    on(event, fn) {
      if (!handlers.has(event)) handlers.set(event, [])
      handlers.get(event).push(fn)
      return () => {}
    },
    tools: {
      register(def) { registered.push(def); return () => {} },
      view() { return { restrictableNames: new Set(KNOWN) } },
    },
  }
  const agent = {
    session: { header: { cwd: 'D:/work/api' } },
    ctx: { tools: { view() { return { restrictableNames: new Set(KNOWN) } }, restrict() { return () => {} } } },
  }
  apply(ctx, {})
  for (const fn of handlers.get('agent/created') ?? []) fn({ agent })
  return { tool: registered.find((def) => def.name === SELF_TOOL), agent }
}

function saved() {
  return JSON.parse(readFileSync(join(HOME_DIR, 'steward.json'), 'utf8'))
}

function raw() {
  return readFileSync(join(HOME_DIR, 'steward.json'), 'utf8')
}

// —— rule-add：只能加 ——

test('rule-add：往已有规则里追加组和名字，老内容一个不动', async () => {
  writeState(BASE)
  const { tool, agent } = harness()
  const result = await tool.execute(
    { action: 'rule-add', workspace: 'D:/work/api', groups: ['QQ 桥'], hide: ['read'] },
    { agent },
  )
  assert.match(result.text, /往规则「D:\/work\/api」里加了/)
  const rule = saved().rules[0]
  assert.deepEqual(rule.groups.sort(), ['memory', 'qq'])
  assert.deepEqual(rule.hide.sort(), ['bash', 'read'])
  assert.equal(saved().rules.length, 1)
})

test('rule-add：没被别处接住的工作区，新建一条并排在最后', async () => {
  writeState(BASE)
  const { tool, agent } = harness()
  const result = await tool.execute(
    { action: 'rule-add', workspace: 'D:/life', hide: ['memory_*'] },
    { agent },
  )
  assert.match(result.text, /新建了规则「D:\/life」/)
  const rules = saved().rules
  assert.equal(rules.length, 2)
  assert.equal(rules[1].workspace, 'D:/life')
  assert.deepEqual(rules[1].hide, ['memory_*'])
  // 原有那条的顺序和工作区没被改
  assert.equal(rules[0].workspace, 'D:/work/api')
})

test('rule-add：工作区已被前面的规则接住就拒绝——加了也不会被用到', async () => {
  writeState({ ...BASE, rules: [{ workspace: 'D:/work/**', groups: [], hide: ['qq_*'] }] })
  const { tool, agent } = harness()
  const before = raw()
  const result = await tool.execute(
    { action: 'rule-add', workspace: 'D:/work/api', hide: ['read'] },
    { agent },
  )
  assert.match(result.text, /已经被规则/)
  assert.equal(raw(), before)
})

test('rule-add：不存在的组不给加，并把现有的组列出来', async () => {
  writeState(BASE)
  const { tool, agent } = harness()
  const result = await tool.execute(
    { action: 'rule-add', workspace: 'D:/work/api', groups: ['我自己建的'] },
    { agent },
  )
  assert.match(result.text, /没有这些组/)
  assert.match(result.text, /长期记忆/)
  assert.deepEqual(saved().rules[0].groups, ['memory'])
})

test('rule-add：什么都不说就拒绝，不改文件', async () => {
  writeState(BASE)
  const { tool, agent } = harness()
  const before = raw()
  const result = await tool.execute({ action: 'rule-add', workspace: 'D:/work/api' }, { agent })
  assert.match(result.text, /要加就得说加什么/)
  assert.equal(raw(), before)
})

test('rule-add：没有 workspace 就拒绝', async () => {
  writeState(BASE)
  const { tool, agent } = harness()
  const result = await tool.execute({ action: 'rule-add', hide: ['read'] }, { agent })
  assert.match(result.text, /哪个工作区/)
})

test('rule-add：本来就有，说一句，不重写文件', async () => {
  writeState(BASE)
  const { tool, agent } = harness()
  const before = raw()
  const result = await tool.execute(
    { action: 'rule-add', workspace: 'D:/work/api', groups: ['长期记忆'], hide: ['bash'] },
    { agent },
  )
  assert.match(result.text, /本来就是这样/)
  assert.equal(raw(), before)
})

test('rule-add：路径写法不同（反斜杠、结尾斜杠、大小写）算同一条规则', async () => {
  writeState(BASE)
  const { tool, agent } = harness()
  const result = await tool.execute(
    { action: 'rule-add', workspace: 'd:\\work\\api\\', hide: ['read'] },
    { agent },
  )
  assert.match(result.text, /往规则/)
  assert.equal(saved().rules.length, 1)
  assert.deepEqual(saved().rules[0].hide.sort(), ['bash', 'read'])
})

test('rule-add：还没加载的通配符说成"出现后自动补上"，不叫拼错', async () => {
  writeState(BASE)
  const { tool, agent } = harness()
  const result = await tool.execute(
    { action: 'rule-add', workspace: 'D:/life', hide: ['reminder_*', 'qq_sed'] },
    { agent },
  )
  assert.match(result.text, /出现后会自动补上：reminder_\*/)
  assert.match(result.text, /现在没有这些名字.*qq_sed/)
})

// —— 分段保存：只改给到的那一段 ——

function stateFromFile() {
  return loadState(normalize({}, {})).state
}

test('planSave：只发 selfService 时，规则和组原样不动', () => {
  writeState(BASE)
  const state = stateFromFile()
  const plan = planSave({
    state,
    body: { selfService: { enabled: false, scope: 'groups', groups: ['memory'] } },
    defaults: normalize({}, {}),
    known: KNOWN,
  })
  assert.equal(plan.ok, true)
  assert.deepEqual(plan.saved, ['selfService'])
  assert.equal(plan.next.selfService.enabled, false)
  assert.deepEqual(plan.next.selfService.groups, ['memory'])
  assert.deepEqual(plan.next.rules, state.rules)
  assert.deepEqual(plan.next.groups, state.groups)
})

test('planSave：只发 rules 时，二级开关原样不动', () => {
  writeState({ ...BASE, selfService: { enabled: false, scope: 'groups', groups: ['qq'] } })
  const state = stateFromFile()
  const plan = planSave({
    state,
    body: { rules: [{ workspace: '**', groups: ['qq'], hide: [] }] },
    defaults: normalize({}, {}),
    known: KNOWN,
  })
  assert.equal(plan.ok, true)
  assert.deepEqual(plan.saved, ['rules'])
  assert.equal(plan.next.selfService.enabled, false)
  assert.equal(plan.next.selfService.scope, 'groups')
  assert.deepEqual(plan.next.selfService.groups, ['qq'])
  assert.equal(plan.next.rules.length, 1)
})

test('planSave：空请求体直接报错，不当成"存了一份空的"', () => {
  const plan = planSave({ state: stateFromFile(), body: {}, defaults: normalize({}, {}), known: KNOWN })
  assert.equal(plan.ok, false)
  assert.match(plan.error, /没有要保存的内容/)
})

test('planSave：二级范围里引用已删掉的组，落盘时清掉', () => {
  writeState({ ...BASE, selfService: { enabled: true, scope: 'groups', groups: ['qq', 'gone'] } })
  const state = stateFromFile()
  const plan = planSave({
    state,
    body: { groups: [{ id: 'qq', label: 'QQ 桥', patterns: ['qq_*'] }] },
    defaults: normalize({}, {}),
    known: KNOWN,
  })
  assert.equal(plan.ok, true)
  assert.deepEqual(plan.next.selfService.groups, ['qq'])
})

test('planSave：同一个功能落进两个组时拒绝', () => {
  const plan = planSave({
    state: stateFromFile(),
    body: {
      groups: [
        { id: 'a', label: 'A', patterns: ['memory_*'] },
        { id: 'b', label: 'B', patterns: ['memory_save'] },
      ],
    },
    defaults: normalize({}, {}),
    known: KNOWN,
  })
  assert.equal(plan.ok, false)
  assert.match(plan.error, /只能在一个组里/)
})

// —— 还没加载 vs 现在没有 ——

test('classifyUnmatched：通配符算"还没加载"，裸名字算"现在没有"', () => {
  const r = classifyUnmatched(KNOWN, ['reminder_*', 'sticker_*', 'qq_sed', 'qq_send'])
  assert.deepEqual(r.pending, ['reminder_*', 'sticker_*'])
  assert.deepEqual(r.missing, ['qq_sed'])
})

test('decideApply：回执里两种都带出来，unknown 仍然保留给老代码', () => {
  const r = decideApply({
    known: KNOWN, patterns: ['reminder_*', 'qq_sed'], maxHideRatio: 0.8, enforce: true,
  })
  assert.deepEqual(r.pending, ['reminder_*'])
  assert.deepEqual(r.missing, ['qq_sed'])
  assert.deepEqual(r.unknown, ['reminder_*', 'qq_sed'])
})

test('lateMatch：晚到的工具只补新的，已经藏过的不重复', () => {
  const first = lateMatch({
    known: ['read'], patterns: ['memory_*'], maxHideRatio: 0.8, already: [],
  })
  assert.deepEqual(first.add, [])

  const second = lateMatch({
    known: ['read', 'memory_save', 'memory_search', 'sticker_pick'],
    patterns: ['memory_*'],
    maxHideRatio: 0.8,
    already: [],
  })
  assert.deepEqual(second.add.sort(), ['memory_save', 'memory_search'])

  const third = lateMatch({
    known: ['read', 'memory_save', 'memory_search', 'sticker_pick'],
    patterns: ['memory_*'],
    maxHideRatio: 0.8,
    already: ['memory_save'],
  })
  assert.deepEqual(third.add, ['memory_search'])
})

test('lateMatch：补上之后超过上限比例的，照样被护栏拒绝', () => {
  const r = lateMatch({
    known: ['a', 'b', 'c'], patterns: ['*'], maxHideRatio: 0.5, already: [],
  })
  assert.deepEqual(r.add, [])
  assert.equal(r.refused, 'ratio')
})