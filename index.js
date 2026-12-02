/**
 * Prototype Workbench — Host half.
 *
 * Owns three things and nothing else:
 *   1. the workbench document (`state.json`) inside the plugin's own data
 *      directory, served to the browser half over the Host web server;
 *   2. the `prototype_apply` tool, so the agent can write routes, canvases and
 *      PRD sections without the UI having to ask;
 *   3. the `delegate_to_specialist` tool, which hands a scoped brief to a child
 *      agent through `ctx.subagents`.
 *
 * No bare `@deepseek-ai/*` import is hard-required: the host half resolves what
 * it needs from the context, so a profile that lays packages out differently
 * still loads it.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** Stable identifier shared with the browser half. */
const NAME = 'dsh-prototype-workbench'
/** URL prefix owned by this plugin. */
const PREFIX = '/prototype-workbench'

/**
 * Resolve the plugin's own data directory. Mirrors `dshHomePath` without
 * importing it: `$DSH_HOME` when the host sets it, `~/.dsh` otherwise.
 * @returns {string} absolute directory path.
 */
function dataDir() {
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(home, 'prototype-workbench')
}

/** @returns {string} absolute path of the workbench document. */
function statePath() {
  return join(dataDir(), 'state.json')
}

/** The empty document a fresh profile starts from. */
function emptyDocument() {
  return {
    version: 1,
    activeRouteId: 'home',
    activeTab: 'demo',
    routes: [
      {
        id: 'home',
        name: '首页 Demo',
        path: '/',
        width: 1440,
        height: 900,
        html: starterHtml('首页 Demo'),
        prd: [
          {
            id: 'prd-home-1',
            title: '需求规则',
            body: '首页承载品牌曝光与主导航入口。首屏必须完整呈现主标题、副标题与主行动按钮。',
            anchors: ['#hero', 'h1'],
          },
          {
            id: 'prd-home-2',
            title: '验收要点',
            body: '在 1440×900 视口下不出现横向滚动；主按钮在首屏可见且可点击。',
            anchors: ['button.primary'],
          },
        ],
      },
    ],
    annotations: [],
  }
}

/**
 * Minimal demo document so a first-open workbench is not empty.
 * @param {string} title - heading rendered inside the canvas.
 * @returns {string} a complete HTML document.
 */
