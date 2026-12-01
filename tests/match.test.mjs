import test from 'node:test'
import assert from 'node:assert/strict'
import { expandNames, matchPath, pickRule } from '../lib/index.js'

// 这一层决定「这个会话归哪条规则、这条规则会藏谁」——插件最容易出错、也最该有测试的地方。
// 纯函数，不碰会话，所以能离线跑。

test('matchPath：省略 workspace 就是「任意」', () => {
  assert.equal(matchPath(undefined, '/any/where'), true)
  assert.equal(matchPath('', '/any/where'), true)
  assert.equal(matchPath('*', '/any/where'), true)
  assert.equal(matchPath('**', '/any/where'), true)
})

test('matchPath：单星不跨目录，双星才跨', () => {
  assert.equal(matchPath('/work/a', '/work/a'), true)
  assert.equal(matchPath('/work/*', '/work/a'), true)
  assert.equal(matchPath('/work/*', '/work/a/b'), false)
  assert.equal(matchPath('/work/**', '/work/a/b'), true)
  assert.equal(matchPath('/work/**/deep', '/work/a/b/deep'), true)
})

test('matchPath：大小写、反斜杠、尾部斜杠都不影响判定', () => {
  assert.equal(matchPath('C:\\Work\\Bot\\', 'c:/work/bot'), true)
  assert.equal(matchPath('/WORK/BOT', '/work/bot'), true)
})

test('matchPath：正则元字符按字面处理，不当通配符', () => {
  assert.equal(matchPath('/a.b/c', '/a.b/c'), true)
  assert.equal(matchPath('/a.b/c', '/axb/c'), false)
  assert.equal(matchPath('/a+b', '/a+b'), true)
})

test('pickRule：第一条命中的生效，顺序说了算', () => {
  const rules = [
    { workspace: '/work/bot', hide: ['qq_*'] },
    { workspace: '/work/**', hide: ['memory_*'] },
    { workspace: '', hide: ['sticker_*'] },
  ]
  assert.equal(pickRule(rules, '/work/bot').hide[0], 'qq_*')
  assert.equal(pickRule(rules, '/work/other/deep').hide[0], 'memory_*')
  assert.equal(pickRule(rules, '/elsewhere').hide[0], 'sticker_*')
})

test('pickRule：一条都不命中时返回 undefined（= 什么都不藏）', () => {
  const rules = [{ workspace: '/work/**', hide: ['qq_*'] }]
  assert.equal(pickRule(rules, '/other'), undefined)
  assert.equal(pickRule([], '/other'), undefined)
})

test('expandNames：通配符只展开成真实存在的工具名', () => {
  const known = ['qq_send', 'qq_wait', 'memory_search', 'sticker_pick']
  assert.deepEqual(expandNames(known, ['qq_*']).sort(), ['qq_send', 'qq_wait'])
  assert.deepEqual(expandNames(known, ['nope_*']), [])
  // 同一个名字被两条通配符覆盖时只出现一次
  assert.deepEqual(expandNames(known, ['qq_*', 'qq_send']).sort(), ['qq_send', 'qq_wait'])
})

test('expandNames：空串和非法项被跳过，不炸', () => {
  assert.deepEqual(expandNames(['a'], ['', null, 42, 'a']), ['a'])
  assert.deepEqual(expandNames(['a'], null), [])
})