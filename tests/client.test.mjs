/**
 * 设置页的冒烟测试：不装 React、不开浏览器，把 lib/client.js 当普通模块跑一遍。
 *
 * 为什么值得有：
 *   - 那个文件是手写的 `__ModuleLoader__` bundle，没有任何构建期检查。少写一个变量、
 *     改了一半的字段名，`node --check` 完全看不出来——只有真渲染一次才会炸。
 *   - 0.16.0 把保存拆成了两段。这一段最容易出的错不是崩溃，而是"点保存二级的时候
 *     顺手把一级整份发过去"——页面看起来一切正常，规则却被悄悄重写了一遍。
 *     所以这里直接点按钮，看它到底 POST 了什么。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const SRC = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')

/** 够用的 React：只要 useState / useEffect / createElement。 */
function makeReact() {
  const values = []
  const ran = new Set()
  let index = 0
  let changed = false

  return {
    hooks: {
      reset() { index = 0; changed = false },
      changed() { return changed },
    },
    api: {
      createElement(type, props, ...children) {
        return { type, props: { ...(props ?? {}), children: children.length <= 1 ? children[0] : children } }
      },
      useState(initial) {
        const slot = index++
        if (!(slot in values)) values[slot] = initial
        const set = (next) => {
          const value = typeof next === 'function' ? next(values[slot]) : next
          if (JSON.stringify(value) !== JSON.stringify(values[slot])) {
            values[slot] = value
            changed = true
          }
        }
        return [values[slot], set]
      },
      useEffect(fn) {
        const slot = index++
        if (ran.has(slot)) return
        ran.add(slot)
        fn()
      },
    },
  }
}

const STATE_PAYLOAD = {
  state: {
    enforce: true,
    verbose: false,
    maxHideRatio: 0.6,
    groups: [{ id: 'qq', label: 'QQ 桥', patterns: ['qq_*'] }],
    rules: [{ workspace: 'D:/work/api', groups: ['qq'], hide: [] }],
    selfService: { enabled: true, scope: 'all', groups: [] },
    seenWorkspaces: [{ path: 'D:/work/api', at: '2026-12-02T00:00:00.000Z' }],
    capabilities: [],
  },
  groups: [{ id: 'qq', label: 'QQ 桥', patterns: ['qq_*'] }],
  tools: ['qq_send', 'read', 'tool_steward'],
  toolsSeenAt: '2026-12-02T00:00:00.000Z',
  defaults: {},
  source: { file: 'C:/Users/x/.dsh/steward.json', fromFile: true, bootAt: '2026-12-02T00:00:00.000Z', version: '0.16.0' },
  loadError: null,
  hasToolsApi: true,
  groupHits: { qq: 1 },
  recent: [
    { cwd: 'D:/work/api', known: 3, denied: ['qq_send'], pending: ['reminder_*'], missing: ['qq_sed'], refused: null },
    { cwd: 'D:/work/api', known: 4, denied: ['reminder_create'], late: true },
  ],
}

function makeFetch(posts) {
  return async (url, options) => {
    const path = String(url).replace('/api/steward', '')
    if ((options?.method ?? 'GET') === 'POST') {
      posts.push({ path, body: JSON.parse(options.body) })
      return { ok: true, status: 200, text: async () => JSON.stringify(STATE_PAYLOAD) }
    }
    const body = (() => {
      if (path === '/state') return STATE_PAYLOAD
      if (path === '/tools') return { ok: true, items: ['qq_send', 'read', 'tool_steward'] }
      if (path === '/workspaces') return { ok: true, items: [{ id: 'w1', title: '工作区', path: 'D:/work/api' }] }
      if (path === '/capabilities') return { ok: true, items: [], candidates: [] }
      return { ok: true }
    })()
    return { ok: true, status: 200, text: async () => JSON.stringify(body) }
  }
}

/** 全文件共用一个 fetch 桩：点完按钮之后还会继续发请求，桩不能随 mount 一起收走。 */
const POSTS = []
globalThis.fetch = makeFetch(POSTS)

/** 把按钮/取文字翻出来。 */
function walk(node, visit) {
  if (node === null || node === undefined || typeof node === 'boolean') return
  if (typeof node === 'string' || typeof node === 'number') return
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit)
    return
  }
  visit(node)
  const children = node.props?.children
  if (Array.isArray(children)) {
    for (const item of children) walk(item, visit)
  } else {
    walk(children, visit)
  }
}

function textOf(node) {
  let out = ''
  walk(node, (item) => {
    if (item.type === 'span' || item.type === 'div' || item.type === 'b') {
      const children = item.props?.children
      if (typeof children === 'string') out += children
    }
  })
  return out
}

async function flush() {
  for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setImmediate(resolve))
}

