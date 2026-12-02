/**
 * decideApply 的测试：一次应用到底藏了什么、哪些名字没找到、护栏有没有拒绝。
 *
 * 这组测的是「以前只能靠日志看」的那三件事——它们错了不会报错，只会少做事，
 * 所以必须钉住。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { decideApply, expandNames } from '../lib/index.js'

const KNOWN = ['bash', 'read', 'grep', 'qq_send', 'memory_save', 'sticker_pick']

test('decideApply：写对了名字，就藏那几个', () => {
  const r = decideApply({
    known: KNOWN,
    patterns: ['qq_send', 'memory_save'],
    maxHideRatio: 0.6,
    enforce: true,
  })
  assert.deepEqual(r.denied.sort(), ['memory_save', 'qq_send'])
  assert.deepEqual(r.unknown, [])
  assert.equal(r.refused, null)
})

test('decideApply：拼错的名字进了 unknown，不会被当成成功', () => {
  const r = decideApply({
    known: KNOWN,
    patterns: ['qq_sed', 'memory_save'],
    maxHideRatio: 0.6,
    enforce: true,
  })
  assert.deepEqual(r.denied, ['memory_save'])
  assert.deepEqual(r.unknown, ['qq_sed'])
  assert.equal(r.refused, null)
})

test('decideApply：通配符按真实名字展开', () => {
  const r = decideApply({
    known: KNOWN,
    patterns: ['qq_*', 'mem*'],
    maxHideRatio: 0.9,
    enforce: true,
  })
  assert.deepEqual(r.denied.sort(), ['memory_save', 'qq_send'])
  assert.deepEqual(r.unknown, [])
})

test('decideApply：超过上限比例就整条拒绝，而不是藏一半', () => {
  const r = decideApply({
    known: ['a', 'b', 'c'],
    patterns: ['*'],
    maxHideRatio: 0.6,
    enforce: true,
  })
  assert.deepEqual(r.denied, [])
  assert.equal(r.refused, 'ratio')
})

test('decideApply：刚好等于上限不算超', () => {
  const r = decideApply({
    known: ['a', 'b', 'c', 'd', 'e'],
    patterns: ['a', 'b', 'c'],
    maxHideRatio: 0.6,
    enforce: true,
  })
  assert.deepEqual(r.denied, ['a', 'b', 'c'])
  assert.equal(r.refused, null)
})

test('decideApply：enforce 关着时什么都不做，但未知名字照样报出来', () => {
  const r = decideApply({
    known: KNOWN,
    patterns: ['qq_sed'],
    maxHideRatio: 0.6,
    enforce: false,
  })
  assert.deepEqual(r.denied, [])
  assert.equal(r.refused, null)
})

test('decideApply：没有规则时是干净的空结果', () => {
  const r = decideApply({ known: KNOWN, patterns: [], maxHideRatio: 0.6, enforce: true })
  assert.deepEqual(r.denied, [])
  assert.deepEqual(r.unknown, [])
  assert.equal(r.refused, null)
})

test('decideApply：known 为空时不算越界（否则宿主没工具就永远拒绝）', () => {
  const r = decideApply({ known: [], patterns: ['*'], maxHideRatio: 0.6, enforce: true })
  assert.deepEqual(r.denied, [])
  assert.deepEqual(r.unknown, ['*'])
  assert.equal(r.refused, null)
})

test('expandNames：未知模式返回空，不抛错', () => {
  assert.deepEqual(expandNames(KNOWN, ['nope_*']), [])
  assert.deepEqual(expandNames(KNOWN, ['qq_*']), ['qq_send'])
})