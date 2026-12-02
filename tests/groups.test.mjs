/**
 * 分组：只允许往已有组里加，且一个功能只能在一个组里。
 *
 * 为什么要测：组是名单的零件。同一个功能落进两个组，两条规则就会互相拆台；
 * 而"能从组里删"等于能绕过一级名单。这两条都是错的，只能靠测试钉住。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const HOME_DIR = mkdtempSync(join(tmpdir(), 'steward-groups-'))
process.env.DSH_HOME = HOME_DIR

const KNOWN = ['memory_save', 'memory_search', 'qq_send', 'qq_wait', 'read', 'bash', 'tool_steward']

writeFileSync(
  join(HOME_DIR, 'steward.json'),
  JSON.stringify({
    enforce: true,
    maxHideRatio: 0.6,
    selfService: { enabled: true, scope: 'all', groups: [] },
    groups: [
      { id: 'memory', label: '长期记忆', patterns: ['memory_save'] },
      { id: 'qq', label: 'QQ 桥', patterns: ['qq_*'] },
    ],
    rules: [],
  }),
)

const { apply, SELF_TOOL, overlappingTools, groupsOwning, groupToolHits } = await import('../lib/index.js')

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

test('overlappingTools：同一个功能落在两个组里会被抓出来', () => {
  const groups = [
    { id: 'a', label: 'A', patterns: ['memory_*'] },
    { id: 'b', label: 'B', patterns: ['memory_save'] },
  ]
  const found = overlappingTools(KNOWN, groups)
  assert.equal(found.length, 1)
  assert.equal(found[0].tool, 'memory_save')
  assert.deepEqual(found[0].groups.sort(), ['A', 'B'])
})

test('overlappingTools：没有工具清单时，相同的模式出现两次才算冲突', () => {
  const groups = [
    { id: 'a', label: 'A', patterns: ['qq_*'] },
    { id: 'b', label: 'B', patterns: ['qq_*'] },
  ]
  assert.equal(overlappingTools([], groups).length, 1)
  const clean = [
    { id: 'a', label: 'A', patterns: ['qq_*'] },
    { id: 'b', label: 'B', patterns: ['memory_*'] },
  ]
  assert.deepEqual(overlappingTools([], clean), [])
})

test('groupsOwning：能排除自己那个组', () => {
  const groups = [
    { id: 'a', label: 'A', patterns: ['qq_*'] },
    { id: 'b', label: 'B', patterns: ['qq_send'] },
  ]
  assert.equal(groupsOwning(groups, 'qq_send', 'a').length, 1)
  assert.equal(groupsOwning(groups, 'qq_send', 'a')[0].label, 'B')
})

test('group-add：往已有组里加一个没人占的工具，真写进文件', async () => {
  const { tool, agent } = harness()
  const result = await tool.execute({ action: 'group-add', group: '长期记忆', tools: ['memory_search'] }, { agent })
  assert.match(result.text, /加进「长期记忆」/)
  const group = saved().groups.find((one) => one.id === 'memory')
  assert.ok(group.patterns.includes('memory_search'))
})

test('group-add：已经在别的组里的工具，拒绝并指出是哪个组', async () => {
  const { tool, agent } = harness()
  const result = await tool.execute({ action: 'group-add', group: '长期记忆', tools: ['qq_send'] }, { agent })
  assert.match(result.text, /QQ 桥/)
  const group = saved().groups.find((one) => one.id === 'memory')
  assert.ok(!group.patterns.includes('qq_send'))
})

test('group-add：本来就在这个组里，说一句，不重复加', async () => {
  const { tool, agent } = harness()
  const result = await tool.execute({ action: 'group-add', group: '长期记忆', tools: ['memory_save'] }, { agent })
  assert.match(result.text, /本来就在这个组里/)
  const group = saved().groups.find((one) => one.id === 'memory')
  assert.equal(group.patterns.filter((one) => one === 'memory_save').length, 1)
})

test('group-add：不存在的工具名不会被写进组', async () => {
  const { tool, agent } = harness()
  const result = await tool.execute({ action: 'group-add', group: '长期记忆', tools: ['memory_svae'] }, { agent })
  assert.match(result.text, /不存在的工具/)
  const group = saved().groups.find((one) => one.id === 'memory')
  assert.ok(!group.patterns.includes('memory_svae'))
})

test('group-add：组不存在就拒绝，绝不新建组', async () => {
  const { tool, agent } = harness()
  const before = saved().groups.length
  const result = await tool.execute({ action: 'group-add', group: '我自己建的', tools: ['read'] }, { agent })
  assert.match(result.text, /没有这个组/)
  assert.equal(saved().groups.length, before)
})

test('二级工具没有删除或改名这两个动作', async () => {
  const { tool } = harness()
  const actions = tool.parameters.properties.action.enum
  assert.deepEqual(actions.sort(), ['group-add', 'hide', 'rule-add', 'show', 'status'])
  assert.equal(tool.parameters.properties.action.enum.includes('group-remove'), false)
  assert.equal(tool.parameters.properties.action.enum.includes('group-rename'), false)
  // 一级规则同理：只能加，没有删、没有改、没有排序
  assert.equal(tool.parameters.properties.action.enum.includes('rule-remove'), false)
  assert.equal(tool.parameters.properties.action.enum.includes('rule-set'), false)
})

test('groupToolHits：按这台机器真实有的工具数，0 就是死组', () => {
  const groups = [
    { id: 'qq', label: 'QQ 桥接', patterns: ['qq_*'] },
    { id: 'memory', label: '长期记忆', patterns: ['memory_*'] },
    { id: 'bili', label: 'B 站通道', patterns: ['bili_*'] },
  ]
  const hits = groupToolHits(KNOWN, groups)
  assert.equal(hits.qq, 2)
  assert.equal(hits.memory, 2)
  assert.equal(hits.bili, 0)
})

test('groupToolHits：没有工具清单时全是 0，但不会报错', () => {
  const hits = groupToolHits([], [{ id: 'x', label: 'X', patterns: ['qq_*'] }])
  assert.equal(hits.x, 0)
})