function starterHtml(title) {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin:0; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
         background:#f6f7f9; color:#12161c; }
  #hero { padding:72px 64px 56px; background:linear-gradient(180deg,#fff 0%,#f0f4ff 100%);
          border-bottom:1px solid #e3e7ee; }
  h1 { margin:0 0 12px; font-size:40px; letter-spacing:-.02em; }
  p.sub { margin:0 0 28px; font-size:16px; color:#5a6472; max-width:52ch; line-height:1.6; }
  button.primary { appearance:none; border:0; border-radius:10px; padding:12px 22px; font-size:15px;
                   background:#2b5cff; color:#fff; cursor:pointer; font-weight:600; }
  #grid { display:grid; grid-template-columns:repeat(3,1fr); gap:20px; padding:40px 64px; }
  .card { background:#fff; border:1px solid #e6eaf1; border-radius:14px; padding:22px; min-height:120px; }
  .card h3 { margin:0 0 8px; font-size:16px; }
  .card p { margin:0; font-size:14px; color:#5a6472; line-height:1.55; }
</style></head>
<body>
  <section id="hero">
    <h1>${title}</h1>
    <p class="sub">在左侧选择路由，在画布上拖拽与缩放；右侧 PRD 会随画布选择自动定位。</p>
    <button class="primary" type="button">开始体验</button>
  </section>
  <section id="grid">
    <div class="card"><h3>路由尺寸独立</h3><p>每条路由绑定自己的宽高，切换时画布自动重排。</p></div>
    <div class="card"><h3>画布对象</h3><p>原型是画布上的可拖拽、可缩放对象，不是铺满的 iframe。</p></div>
    <div class="card"><h3>双向联动</h3><p>点选画布元素，右栏 PRD 定位到对应段落并允许标注。</p></div>
  </section>
</body></html>`
}

/**
 * Normalise whatever came over the wire into a document the browser half can
 * trust. Unknown fields are dropped rather than passed through.
 * @param {unknown} value - untrusted JSON.
 * @returns {object} a valid document.
 */
function normaliseDocument(value) {
  const fallback = emptyDocument()
  if (typeof value !== 'object' || value === null) return fallback
  const input = /** @type {Record<string, unknown>} */ (value)
  const routes = Array.isArray(input.routes) ? input.routes : fallback.routes
  const clean = routes
    .filter((route) => typeof route === 'object' && route !== null)
    .map((route, index) => {
      const row = /** @type {Record<string, unknown>} */ (route)
      const width = Number(row.width)
      const height = Number(row.height)
      return {
        id: typeof row.id === 'string' && row.id !== '' ? row.id : `route-${index}`,
        name: typeof row.name === 'string' && row.name !== '' ? row.name : `页面 ${index + 1}`,
        path: typeof row.path === 'string' ? row.path : `/${index}`,
        width: Number.isFinite(width) && width > 0 ? Math.round(width) : 1440,
        height: Number.isFinite(height) && height > 0 ? Math.round(height) : 900,
        html: typeof row.html === 'string' ? row.html : starterHtml(String(row.name ?? '页面')),
        prd: Array.isArray(row.prd)
          ? row.prd
              .filter((section) => typeof section === 'object' && section !== null)
              .map((section, sectionIndex) => {
                const entry = /** @type {Record<string, unknown>} */ (section)
                return {
                  id: typeof entry.id === 'string' && entry.id !== '' ? entry.id : `prd-${index}-${sectionIndex}`,
                  title: typeof entry.title === 'string' ? entry.title : '章节',
                  body: typeof entry.body === 'string' ? entry.body : '',
                  anchors: Array.isArray(entry.anchors) ? entry.anchors.filter((item) => typeof item === 'string') : [],
                }
              })
          : [],
      }
    })
  return {
    version: 1,
    activeRouteId:
      typeof input.activeRouteId === 'string' && clean.some((route) => route.id === input.activeRouteId)
        ? input.activeRouteId
        : clean[0]?.id ?? 'home',
    activeTab: ['demo', 'review', 'list'].includes(String(input.activeTab)) ? String(input.activeTab) : 'demo',
    routes: clean.length > 0 ? clean : fallback.routes,
    annotations: Array.isArray(input.annotations)
      ? input.annotations.filter((item) => typeof item === 'object' && item !== null).slice(0, 2000)
      : [],
  }
}

/**
 * Read the workbench document, tolerating a first run and a corrupt file.
 * @returns {Promise<object>} the current document.
 */
async function readDocument() {
  try {
    const raw = await readFile(statePath(), 'utf8')
    return normaliseDocument(JSON.parse(raw))
  } catch {
    return emptyDocument()
  }
}

/**
 * Persist the whole workbench document.
 * @param {unknown} value - untrusted document from the browser half.
 * @returns {Promise<object>} the normalised document actually written.
 */
async function writeDocument(value) {
  const document = normaliseDocument(value)
  const file = statePath()
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify(document, null, 2), 'utf8')
  return document
}

/**
 * Best-effort provider/model of the session that is going to act.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 * @returns {{ provider?: string, model?: string }} the route, possibly empty.
 */
function defaultRoute(ctx) {
  try {
    const selection = ctx.get('agentDefaultModel')?.currentSelection?.()
    if (selection && typeof selection === 'object') {
      return { provider: selection.provider, model: selection.model }
    }
  } catch {
    /* an absent default-model service just means "no opinion" */
  }
  return {}
}

/**
 * Register the two agent-facing tools. Both are optional: a profile without the
 * tools or subagent service still gets the whole workbench UI.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 */
function registerTools(ctx) {
  ctx.inject(['tools'], (scope) => {
    const tools = scope.get('tools')
    if (tools === undefined || typeof tools.register !== 'function') return

    scope.effect(() => {
      const dispose = tools.register({
        name: 'prototype_apply',
        description:
          'Write the prototype workbench: replace a route\'s prototype HTML, its route-specific viewport size, or its PRD sections. Use this instead of describing the change in prose when the user asks to build or edit a prototype page.',
        parameters: {
          route: { type: 'string', description: 'Route id to update. Omit to use the active route.' },
          name: { type: 'string', description: 'Human readable route name.' },
          path: { type: 'string', description: 'Route path, for example /checkout.' },
          width: { type: 'number', description: 'Route viewport width in CSS pixels.' },
          height: { type: 'number', description: 'Route viewport height in CSS pixels.' },
          html: {
            type: 'string',
            description:
              'Complete HTML document for the route canvas. Must be a full <!doctype html> document; it is rendered in a sandboxed iframe.',
          },
          prd: {
            type: 'array',
            description:
              'Full replacement list of PRD sections. Each item has id, title, body and anchors.',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                title: { type: 'string' },
                body: { type: 'string' },
                anchors: { type: 'array', items: { type: 'string' } },
              },
            },
          },
          addRoute: { type: 'boolean', description: 'Create the route when it does not exist yet.' },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              ok: { type: 'boolean', required: true },
              routeId: { type: 'string', required: true },
              width: { type: 'number', required: true },
              height: { type: 'number', required: true },
              updated: { type: 'array', items: { type: 'string' }, required: true },
            },
          },
          render: (_args, value) => [
            {
              type: 'text',
              text: value.ok
                ? `workbench route "${value.routeId}" updated (${value.width}x${value.height}); fields: ${value.updated.join(', ') || 'none'}`
                : `workbench route "${value.routeId}" not found`,
            },
          ],
          presentationMeta: (_args, value) => ({ kind: 'prototype_apply', routeId: value.routeId }),
        },
        isConcurrencySafe: () => false,
        execute: async (args, exec) => {
          exec.signal.throwIfAborted()
          const document = await readDocument()
          const wanted = typeof args.route === 'string' && args.route !== '' ? args.route : document.activeRouteId
          let route = document.routes.find((item) => item.id === wanted)
          const updated = []
          if (route === undefined) {
            if (args.addRoute !== true) {
              return { ok: false, routeId: wanted, width: 0, height: 0, updated: [] }
            }
            route = {
              id: wanted || `route-${document.routes.length + 1}`,
              name: typeof args.name === 'string' && args.name !== '' ? args.name : wanted,
              path: typeof args.path === 'string' ? args.path : `/${wanted}`,
              width: 1440,
              height: 900,
              html: starterHtml(wanted),
              prd: [],
            }
            document.routes.push(route)
            updated.push('route')
          }
          if (typeof args.name === 'string' && args.name !== '') {
            route.name = args.name
            updated.push('name')
          }
          if (typeof args.path === 'string' && args.path !== '') {
            route.path = args.path
            updated.push('path')
          }
          if (typeof args.width === 'number' && args.width > 0) {
            route.width = Math.round(args.width)
            updated.push('width')
          }
          if (typeof args.height === 'number' && args.height > 0) {
            route.height = Math.round(args.height)
            updated.push('height')
          }
          if (typeof args.html === 'string' && args.html.trim() !== '') {
            route.html = args.html
            updated.push('html')
          }
          if (Array.isArray(args.prd) && args.prd.length > 0) {
            route.prd = args.prd
            updated.push('prd')
          }
          const saved = await writeDocument({ ...document, activeRouteId: route.id })
          return {
            ok: true,
            routeId: route.id,
            width: saved.routes.find((item) => item.id === route.id)?.width ?? route.width,
            height: saved.routes.find((item) => item.id === route.id)?.height ?? route.height,
            updated,
          }
        },
      })
      return () => dispose()
    }, 'prototype-workbench: prototype_apply tool')
  })

  ctx.inject(['tools'], (scope) => {
    const tools = scope.get('tools')
    const subagents = scope.get('subagents')
    if (tools === undefined || typeof tools.register !== 'function') return
    if (subagents === undefined || typeof subagents.startActivation !== 'function') return

    scope.effect(() => {
      const dispose = tools.register({
        name: 'delegate_to_specialist',
        description:
          'Hand a scoped task about the current prototype to a specialist child agent. The brief always carries the active route viewport size, the route HTML and the PRD section index, so the specialist never has to re-read the workbench.',
        parameters: {
          specialty: {
            type: 'string',
            required: true,
            enum: ['prototype', 'prd', 'annotation', 'size-fit'],
            description:
              'prototype = generate or revise the canvas HTML; prd = write or restructure PRD sections; annotation = analyse a selected element and propose notes; size-fit = check the layout fits the route viewport.',
          },
          route_scope: {
            type: 'string',
            required: true,
            enum: ['current', 'cross-page'],
            description: 'current = only the active route; cross-page = the route may change every page.',
          },
          instruction: { type: 'string', required: true, description: 'What the specialist must do.' },
          route: { type: 'string', description: 'Route id to work on. Defaults to the active route.' },
          selection: { type: 'string', description: 'CSS selector of the element the user selected on the canvas.' },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              kind: { type: 'string', required: true },
              name: { type: 'string', required: true },
            },
          },
          render: (_args, value) => [{ type: 'text', text: `started specialist ${value.name}` }],
          presentationMeta: (_args, value) => ({ kind: value.kind, name: value.name }),
        },
        isConcurrencySafe: () => true,
        execute: async (args, exec) => {
          const parent = exec.agent
          if (parent === undefined) throw new Error('delegate_to_specialist: no calling agent')
          exec.signal.throwIfAborted()
          const document = await readDocument()
          const wanted = typeof args.route === 'string' && args.route !== '' ? args.route : document.activeRouteId
          const route = document.routes.find((item) => item.id === wanted) ?? document.routes[0]
          const brief = [
            `# Specialist brief: ${args.specialty}`,
            '',
            `Route: ${route.id} (${route.name}) path=${route.path}`,
            `Viewport: ${route.width}x${route.height} CSS px`,
            `Route scope: ${args.route_scope}`,
            typeof args.selection === 'string' && args.selection !== ''
              ? `Selected element: ${args.selection}`
              : 'Selected element: none',
            '',
            '## Instruction',
            args.instruction,
            '',
            '## Current prototype HTML',
            '```html',
            route.html.slice(0, 12000),
            '```',
            '',
            '## PRD section index',
            route.prd.length === 0
              ? '(no sections yet)'
              : route.prd.map((section) => `- ${section.id} | ${section.title} | anchors=${section.anchors.join(',') || '-'}`).join('\n'),
            '',
            'Answer with the concrete artefact (HTML or PRD sections), not with a plan.',
          ].join('\n')
          const started = await subagents.startActivation({
            provider: typeof subagents.getProvider === 'function' && subagents.getProvider('spawn') ? 'spawn' : 'spawn',
            label: `workbench ${args.specialty}`,
            prompt: [{ type: 'text', text: brief }],
            parent,
            ...defaultRoute(ctx).provider === undefined ? {} : { agentOptions: defaultRoute(ctx) },
            signal: exec.signal,
            delivery: 'parent',
          })
          return { kind: 'activation', name: started.name }
        },
      })
      return () => dispose()
    }, 'prototype-workbench: delegate_to_specialist tool')
  })
}

