import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanRules, normalize, patternsOfRule } from '../lib/store.js'

// 这些是纯函数：不碰文件系统、不碰宿主，所以能离线跑，也不需要 DSH。
// 它们决定「哪些工具会被藏」和「非法配置会变成什么」，是整个插件最该有测试的一层。

test('patternsOfRule：组里的 + 手写的，去重后合起来', () => {
  const groups = [{ id: 'qq', label: 'QQ', patterns: ['qq_send', 'qq_wait'] }]
  const rule = { workspace: '/tmp/a', groups: ['qq'], hide: ['qq_wait', 'memory_*'] }
  assert.deepEqual(patternsOfRule(rule, groups), ['qq_send', 'qq_wait', 'memory_*'])
})

test('patternsOfRule：引用不存在的组名时安静跳过', () => {
  const groups = [{ id: 'qq', label: 'QQ', patterns: ['qq_send'] }]
  const rule = { groups: ['nope'], hide: ['sticker_*'] }
  assert.deepEqual(patternsOfRule(rule, groups), ['sticker_*'])
})

test('patternsOfRule：空规则不炸', () => {
  assert.deepEqual(patternsOfRule({}, []), [])
  assert.deepEqual(patternsOfRule(null, null), [])
})

test('cleanRules：不是数组就返回 null（区分「没给」和「给了空数组」）', () => {
  assert.equal(cleanRules(undefined), null)
  assert.equal(cleanRules('x'), null)
  assert.deepEqual(cleanRules([]), [])
})

test('normalize：空输入得到一份能用的默认值', () => {
  const state = normalize({}, {})
  assert.equal(state.enforce, false)
  assert.equal(state.maxHideRatio, 0.6)
  assert.deepEqual(state.rules, [])
  assert.equal(state.selfService.enabled, true)
  assert.equal(state.selfService.scope, 'all')
})

test('normalize：越界的 maxHideRatio 被拉回默认值', () => {
  assert.equal(normalize({ maxHideRatio: 5 }, {}).maxHideRatio, 0.6)
  assert.equal(normalize({ maxHideRatio: 0 }, {}).maxHideRatio, 0.6)
  assert.equal(normalize({ maxHideRatio: 0.4 }, {}).maxHideRatio, 0.4)
})

test('normalize：老数据里能整组对上的 hide，迁移成组引用', () => {
  const state = normalize(
    {
      groups: [{ id: 'qq', label: 'QQ', patterns: ['qq_send', 'qq_wait'] }],
      rules: [{ workspace: '/tmp/a', hide: ['qq_send', 'qq_wait'] }],
    },
    {},
  )
  assert.deepEqual(state.rules[0].groups, ['qq'])
  assert.deepEqual(state.rules[0].hide, [])
  // 迁移之后，规则算出来的名字必须和迁移前一模一样——这是迁移唯一要保证的事
  assert.deepEqual(patternsOfRule(state.rules[0], state.groups).sort(), ['qq_send', 'qq_wait'])
})

test('normalize：半截规则补全，不留 undefined', () => {
  const state = normalize({ rules: [{ workspace: '/tmp/b' }] }, {})
  assert.deepEqual(state.rules[0].groups, [])
  assert.deepEqual(state.rules[0].hide, [])
})