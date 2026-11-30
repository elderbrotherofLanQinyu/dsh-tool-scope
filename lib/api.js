/**
 * api.js —— 设置页的同源接口（/api/steward/*）。
 *
 *   GET  /api/steward/workspaces → DSH 里已经存在的工作区（id/标题/路径）
 *   GET  /api/steward/tools      → 当前全局视图里的工具名（不依赖新会话）
 *   GET  /api/steward/state  → 当前规则 + 生效来源
 *   POST /api/steward/save   → 校验后落盘，立刻对**新会话**生效
 *
 * 只跟浏览器（lib/client.js）走同源 HTTP，不碰 RPC。
 */

import { appendFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const API_PREFIX = '/api/steward'

function note(message) {
  try {
    appendFileSync(
      join(homedir(), '.dsh', 'steward-probe.log'),
      `${new Date().toISOString()} [steward/api] ${message}\n`,
      'utf8',
    )
  } catch {
    /* 记日志失败不该制造新故障 */
  }
}

function sendJson(res, code, data) {
  try {
    res.writeHead(code, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    })
    res.end(JSON.stringify(data))
  } catch {
    /* 连接已断就算了 */
  }
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('error', () => resolve({}))
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))
      } catch {
        resolve({})
      }
    })
  })
}

/**
 * @param ctx 插件上下文
 * @param controller { get(): state, save(raw): {ok, error?} }
 */
export function registerApi(ctx, controller) {
  let server
  try {
    server = typeof ctx.get === 'function' ? ctx.get('webServer') : undefined
  } catch {
    server = undefined
  }
  if (!server) server = ctx.webServer
  if (!server || typeof server.register !== 'function') {
    note('webServer 不可用，接口没注册')
    return
  }

  const dispose = server.register({
    kind: 'prefix',
    path: API_PREFIX,
    handler: async (req, res) => {
      const route = (req.url ?? '').split('?')[0].slice(API_PREFIX.length) || '/'
      try {
        if (route === '/capabilities' && req.method === 'GET') {
          const items = typeof controller.capabilities === 'function' ? await controller.capabilities() : []
          const candidates = typeof controller.candidates === 'function' ? await controller.candidates() : []
          return sendJson(res, 200, { ok: true, items, candidates })
        }
        if (route === '/workspaces' && req.method === 'GET') {
          const items = typeof controller.workspaces === 'function' ? controller.workspaces() : []
          return sendJson(res, 200, { ok: true, items })
        }
        if (route === '/tools' && req.method === 'GET') {
          const items = typeof controller.tools === 'function' ? controller.tools() : []
          return sendJson(res, 200, { ok: true, items })
        }
        if (route === '/state' && req.method === 'GET') {
          return sendJson(res, 200, { ok: true, ...controller.get() })
        }
        if (route === '/save' && req.method === 'POST') {
          const body = await readBody(req)
          const result = controller.save(body)
          if (result.ok !== true) return sendJson(res, 400, { ok: false, error: result.error })
          return sendJson(res, 200, { ok: true, ...controller.get() })
        }
        return sendJson(res, 404, { ok: false, error: `unknown route: ${route}` })
      } catch (error) {
        return sendJson(res, 500, { ok: false, error: error?.message ?? String(error) })
      }
    },
  })

  if (typeof dispose === 'function') ctx.effect(() => dispose, 'dsh-tool-steward: api route')
  note(`registered at ${API_PREFIX}`)
}