/**
 * Serve the workbench document over the Host web server. The browser half
 * fetches it from the page origin, so no CORS work is needed.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 */
function registerRoutes(ctx) {
  ctx.inject(['webServer'], (scope) => {
    const webServer = scope.get('webServer')
    if (webServer === undefined || typeof webServer.register !== 'function') return

    /**
     * Read a request body with a hard cap so a runaway client cannot exhaust memory.
     * @param {import('node:http').IncomingMessage} request - inbound request.
     * @returns {Promise<string>} the UTF-8 body.
     */
    const readBody = async (request) => {
      const chunks = []
      let total = 0
      for await (const chunk of request) {
        total += chunk.length
        if (total > 32 * 1024 * 1024) throw new Error('workbench: state document too large')
        chunks.push(chunk)
      }
      return Buffer.concat(chunks).toString('utf8')
    }

    /**
     * @param {import('node:http').ServerResponse} response - outbound response.
     * @param {number} status - HTTP status.
     * @param {unknown} payload - JSON-serialisable body.
     */
    const sendJson = (response, status, payload) => {
      const body = JSON.stringify(payload)
      response.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      })
      response.end(body)
    }

    scope.effect(
      () =>
        webServer.register({
          kind: 'prefix',
          path: `${PREFIX}/api`,
          handler: async (request, response) => {
            const url = new URL(request.url ?? '/', 'http://localhost')
            const path = url.pathname
            try {
              if (path === `${PREFIX}/api/state`) {
                if (request.method === 'GET') {
                  sendJson(response, 200, await readDocument())
                  return
                }
                if (request.method === 'PUT' || request.method === 'POST') {
                  const body = await readBody(request)
                  sendJson(response, 200, await writeDocument(JSON.parse(body)))
                  return
                }
                sendJson(response, 405, { error: 'method not allowed' })
                return
              }
              if (path === `${PREFIX}/api/health`) {
                sendJson(response, 200, { ok: true, name: NAME, dataDir: dataDir() })
                return
              }
              sendJson(response, 404, { error: 'not found' })
            } catch (error) {
              sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) })
            }
          },
        }),
      'prototype-workbench: api routes',
    )
  })
}

/** Plugin name shown by the loader. */
export const name = NAME

/** Services the host half wants; everything else is reached with `ctx.get`. */
export const inject = ['webServer']

/**
 * Mount the host half.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 */
export function apply(ctx) {
  registerRoutes(ctx)
  registerTools(ctx)
  ctx.logger?.info?.('prototype-workbench: host half ready at %s', dataDir())
}