/** 装好一页，渲染到稳定，返回树。 */
async function mount() {
  POSTS.length = 0
  const react = makeReact()
  const documentStub = {
    getElementById: () => null,
    createElement: () => ({ id: '', textContent: '' }),
    head: { appendChild() {} },
  }
  const windowStub = {
    __ModuleLoader__: { load(spec) { windowStub.loaded = spec } },
    addEventListener() {},
    removeEventListener() {},
  }

  // eslint-disable-next-line no-new-func
  new Function('window', 'document', 'require', SRC)(windowStub, documentStub, (name) => {
    if (name === 'react') return react.api
    throw new Error('意外的 require：' + name)
  })

  let Component = null
  const ctx = {
    effect(fn) { return fn() },
    slots: {
      inject(_slot, fn) { fn() },
      register(_meta, factory) { Component = factory().type; return () => {} },
    },
  }
  const mod = windowStub.loaded.factory(() => react.api)
  mod.apply(ctx)
  assert.equal(typeof Component, 'function', '设置页组件应该注册上了')

  let tree = render(Component, react)
  for (let round = 0; round < 12; round += 1) {
    await flush()
    if (!react.hooks.changed()) break
    tree = render(Component, react)
  }
  await flush()
  return { tree, posts: POSTS }
}

function render(Component, react) {
  react.hooks.reset()
  return Component()
}

function buttons(tree) {
  const found = []
  walk(tree, (node) => {
    if (node.type === 'button' && node.props?.onClick) found.push(node)
  })
  return found
}

/** 把一段子树的文字全拼出来（不管挂在哪一层）。 */
function textDeep(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textDeep).join('')
  if (node && typeof node === 'object') return textDeep(node.props?.children)
  return ''
}

function descendants(node) {
  const out = []
  walk(node, (item) => out.push(item))
  return out
}

function cardWith(tree, headline) {
  return descendants(tree).find(
    (node) => node.type === 'div'
      && node.props?.className === 'stwd-card'
      && textDeep(node).includes(headline),
  )
}

function buttonByText(tree, label) {
  return buttons(tree).find((node) => node.props.children === label)
}

test('设置页能渲染出来，整页只有两个保存按钮', async () => {
  const { tree } = await mount()
  const labels = buttons(tree).map((node) => node.props.children)
  assert.ok(labels.includes('保存一级'), '一级要有自己的保存')
  assert.ok(labels.includes('保存二级'), '二级要有自己的保存')
  // 组和一级一起存，不再有自己的按钮；一级那个也只留一个
  assert.equal(labels.filter((one) => one === '保存一级').length, 1)
  assert.equal(labels.filter((one) => one === '保存二级').length, 1)
})

test('点「保存二级」只发 selfService，不碰规则和组', async () => {
  const { tree, posts } = await mount()
  const button = buttonByText(tree, '保存二级')
  assert.ok(button, '找不到保存二级按钮')
  button.props.onClick()
  await flush()

  assert.equal(posts.length, 1)
  assert.equal(posts[0].path, '/save')
  assert.deepEqual(Object.keys(posts[0].body), ['selfService'])
  assert.deepEqual(posts[0].body.selfService, { enabled: true, scope: 'all', groups: [] })
})

test('点「保存一级」发规则和组，但不发 selfService', async () => {
  const { tree, posts } = await mount()
  const button = buttonByText(tree, '保存一级')
  assert.ok(button, '找不到保存一级按钮')
  button.props.onClick()
  await flush()

  assert.equal(posts.length, 1)
  assert.deepEqual(Object.keys(posts[0].body).sort(), ['enforce', 'groups', 'rules', 'verbose'])
  assert.equal(posts[0].body.rules.length, 1)
  assert.equal(posts[0].body.rules[0].workspace, 'D:/work/api')
  assert.deepEqual(posts[0].body.groups, [{ id: 'qq', label: 'QQ 桥', patterns: ['qq_*'] }])
})

test('回执把「还没加载」和「现在没有」分开写', async () => {
  const { tree } = await mount()
  const all = textOf(tree)
  assert.match(all, /现在没有这些名字：qq_sed/)
  assert.match(all, /还没加载、出现就补上：reminder_\*/)
  assert.match(all, /晚到补上 1 个：reminder_create/)
})

test('二级的保存按钮在内容末尾，不是钉在卡片底部的工具条', async () => {
  const { tree } = await mount()
  const card = cardWith(tree, '二级 · 工作区里的 AI 自己能调的范围')
  assert.ok(card, '找不到二级那张卡')
  // 没有 .stwd-foot：这一条就是"按钮跟着内容走、内容变长它跟着往下"
  const foot = descendants(card).find(
    (node) => typeof node.props?.className === 'string' && node.props.className.includes('stwd-foot'),
  )
  assert.equal(foot, undefined, '二级卡里不该再有底部工具条')
  // 按钮确实在这张卡里
  const button = descendants(card).find((node) => node.type === 'button' && node.props.children === '保存二级')
  assert.ok(button, '二级卡里应该有保存按钮')

  // 对照：一级那张卡还是底部工具条，按钮在那里
  const primary = cardWith(tree, '一级 · 你定的上限')
  const primaryFoot = descendants(primary).find(
    (node) => typeof node.props?.className === 'string' && node.props.className.includes('stwd-foot'),
  )
  assert.ok(primaryFoot, '一级卡应该保留底部工具条')
})