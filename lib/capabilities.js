/**
 * capabilities.js —— 外部能力面板的数据来源。
 *
 * 这里探测的东西**不是** DSH 插件，而是「这个 profile 外面那些还在跑、或者还在的东西」：
 * 一个本地服务、一个网页接口、一个装着东西的目录。之所以放进插件，是因为人在
 * 插件和功能管家那一页，顺手就能看见哪些能力是活的。
 *
 * 设计约束（开源之后才加的）：
 *   1. 插件本身**不含任何本机路径、端口、服务名**——全部由配置给；
 *   2. 配置为空时面板什么都不显示，不假装探测过；
 *   3. 探测有超时，失败一律记成"不通"，不抛错、不阻塞面板渲染。
 */

import { createConnection } from 'node:net'
import { existsSync } from 'node:fs'

export const MAX_CAPABILITIES = 12
const KINDS = new Set(['port', 'http', 'path'])

function text(value, max) {
  if (typeof value === 'number' && Number.isFinite(value)) value = String(value)
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function slug(text_, fallback) {
  const base = String(text_ || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return base === '' ? fallback : base.slice(0, 32)
}

/**
 * 一条能力的形状：
 *   { id, label, kind: 'port'|'http'|'path', target, okNote, failNote }
 * 非法项直接丢掉，不抛错。
 */
export function cleanCapabilities(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  const used = new Set()
  for (const item of raw.slice(0, MAX_CAPABILITIES)) {
    if (item === null || typeof item !== 'object') continue
    const kind = typeof item.kind === 'string' ? item.kind.trim() : ''
    if (!KINDS.has(kind)) continue
    const target = text(item.target, 512)
    if (target === '') continue
    const label = text(item.label, 48) || target
    let id = slug(item.id, '') || slug(label, 'cap')
    let n = 2
    const base = id
    while (used.has(id)) {
      id = `${base}-${n}`
      n += 1
    }
    used.add(id)
    out.push({
      id,
      label,
      kind,
      target,
      okNote: text(item.okNote, 64),
      failNote: text(item.failNote, 64),
    })
  }
  return out
}

function portOf(target) {
  const hostPort = target.includes(':') ? target.split(':').pop() : target
  const port = Number(hostPort)
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : null
}

function probePort(target) {
  return new Promise((resolve) => {
    const port = portOf(target)
    if (port === null) return resolve(false)
    const socket = createConnection({ host: '127.0.0.1', port })
    const done = (value) => {
      try { socket.destroy() } catch { /* ignore */ }
      resolve(value)
    }
    socket.setTimeout(900)
    socket.on('connect', () => done(true))
    socket.on('error', () => done(false))
    socket.on('timeout', () => done(false))
  })
}

async function probeHttp(target) {
  try {
    const response = await fetch(target, { signal: AbortSignal.timeout(1500) })
    return response.ok
  } catch {
    return false
  }
}

function probePath(target) {
  try {
    return existsSync(target)
  } catch {
    return false
  }
}

/** 并排探测，返回面板要的形状。任何一项失败都只是 ok=false。 */
export async function reportCapabilities(capabilities) {
  const list = cleanCapabilities(capabilities)
  if (list.length === 0) return []
  return Promise.all(
    list.map(async (cap) => {
      const ok =
        cap.kind === 'port' ? await probePort(cap.target)
          : cap.kind === 'http' ? await probeHttp(cap.target)
            : probePath(cap.target)
      const note = ok ? cap.okNote : cap.failNote
      return { id: cap.id, label: cap.label, ok, note: note || (ok ? '在' : '没响应') }
    }),
  )
}
/**
 * 候选：常见的本地服务端口。刷新时顺手探一遍，把「活着但还没写进配置」的列出来。
 *
 * 为什么不自动收进来：插件不该替人决定面板上显示什么；而且端口上跑的不一定是我们猜的那个东西。
 * 所以只做「发现 + 告诉你」，写不写进配置由人决定。
 */
export const CANDIDATES = [
  { label: 'OneBot HTTP', kind: 'port', target: '3000' },
  { label: 'OneBot WS', kind: 'port', target: '3001' },
  { label: 'ComfyUI', kind: 'http', target: 'http://127.0.0.1:8188/system_stats' },
  { label: 'Ollama', kind: 'http', target: 'http://127.0.0.1:11434/api/tags' },
  { label: '本地转写服务', kind: 'port', target: '8801' },
  { label: 'dsh web', kind: 'port', target: '8080' },
]

/** 探一遍候选里「活着、且没被配置提到过」的那些。最多返回 6 条。 */
export async function probeCandidates(capabilities) {
  const configured = new Set(
    cleanCapabilities(capabilities).map((cap) => `${cap.kind}:${String(cap.target).replace(/^https?:\/\//, '').replace(/\/.*$/, '')}`),
  )
  const out = []
  await Promise.all(
    CANDIDATES.map(async (candidate) => {
      const key = `${candidate.kind}:${String(candidate.target).replace(/^https?:\/\//, '').replace(/\/.*$/, '')}`
      if (configured.has(key)) return
      const ok = candidate.kind === 'port' ? await probePort(candidate.target) : await probeHttp(candidate.target)
      if (ok) out.push({ label: candidate.label, kind: candidate.kind, target: candidate.target })
    }),
  )
  return out.slice(0, 6)
}