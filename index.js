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
import { execFile } from 'node:child_process'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** Stable identifier shared with the browser half. */
const NAME = 'dsh-prototype-workbench'
/** URL prefix owned by this plugin. */
const PREFIX = '/prototype-workbench'

/**
 * Folder owned by this plugin *inside each workspace*. The path is fixed and
 * relative on purpose: every workspace carries its own prototype document, so
 * the same plugin can be open in several workspaces without bleeding state.
 */
const DATA_SUBDIR = '.prototype-workbench'

/**
 * Resolve the legacy, install-wide data directory. Only used as a fallback
 * (no session available) and as the migration source for older documents.
 * @returns {string} absolute directory path.
 */
function dataDir() {
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(home, 'prototype-workbench')
}

/** @returns {string} absolute path of the legacy install-wide document. */
function statePath() {
  return join(dataDir(), 'state.json')
}

/**
 * @param {string | null | undefined} root - workspace root, when known.
 * @returns {{ dir: string, file: string }} where this workspace's document lives.
 */
function workspacePaths(root) {
  const dir = typeof root === 'string' && root !== '' ? join(root, DATA_SUBDIR) : dataDir()
  return { dir, file: join(dir, 'state.json') }
}

/** The document location used when no session/workspace can be resolved. */
function globalPaths() {
  return workspacePaths(null)
}

/**
 * Resolve the workspace root that owns a session.
 *
 * `workingDirectory` is the service the model itself sees as its cwd and it
 * follows `cd`, so it wins; `sandboxPolicy` and the session header are only
 * fallbacks because they keep the directory the session was created in.
 *
 * @param {{ get: (name: string) => any }} scope - Cordis scope with services.
 * @param {string | null | undefined} sessionId - session id from the request.
 * @returns {string | null} absolute workspace root, or null when unknown.
 */
function workspaceRootForSession(scope, sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return null
  let session
  try {
    session = scope.get('sessions')?.get?.(sessionId)
  } catch {
    session = undefined
  }
  if (session === undefined || session === null) return null
  try {
    const root = scope.get('workingDirectory')?.get?.(session)
    if (typeof root === 'string' && root !== '') return root
  } catch {
    /* fall through to the conservative sources */
  }
  try {
    const root = scope.get('sandboxPolicy')?.resolve?.({ session })?.workspaceRoot
    if (typeof root === 'string' && root !== '') return root
  } catch {
    /* ignore */
  }
  const header = session.header
  return typeof header?.cwd === 'string' && header.cwd !== '' ? header.cwd : null
}

/**
 * Resolve the per-workspace document location for a running tool call.
 * @param {{ get: (name: string) => any }} scope - Cordis scope with services.
 * @param {{ agent?: unknown, signal?: AbortSignal }} exec - tool execution context.
 * @returns {Promise<{ dir: string, file: string }>} where to read/write the document.
 */
async function pathsForAgent(scope, exec) {
  try {
    const root = await scope.get('workingDirectory')?.ensure?.(exec.agent, exec.signal)
    if (typeof root === 'string' && root !== '') return workspacePaths(root)
  } catch {
    /* a missing directory service just means "use the legacy location" */
  }
  return globalPaths()
}


/** The empty document a fresh profile starts from. */
function emptyDocument() {
  return {
    version: 2,
    revision: 0,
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
function normaliseRect(value) {
  if (typeof value !== 'object' || value === null) return undefined
  const rect = /** @type {Record<string, unknown>} */ (value)
  const { x, y, width, height } = rect
  if (![x, y, width, height].every((part) => typeof part === 'number' && Number.isFinite(part))) return undefined
  if (width <= 0 || height <= 0) return undefined
  return { x, y, width, height }
}

function normaliseEvidence(value) {
  if (typeof value !== 'object' || value === null) return []
  const row = /** @type {Record<string, unknown>} */ (value)
  const rect = normaliseRect(row.rect)
  if (!rect) return []
  const image = typeof row.image === 'object' && row.image !== null ? /** @type {Record<string, unknown>} */ (row.image) : row
  const common = {
    ...(typeof row.id === 'string' ? { id: row.id } : {}),
    rect,
    ...(typeof row.note === 'string' ? { note: row.note } : {}),
  }
  if (typeof image.attachmentId !== 'string' || typeof image.mediaType !== 'string') {
    return row.region === true || typeof row.createdAt === 'string' ? [{ ...common, region: true, ...(typeof row.createdAt === 'string' ? { createdAt: row.createdAt } : {}) }] : []
  }
  return [{
    ...common,
    image: {
      attachmentId: image.attachmentId,
      mediaType: image.mediaType,
      ...(typeof image.bytes === 'number' ? { bytes: image.bytes } : {}),
      ...(typeof image.width === 'number' ? { width: image.width } : {}),
      ...(typeof image.height === 'number' ? { height: image.height } : {}),
      ...(typeof image.name === 'string' ? { name: image.name } : {}),
    },
  }]
}

/** Migrate v1 docs losslessly for PRD evidence refs and viewport rectangles. */
export function normaliseDocument(value) {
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
        ...(typeof row.parentRouteId === 'string' && row.parentRouteId !== '' ? { parentRouteId: row.parentRouteId } : {}),
        width: Number.isFinite(width) && width > 0 ? Math.round(width) : 1440,
        height: Number.isFinite(height) && height > 0 ? Math.round(height) : 900,
        html: typeof row.html === 'string' ? row.html : starterHtml(String(row.name ?? '页面')),
        prd: Array.isArray(row.prd)
          ? row.prd.filter((section) => typeof section === 'object' && section !== null).map((section, sectionIndex) => {
              const entry = /** @type {Record<string, unknown>} */ (section)
              const evidence = Array.isArray(entry.evidence)
                ? entry.evidence.flatMap((item) => normaliseEvidence(item))
                : []
              return {
                id: typeof entry.id === 'string' && entry.id !== '' ? entry.id : `prd-${index}-${sectionIndex}`,
                title: typeof entry.title === 'string' ? entry.title : '章节',
                body: typeof entry.body === 'string' ? entry.body : '',
                anchors: Array.isArray(entry.anchors) ? entry.anchors.filter((item) => typeof item === 'string') : [],
                evidence,
              }
            })
          : [],
      }
    })
  const normalizedRoutes = clean.length > 0 ? clean : fallback.routes
  const routeById = new Map(normalizedRoutes.map((route) => [route.id, route]))
  const routeDepth = (route, seen = new Set()) => {
    if (!route.parentRouteId) return 1
    if (seen.has(route.id)) return 11
    const parent = routeById.get(route.parentRouteId)
    if (!parent || parent.id === route.id) return 1
    const nextSeen = new Set(seen)
    nextSeen.add(route.id)
    return 1 + routeDepth(parent, nextSeen)
  }
  for (const route of normalizedRoutes) {
    if (route.parentRouteId && (!routeById.has(route.parentRouteId) || routeById.get(route.parentRouteId).id === route.id || routeDepth(route) > 10)) {
      delete route.parentRouteId
    }
  }
  return {
    version: 2,
    revision: Number.isSafeInteger(input.revision) && Number(input.revision) >= 0 ? Number(input.revision) : 0,
    activeRouteId:
      typeof input.activeRouteId === 'string' && normalizedRoutes.some((route) => route.id === input.activeRouteId)
        ? input.activeRouteId
        : normalizedRoutes[0]?.id ?? 'home',
    activeTab: ['demo', 'review', 'list'].includes(String(input.activeTab)) ? String(input.activeTab) : 'demo',
    routes: normalizedRoutes,
    annotations: Array.isArray(input.annotations)
      ? input.annotations.filter((item) => typeof item === 'object' && item !== null).slice(0, 2000).map((item) => {
          const annotation = /** @type {Record<string, unknown>} */ (item)
          const rect = normaliseRect(annotation.rect)
          return { ...annotation, ...(rect ? { rect } : {}) }
        })
      : [],
  }
}

/**
 * Copy the install-wide document into a workspace the first time that workspace
 * is opened, so existing prototypes survive the move to per-workspace storage.
 * @param {{ dir: string, file: string }} paths - target location.
 * @returns {Promise<object | null>} the migrated document, or null when there is nothing to migrate.
 */
async function migrateLegacyDocument(paths) {
  if (paths.dir === dataDir()) return null
  // The install-wide document predates per-workspace files, so it must be handed
  // to exactly one workspace and then never again: otherwise every new workspace
  // would inherit a stranger's demo routes. The marker records which one won.
  const marker = join(dataDir(), 'migrated.json')
  try {
    const claim = JSON.parse(await readFile(marker, 'utf8'))
    if (claim && typeof claim.dir === 'string' && claim.dir !== paths.dir) return null
  } catch {
    // no marker yet: this workspace may claim the legacy document
  }
  let raw
  try {
    raw = await readFile(statePath(), 'utf8')
  } catch {
    return null
  }
  try {
    const document = normaliseDocument(JSON.parse(raw))
    await mkdir(paths.dir, { recursive: true })
    await writeFile(paths.file, JSON.stringify(document, null, 2), 'utf8')
    await writeFile(marker, JSON.stringify({ dir: paths.dir, migratedAt: new Date().toISOString() }, null, 2), 'utf8')
    return document
  } catch {
    return null
  }
}

/**
 * Read the workbench document, tolerating a first run and a corrupt file.
 * @param {{ dir: string, file: string }} [paths] - workspace document location.
 * @returns {Promise<object>} the current document.
 */
async function readDocument(paths = globalPaths()) {
  try {
    const raw = await readFile(paths.file, 'utf8')
    return normaliseDocument(JSON.parse(raw))
  } catch {
    return (await migrateLegacyDocument(paths)) ?? emptyDocument()
  }
}

/**
 * Persist the whole workbench document.
 * @param {unknown} value - untrusted document from the browser half.
 * @returns {Promise<object>} the normalised document actually written.
 */
let writeQueue = Promise.resolve()

/** Serialize every persisted change and advance the revision monotonically. */
function serializeWrite(operation) {
  const pending = writeQueue.then(operation, operation)
  writeQueue = pending.then(() => undefined, () => undefined)
  return pending
}

async function persistDocument(value, previousRevision = 0, paths = globalPaths()) {
  const document = normaliseDocument(value)
  document.revision = Math.max(document.revision, previousRevision) + 1
  const file = paths.file
  await mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  await writeFile(temporary, JSON.stringify(document, null, 2), 'utf8')
  await rename(temporary, file)
  return document
}

/** Legacy whole-document save, kept for existing clients. */
function writeDocument(value, paths = globalPaths()) {
  return serializeWrite(async () => {
    const current = await readDocument(paths)
    const incoming = typeof value === 'object' && value !== null ? /** @type {Record<string, unknown>} */ (value) : {}
    if (Number.isSafeInteger(incoming.revision) && Number(incoming.revision) < current.revision) {
      const error = new Error(`stale workbench revision: expected at least ${current.revision}`)
      error.statusCode = 409
      throw error
    }
    return persistDocument(value, current.revision, paths)
  })
}

const MAX_IMAGE_BASE64_CHARS = 12 * 1024 * 1024
const MAX_IMAGE_BYTES = 8 * 1024 * 1024
const MAX_HTML_CHARS = 2 * 1024 * 1024

/** Host image service accepts Uint8Array bytes, mediaType, and optional name. */
function attachmentInput(image) {
  return { data: image.data, mediaType: image.mediaType, ...(image.name ? { name: image.name } : {}) }
}

function invalid(message) {
  const error = new Error(message)
  error.statusCode = 400
  return error
}

function requireString(value, name, maxLength = 10000) {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) throw invalid(`${name} must be a non-empty string (max ${maxLength})`)
  return value
}

function validatePrd(value) {
  if (!Array.isArray(value) || value.length > 500) throw invalid('prd must be an array of at most 500 sections')
  const ids = new Set()
  return value.map((section, index) => {
    if (typeof section !== 'object' || section === null || Array.isArray(section)) throw invalid(`prd[${index}] must be an object`)
    const id = requireString(section.id, `prd[${index}].id`, 200)
    if (ids.has(id)) throw invalid(`duplicate PRD id: ${id}`)
    ids.add(id)
    const title = typeof section.title === 'string' && section.title.length <= 1000 ? section.title : null
    const body = typeof section.body === 'string' && section.body.length <= 100000 ? section.body : null
    if (title === null || body === null) throw invalid(`prd[${index}] title/body is invalid`)
    const anchors = section.anchors ?? []
    if (!Array.isArray(anchors) || anchors.length > 200 || anchors.some((item) => typeof item !== 'string' || item.length > 1000)) throw invalid(`prd[${index}].anchors is invalid`)
    const evidence = section.evidence ?? []
    if (!Array.isArray(evidence) || evidence.length > 100) throw invalid(`prd[${index}].evidence is invalid`)
    return { id, title, body, anchors: [...anchors], evidence: evidence.flatMap(normaliseEvidence) }
  })
}

function validateImage(image) {
  if (typeof image !== 'object' || image === null || Array.isArray(image)) throw invalid('image must be an object')
  const mediaType = requireString(image.mediaType, 'image.mediaType', 40)
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mediaType)) throw invalid('unsupported image mediaType')
  const dataBase64 = requireString(image.dataBase64, 'image.dataBase64', MAX_IMAGE_BASE64_CHARS)
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(dataBase64)) throw invalid('image.dataBase64 must be canonical base64')
  const data = Buffer.from(dataBase64, 'base64')
  if (data.length === 0 || data.length > MAX_IMAGE_BYTES) throw invalid(`image exceeds ${MAX_IMAGE_BYTES} byte cap`)
  if (typeof image.name !== 'undefined' && (typeof image.name !== 'string' || image.name.length > 255)) throw invalid('image.name is invalid')
  return { data, mediaType, ...(image.name ? { name: image.name } : {}) }
}

function validateEvidenceInput(evidence) {
  if (!Array.isArray(evidence) || evidence.length > 100) throw invalid('evidence must be an array of at most 100 items')
  return evidence.map((item, index) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) throw invalid(`evidence[${index}] must be an object`)
    const rect = normaliseRect(item.rect)
    if (!rect || Object.values(rect).some((number) => Math.abs(number) > 1000000)) throw invalid(`evidence[${index}].rect is invalid`)
    return { rect, image: validateImage(item.image), ...(typeof item.note === 'string' ? { note: item.note.slice(0, 10000) } : {}) }
  })
}

/** Shared Host operation path for tool and HTTP Client mutations. */
export async function applyAction(action, input, attachments, paths = globalPaths()) {
  if (!['apply', 'create-route', 'attach-image', 'attach-region', 'save-image'].includes(action)) throw invalid('unsupported action')
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('action input must be an object')
  const stagedEvidence = action === 'apply' ? validateEvidenceInput(input.evidence ?? []) : []
  const stagedImage = ['attach-image', 'save-image'].includes(action) ? validateImage(input.image) : null
  if (['attach-image', 'attach-region'].includes(action)) {
    requireString(input.routeId, 'routeId', 200)
    requireString(input.prdId, 'prdId', 200)
    const rect = normaliseRect(input.rect)
    if (!rect || Object.values(rect).some((number) => Math.abs(number) > 1000000)) throw invalid('rect is invalid')
    if (typeof input.note !== 'undefined' && (typeof input.note !== 'string' || input.note.length > 10000)) throw invalid('note is invalid')
    input = { ...input, rect }
  }
  if ((action === 'attach-image' || action === 'save-image' || stagedEvidence.length) && (!attachments || typeof attachments.saveImage !== 'function')) {
    const error = new Error('image attachment service unavailable')
    error.statusCode = 503
    throw error
  }

  return serializeWrite(async () => {
    const document = await readDocument(paths)
    let targetRoute
    let updated = []
    if (action === 'attach-image' || action === 'attach-region') {
      targetRoute = document.routes.find((route) => route.id === input.routeId)
      if (!targetRoute) throw invalid(`route not found: ${input.routeId}`)
      const section = targetRoute.prd.find((item) => item.id === input.prdId)
      if (!section) throw invalid(`PRD section not found: ${input.prdId}`)
    } else {
      const wanted = action === 'create-route'
        ? requireString(input.routeId, 'routeId', 200)
        : typeof input.route === 'string' && input.route ? input.route : document.activeRouteId
      targetRoute = document.routes.find((route) => route.id === wanted)
      const create = action === 'create-route' || input.addRoute === true
      if (!targetRoute && !create) return { ok: false, routeId: wanted, width: 0, height: 0, updated: [], document }
      if (!targetRoute) {
        const routeId = requireString(action === 'create-route' ? input.routeId : wanted, 'route id', 200)
        if (document.routes.some((route) => route.id === routeId)) throw invalid(`route id already exists: ${routeId}`)
        const name = typeof input.name === 'string' ? requireString(input.name, 'name', 500) : routeId
        const path = typeof input.path === 'string' ? requireString(input.path, 'path', 2000) : `/${routeId}`
        const parentRouteId = typeof input.parentRouteId === 'string' && input.parentRouteId !== '' ? requireString(input.parentRouteId, 'parentRouteId', 200) : null
        let parentRoute = null
        if (parentRouteId !== null) {
          parentRoute = document.routes.find((route) => route.id === parentRouteId)
          if (!parentRoute) throw invalid(`parent route not found: ${parentRouteId}`)
          let depth = 1
          let ancestor = parentRoute
          const seen = new Set([routeId])
          while (ancestor) {
            if (seen.has(ancestor.id)) throw invalid('route hierarchy contains a cycle')
            seen.add(ancestor.id)
            if (!ancestor.parentRouteId) break
            depth += 1
            ancestor = document.routes.find((route) => route.id === ancestor.parentRouteId)
          }
          if (depth >= 10) throw invalid('route nesting is limited to 10 levels')
        }
        targetRoute = { id: routeId, name, path, ...(parentRouteId ? { parentRouteId } : {}), width: 1440, height: 900, html: starterHtml(name), prd: [] }
        document.routes.push(targetRoute)
        updated.push('route')
      }
      const pathSet = new Set(document.routes.filter((route) => route.id !== targetRoute.id).map((route) => route.path))
      const idSet = new Set(document.routes.filter((route) => route.id !== targetRoute.id).map((route) => route.id))
      if (typeof input.name !== 'undefined') targetRoute.name = requireString(input.name, 'name', 500)
      if (typeof input.path !== 'undefined') {
        targetRoute.path = requireString(input.path, 'path', 2000)
        if (pathSet.has(targetRoute.path)) throw invalid(`route path already exists: ${targetRoute.path}`)
      }
      if (typeof input.routeId === 'string' && input.routeId !== targetRoute.id && action !== 'create-route') throw invalid('routeId cannot rename an existing route')
      if (idSet.has(targetRoute.id)) throw invalid(`route id already exists: ${targetRoute.id}`)
      if (typeof input.width !== 'undefined') {
        if (typeof input.width !== 'number' || !Number.isFinite(input.width) || input.width < 1 || input.width > 10000) throw invalid('width must be between 1 and 10000')
        targetRoute.width = Math.round(input.width)
      }
      if (typeof input.height !== 'undefined') {
        if (typeof input.height !== 'number' || !Number.isFinite(input.height) || input.height < 1 || input.height > 10000) throw invalid('height must be between 1 and 10000')
        targetRoute.height = Math.round(input.height)
      }
      if (typeof input.html !== 'undefined') {
        if (typeof input.html !== 'string' || !input.html.trim() || input.html.length > MAX_HTML_CHARS) throw invalid(`html must be non-empty and at most ${MAX_HTML_CHARS} characters`)
        targetRoute.html = input.html
        updated.push('html')
      }
      if (typeof input.prd !== 'undefined') {
        targetRoute.prd = validatePrd(input.prd)
        updated.push('prd')
      }
      if (typeof input.name !== 'undefined') updated.push('name')
      if (typeof input.path !== 'undefined') updated.push('path')
      if (typeof input.width !== 'undefined') updated.push('width')
      if (typeof input.height !== 'undefined') updated.push('height')
      if (stagedEvidence.length) {
        const sectionId = requireString(input.evidencePrdId, 'evidencePrdId', 200)
        const section = targetRoute.prd.find((entry) => entry.id === sectionId)
        if (!section) throw invalid(`PRD section not found: ${sectionId}`)
        const savedRefs = []
        for (const evidence of stagedEvidence) {
          const ref = await attachments.saveImage(attachmentInput(evidence.image))
          savedRefs.push({ rect: evidence.rect, image: ref, ...(evidence.note ? { note: evidence.note } : {}) })
        }
        section.evidence.push(...savedRefs)
        updated.push('evidence')
      }
      document.activeRouteId = targetRoute.id
    }

    if (action === 'attach-image' || action === 'attach-region') {
      const section = targetRoute.prd.find((item) => item.id === input.prdId)
      section.evidence ??= []
      if (action === 'attach-image') {
        const ref = await attachments.saveImage(attachmentInput(stagedImage))
        section.evidence.push({ rect: input.rect, image: ref, ...(input.note ? { note: input.note } : {}) })
      } else {
        section.evidence.push({ rect: input.rect, region: true, createdAt: new Date().toISOString(), ...(input.note ? { note: input.note } : {}) })
      }
      updated = ['evidence']
    } else if (action === 'save-image') {
      const ref = await attachments.saveImage(attachmentInput(stagedImage))
      return { ok: true, attachment: ref, revision: document.revision }
    }
    const saved = await persistDocument(document, document.revision, paths)
    return { ok: true, routeId: targetRoute.id, width: targetRoute.width, height: targetRoute.height, updated, document: saved }
  })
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
 * Render PRD sections as the Markdown a model can read and re-emit.
 * @param {Array<object>} sections - normalised PRD sections.
 * @returns {string} markdown text.
 */
function prdToMarkdown(sections) {
  if (!Array.isArray(sections) || sections.length === 0) return '_(no PRD sections yet)_'
  return sections
    .map((section) => {
      const anchors = Array.isArray(section.anchors) && section.anchors.length > 0 ? `\n锚点：${section.anchors.join(', ')}` : ''
      return `## ${section.title}\n\n${section.body}${anchors}`
    })
    .join('\n\n')
}

/** @param {string} title - section title. @returns {string} a stable id. */
function sectionId(title, index) {
  const slug = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return `prd-${slug === '' ? index + 1 : slug}`
}

/**
 * Parse a Markdown PRD document into sections. Every `## Title` starts a
 * section; a trailing `锚点：a, b` line becomes `anchors`.
 * @param {string} content - markdown text.
 * @returns {Array<object>} sections accepted by `validatePrd`.
 */
function parsePrdMarkdown(content) {
  const text = String(content)
  const heading = /^##[ \t]+(.+)$/gm
  const marks = []
  for (let match = heading.exec(text); match !== null; match = heading.exec(text)) {
    marks.push({ start: match.index, end: match.index + match[0].length, title: match[1].trim() })
  }
  const sections = []
  for (const [index, mark] of marks.entries()) {
    if (mark.title === '') continue
    const stop = index + 1 < marks.length ? marks[index + 1].start : text.length
    const body = text.slice(mark.end, stop)
    const anchors = []
    const bodyLines = []
    for (const line of body.split(/\r?\n/)) {
      const anchorMatch = /^\s*锚点\s*[：:]\s*(.+)$/.exec(line)
      if (anchorMatch !== null) {
        anchors.push(...anchorMatch[1].split(',').map((item) => item.trim()).filter((item) => item !== ''))
        continue
      }
      bodyLines.push(line)
    }
    sections.push({
      id: sectionId(mark.title, sections.length),
      title: mark.title.slice(0, 1000),
      body: bodyLines.join('\n').trim(),
      anchors,
    })
  }
  if (sections.length === 0) throw invalid('content must contain at least one "## Title" section')
  return sections
}

/** Escape a literal for use inside a RegExp. */
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Replace the inner HTML of the element carrying `id`. Container elements only:
 * the scan counts matching start/end tags, so a void tag would not close.
 * @param {string} html - current document.
 * @param {string} id - element id, without the leading `#`.
 * @param {string} fragment - replacement inner HTML.
 * @returns {string} the patched document.
 */
function replaceElementInner(html, id, fragment) {
  const openPattern = new RegExp(`<([a-zA-Z][a-zA-Z0-9-]*)\\b[^>]*\\bid\\s*=\\s*["']${escapeRegExp(id)}["'][^>]*>`, 'i')
  const match = openPattern.exec(html)
  if (match === null) throw invalid(`element #${id} not found in the route HTML`)
  const tag = match[1]
  const innerStart = match.index + match[0].length
  const scan = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi')
  scan.lastIndex = innerStart
  let depth = 1
  let token = scan.exec(html)
  while (token !== null) {
    if (token[1] === '/') depth -= 1
    else if (!/\/>$/.test(token[0])) depth += 1
    if (depth === 0) return html.slice(0, innerStart) + fragment + html.slice(token.index)
    token = scan.exec(html)
  }
  throw invalid(`element #${id} is not closed; pass the complete document instead`)
}

/**
 * Build the next document out of either a full document or a targeted fragment.
 * @param {string} current - current route HTML.
 * @param {{ html?: unknown, html_fragment?: unknown, selector?: unknown }} args - tool arguments.
 * @returns {string} the next route HTML.
 */
function nextRouteHtml(current, args) {
  if (typeof args.html === 'string' && args.html.trim() !== '') {
    if (args.html.length > MAX_HTML_CHARS) throw invalid(`html must be at most ${MAX_HTML_CHARS} characters`)
    if (!/<html[\s>]/i.test(args.html) && !/<body[\s>]/i.test(args.html)) throw invalid('html must be a complete document or at least contain <body>')
    return args.html
  }
  const fragment = requireString(args.html_fragment, 'html_fragment', MAX_HTML_CHARS)
  const selector = typeof args.selector === 'string' ? args.selector.trim() : ''
  if (selector === '' || selector === 'body') {
    const open = current.search(/<body[^>]*>/i)
    const close = current.search(/<\/body\s*>/i)
    if (open < 0 || close < 0) throw invalid('route HTML has no <body>; pass the complete document instead')
    const start = current.indexOf('>', open) + 1
    return current.slice(0, start) + fragment + current.slice(close)
  }
  if (!selector.startsWith('#') || selector.length < 2) throw invalid('selector must be "#elementId" or "body"')
  return replaceElementInner(current, selector.slice(1), fragment)
}

/**
 * Register the two agent-facing tools. Both are optional: a profile without the
 * tools or subagent service still gets the whole workbench UI.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 */
function registerTools(ctx) {
  ctx.inject(['tools', 'workingDirectory'], (scope) => {
    const tools = scope.get('tools')
    if (tools === undefined || typeof tools.register !== 'function') return

    scope.effect(() => {
      const dispose = tools.register({
        name: 'prototype_apply',
        description:
          'Use for an explicit user request to create or edit a product prototype/design. The composer shortcut only prepares an unsent prompt; it does not open the workbench or send a message. Create or update route HTML, viewport size, and PRD sections here; then tell the user to open the Prototype Workbench Conversation View from the View menu to inspect the result.',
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
                evidence: { type: 'array', items: { type: 'object' } },
              },
            },
          },
          addRoute: { type: 'boolean', description: 'Create the route when it does not exist yet (legacy-compatible).' },
          createRoute: { type: 'boolean', description: 'Explicitly create a new route; route identifies its id.' },
          action: { type: 'string', enum: ['apply', 'create-route'], description: 'Optional operation selector; defaults to apply.' },
          routeId: { type: 'string', description: 'Route id when action=create-route.' },
          parentRouteId: { type: 'string', description: 'Optional parent route id; nested routes are limited to 10 levels.' },
          evidencePrdId: { type: 'string', description: 'PRD section id for any evidence items.' },
          evidence: {
            type: 'array',
            description: 'Optional evidence images to attach to evidencePrdId; each item has rect, image {mediaType,dataBase64,name?}, and optional note.',
            items: { type: 'object', properties: {
              rect: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, width: { type: 'number' }, height: { type: 'number' } } },
              image: { type: 'object', properties: { mediaType: { type: 'string' }, dataBase64: { type: 'string' }, name: { type: 'string' } } },
              note: { type: 'string' },
            } },
          },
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
          const result = await applyAction(args.action === 'create-route' ? 'create-route' : 'apply', {
            ...args,
            ...(args.createRoute === true ? { addRoute: true } : {}),
          }, ctx.get('attachments'), await pathsForAgent(scope, exec))
          const { document: _document, ...toolResult } = result
          return toolResult
        },
      })
      return () => dispose()
    }, 'prototype-workbench: prototype_apply tool')
  })

  ctx.inject(['tools', 'workingDirectory'], (scope) => {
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
          const document = await readDocument(await pathsForAgent(scope, exec))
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

  ctx.inject(['tools', 'workingDirectory'], (scope) => {
    const tools = scope.get('tools')
    if (tools === undefined || typeof tools.register !== 'function') return

    scope.effect(() => {
      const dispose = tools.register({
        name: 'update_prd',
        description:
          'Write the authoritative PRD of a prototype route. The PRD is the single source of truth for business logic; the canvas HTML is only its visual rendering. For any interaction change call update_prd first, then update_prototype for the same route — never the other way round, and never a visual-only edit without a matching PRD clause. Use the "sections" array for a full replacement, or "content" Markdown where each "## Title" starts a section. Authoring rules (see the prototype-prd-authoring skill): one clause per section with exactly one testable rule, an "锚点：" selector line when the clause governs canvas elements, enumerable states plus visible feedback and an acceptance line; richtext blocks that survive the editor round-trip are headings, lists, bold/italic/inline code, blockquote, fenced code, hr and evidence images — no tables, no raw HTML, no flat single-paragraph sections.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            route: { type: 'string', description: 'Route id. Defaults to the active route.' },
            sections: {
              type: 'array',
              description: 'Full replacement list of PRD sections; at most 500.',
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  id: { type: 'string', description: 'Stable section id.' },
                  title: { type: 'string', description: 'Section title, rendered as the card heading.' },
                  body: { type: 'string', description: 'Section body: the rule, state machine or acceptance criteria.' },
                  anchors: { type: 'array', items: { type: 'string' }, description: 'CSS selectors or element ids this clause governs.' },
                },
                required: ['id', 'title', 'body'],
              },
            },
            content: { type: 'string', description: 'Markdown PRD; each "## Title" line starts a section, an optional "锚点：a, b" line sets anchors.' },
          },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            required: ['ok', 'routeId', 'sectionCount', 'revision'],
            properties: {
              ok: { type: 'boolean' },
              routeId: { type: 'string' },
              sectionCount: { type: 'number' },
              revision: { type: 'number' },
            },
          },
          render: (_args, value) =>
            [{ type: 'text', text: `PRD of route "${value.routeId}" updated: ${value.sectionCount} section(s), revision ${value.revision}. Next step: call update_prototype for the same route.` }],
          presentationMeta: (_args, value) => ({ kind: 'update_prd', routeId: value.routeId }),
        },
        isConcurrencySafe: () => false,
        execute: async (args, exec) => {
          exec.signal.throwIfAborted()
          const paths = await pathsForAgent(scope, exec)
          const saved = await serializeWrite(async () => {
            const document = await readDocument(paths)
            const wanted = typeof args.route === 'string' && args.route !== '' ? args.route : document.activeRouteId
            const route = document.routes.find((item) => item.id === wanted)
            if (route === undefined) throw invalid(`route not found: ${wanted}`)
            route.prd = Array.isArray(args.sections)
              ? validatePrd(args.sections)
              : parsePrdMarkdown(requireString(args.content, 'content', 200000))
            document.activeRouteId = route.id
            const result = await persistDocument(document, document.revision, paths)
            return { ok: true, routeId: route.id, sectionCount: route.prd.length, revision: result.revision }
          })
          return saved
        },
      })
      return () => dispose()
    }, 'prototype-workbench: update_prd tool')

    scope.effect(() => {
      const dispose = tools.register({
        name: 'update_prototype',
        description:
          'Write the canvas HTML of a prototype route. Always run update_prd first for the same change: the PRD carries the rule, this HTML only renders it. Pass "html" as the complete document, or "html_fragment" with "selector" ("body" or "#elementId") to replace just that element\'s inner HTML.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            route: { type: 'string', description: 'Route id. Defaults to the active route.' },
            html: { type: 'string', description: 'Complete <!doctype html> document for the route canvas.' },
            html_fragment: { type: 'string', description: 'Inner HTML replacement for the element named by selector.' },
            selector: { type: 'string', description: '"body" or "#elementId"; required when html_fragment is used.' },
          },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            required: ['ok', 'routeId', 'length', 'revision'],
            properties: {
              ok: { type: 'boolean' },
              routeId: { type: 'string' },
              length: { type: 'number' },
              revision: { type: 'number' },
            },
          },
          render: (_args, value) => [{ type: 'text', text: `route "${value.routeId}" HTML updated (${value.length} chars), revision ${value.revision}. PRD and canvas are now in sync.` }],
          presentationMeta: (_args, value) => ({ kind: 'update_prototype', routeId: value.routeId }),
        },
        isConcurrencySafe: () => false,
        execute: async (args, exec) => {
          exec.signal.throwIfAborted()
          const paths = await pathsForAgent(scope, exec)
          const result = await serializeWrite(async () => {
            const document = await readDocument(paths)
            const wanted = typeof args.route === 'string' && args.route !== '' ? args.route : document.activeRouteId
            const route = document.routes.find((item) => item.id === wanted)
            if (route === undefined) throw invalid(`route not found: ${wanted}`)
            route.html = nextRouteHtml(route.html, args)
            document.activeRouteId = route.id
            const saved = await persistDocument(document, document.revision, paths)
            return { ok: true, routeId: route.id, length: route.html.length, revision: saved.revision }
          })
          return result
        },
      })
      return () => dispose()
    }, 'prototype-workbench: update_prototype tool')

    scope.effect(() => {
      const dispose = tools.register({
        name: 'get_prototype_context',
        description:
          'Read the current prototype before editing it instead of guessing: returns the route list, the active route viewport, its complete HTML and its PRD as Markdown. Call it before update_prd / update_prototype when you do not already know the exact current content.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            route: { type: 'string', description: 'Route id. Defaults to the active route.' },
            includeHtml: { type: 'boolean', description: 'Include the full route HTML. Defaults to true.' },
          },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            required: ['routeId', 'path', 'width', 'height', 'prd', 'routes'],
            properties: {
              routeId: { type: 'string' },
              path: { type: 'string' },
              width: { type: 'number' },
              height: { type: 'number' },
              prd: { type: 'string' },
              html: { type: 'string' },
              routes: { type: 'array', items: { type: 'object', additionalProperties: true } },
            },
          },
          render: (_args, value) => [
            {
              type: 'text',
              text: [
                `route: ${value.routeId} (${value.path}) ${value.width}x${value.height}`,
                '',
                '## Routes',
                ...value.routes.map((route) => `- ${route.id} — ${route.name} — ${route.path}`),
                '',
                '## PRD',
                value.prd,
                '',
                '## HTML',
                value.html ?? '(omitted)',
              ].join('\n'),
            },
          ],
        },
        isConcurrencySafe: () => true,
        execute: async (args, exec) => {
          exec.signal.throwIfAborted()
          const document = await readDocument(await pathsForAgent(scope, exec))
          const wanted = typeof args.route === 'string' && args.route !== '' ? args.route : document.activeRouteId
          const route = document.routes.find((item) => item.id === wanted)
          if (route === undefined) throw invalid(`route not found: ${wanted}`)
          return {
            routeId: route.id,
            path: route.path,
            width: route.width,
            height: route.height,
            prd: prdToMarkdown(route.prd),
            ...(args.includeHtml === false ? {} : { html: route.html }),
            routes: document.routes.map((item) => ({ id: item.id, name: item.name, path: item.path, ...(item.parentRouteId ? { parentRouteId: item.parentRouteId } : {}) })),
          }
        },
      })
      return () => dispose()
    }, 'prototype-workbench: get_prototype_context tool')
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

    /**
     * Hand the shell off to the platform file manager and report whether it
     * really opened. `explorer.exe` stays resident and exits with code 1 even
     * when the window opened, so only spawn-level failures count as "not
     * revealed"; a short probe window bounds the wait either way.
     */
    const REVEAL_PROBE_MS = 800

    /**
     * @param {string} targetPath - file to select or directory to open.
     * @param {'file' | 'directory'} kind - how the platform should surface it.
     * @returns {Promise<{ revealed: boolean, reason?: string }>} launch outcome.
     */
    const revealInFileManager = (targetPath, kind) =>
      new Promise((resolve) => {
        let settled = false
        let timer = null
        const finish = (result) => {
          if (settled) return
          settled = true
          if (timer !== null) clearTimeout(timer)
          resolve(result)
        }
        timer = setTimeout(() => finish({ revealed: true }), REVEAL_PROBE_MS)
        const onExit = (error) => {
          const code = error === null || error === undefined ? null : error.code
          if (code === 'ENOENT') {
            finish({ revealed: false, reason: 'file manager command not found on this host' })
            return
          }
          if (code === 'EACCES' || code === 'EPERM') {
            finish({ revealed: false, reason: 'the file manager was blocked by host policy' })
            return
          }
          // A non-zero exit (explorer.exe always exits 1) is not a failure of
          // the launch itself; the probe timer settles the request as opened.
        }
        let child
        try {
          if (process.platform === 'win32') {
            child = execFile('explorer.exe', kind === 'directory' ? [targetPath] : ['/select,' + targetPath], { windowsHide: true }, onExit)
          } else if (process.platform === 'darwin') {
            child = execFile('open', kind === 'directory' ? [targetPath] : ['-R', targetPath], { windowsHide: true }, onExit)
          } else {
            // No portable "select this file" verb on Linux: open its folder.
            child = execFile('xdg-open', [kind === 'directory' ? targetPath : dirname(targetPath)], { windowsHide: true }, onExit)
          }
        } catch (error) {
          finish({ revealed: false, reason: error instanceof Error ? error.message : String(error) })
          return
        }
        // Never keep the request (or the host process) alive on the child.
        child.on?.('error', onExit)
        child.unref?.()
      })

    /**
     * `POST /api/reveal` — resolve the workspace document (or its evidence
     * folder) and hand it to the file manager. `ok` means the path resolved;
     * `revealed` means the window really opened, and the browser half turns a
     * `false` into "copy the path instead".
     * @param {import('node:http').IncomingMessage} request - inbound request.
     * @param {import('node:http').ServerResponse} response - outbound response.
     * @param {URL} url - parsed request URL (session fallback).
     */
    const handleReveal = async (request, response, url) => {
      if (request.method !== 'POST') {
        sendJson(response, 405, { error: 'method not allowed' })
        return
      }
      const raw = (await readBody(request)).trim()
      const payload = raw === '' ? {} : JSON.parse(raw)
      const bodySession = typeof payload?.sessionId === 'string' ? payload.sessionId : ''
      const sessionId = bodySession !== '' ? bodySession : url.searchParams.get('sessionId')
      const paths = workspacePaths(workspaceRootForSession(scope, sessionId))
      const target = payload?.target === 'evidence' ? 'evidence' : 'state'
      const targetPath = target === 'evidence' ? join(paths.dir, 'evidence') : paths.file
      // The evidence folder may not exist before the first region screenshot.
      if (target === 'evidence') await mkdir(targetPath, { recursive: true })
      const outcome = await revealInFileManager(targetPath, target === 'evidence' ? 'directory' : 'file')
      sendJson(response, 200, {
        ok: true,
        path: targetPath,
        target,
        revealed: outcome.revealed === true,
        ...(outcome.reason === undefined ? {} : { reason: outcome.reason }),
      })
    }

    /**
     * Bundled third-party assets (Quill editor, Turndown serializer). Served from
     * this plugin's own prefix so the browser half can run a real rich-text
     * editor with no build step and no network access.
     */
    const VENDOR = new Map([
      ['quill.js', 'application/javascript; charset=utf-8'],
      ['quill.snow.css', 'text/css; charset=utf-8'],
      ['turndown.js', 'application/javascript; charset=utf-8'],
    ])

    scope.effect(
      () =>
        webServer.register({
          kind: 'prefix',
          path: `${PREFIX}/vendor`,
          handler: async (request, response) => {
            const url = new URL(request.url ?? '/', 'http://localhost')
            const file = url.pathname.startsWith(`${PREFIX}/vendor/`) ? url.pathname.slice(`${PREFIX}/vendor/`.length) : ''
            const type = VENDOR.get(file)
            if (type === undefined) {
              response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
              response.end('not found')
              return
            }
            try {
              const body = await readFile(new URL(`./vendor/${file}`, import.meta.url))
              response.writeHead(200, {
                'content-type': type,
                'content-length': String(body.byteLength),
                'cache-control': 'public, max-age=86400',
              })
              response.end(body)
            } catch {
              response.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' })
              response.end('vendor asset unavailable')
            }
          },
        }),
      'prototype-workbench: vendor assets',
    )

    /**
     * Region snapshots live next to the document and are served back from this
     * prefix, so a PRD clause can reference one with plain Markdown image syntax
     * (`![…](/prototype-workbench/evidence/xxx.png?sessionId=…)`). Keeping them
     * as files matters: a PNG of a prototype region must never land in state.json.
     */
    const EVIDENCE_FILE = /^[a-z0-9]{6,64}\.png$/

    scope.effect(
      () =>
        webServer.register({
          kind: 'prefix',
          path: `${PREFIX}/evidence`,
          handler: async (request, response) => {
            const url = new URL(request.url ?? '/', 'http://localhost')
            const name = url.pathname.startsWith(`${PREFIX}/evidence/`) ? url.pathname.slice(`${PREFIX}/evidence/`.length) : ''
            const sessionId = url.searchParams.get('sessionId')
            if (request.method !== 'GET' || !EVIDENCE_FILE.test(name)) {
              response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
              response.end('not found')
              return
            }
            try {
              const paths = workspacePaths(workspaceRootForSession(scope, sessionId))
              const body = await readFile(join(paths.dir, 'evidence', name))
              response.writeHead(200, {
                'content-type': 'image/png',
                'content-length': String(body.byteLength),
                'cache-control': 'private, max-age=300',
              })
              response.end(body)
            } catch {
              response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
              response.end('not found')
            }
          },
        }),
      'prototype-workbench: region snapshots',
    )

    /**
     * `POST /api/reveal` gets its own prefix registration because it is the one
     * API that touches the desktop; mounting it before `/api` also means prefix
     * dispatch resolves the more specific path first on any host. The `/api`
     * dispatcher below routes the same path to the same handler as a fallback,
     * so the behaviour never depends on registration order.
     */
    scope.effect(
      () =>
        webServer.register({
          kind: 'prefix',
          path: `${PREFIX}/api/reveal`,
          handler: async (request, response) => {
            const url = new URL(request.url ?? '/', 'http://localhost')
            if (url.pathname !== `${PREFIX}/api/reveal`) {
              sendJson(response, 404, { error: 'not found' })
              return
            }
            try {
              await handleReveal(request, response, url)
            } catch (error) {
              const status = typeof error === 'object' && error !== null && Number.isInteger(error.statusCode) ? error.statusCode : error instanceof SyntaxError ? 400 : 500
              sendJson(response, status, { error: error instanceof Error ? error.message : String(error) })
            }
          },
        }),
      'prototype-workbench: reveal in file manager',
    )

    scope.effect(
      () =>
        webServer.register({
          kind: 'prefix',
          path: `${PREFIX}/api`,
          handler: async (request, response) => {
            const url = new URL(request.url ?? '/', 'http://localhost')
            const path = url.pathname
            const sessionId = url.searchParams.get('sessionId')
            const paths = workspacePaths(workspaceRootForSession(scope, sessionId))
            try {
              if (path === `${PREFIX}/api/state`) {
                if (request.method === 'GET') {
                  sendJson(response, 200, await readDocument(paths))
                  return
                }
                if (request.method === 'PUT' || request.method === 'POST') {
                  const body = await readBody(request)
                  const payload = JSON.parse(body)
                  const bodyPaths = typeof payload?.sessionId === 'string'
                    ? workspacePaths(workspaceRootForSession(scope, payload.sessionId))
                    : paths
                  sendJson(response, 200, await writeDocument(payload, bodyPaths))
                  return
                }
                sendJson(response, 405, { error: 'method not allowed' })
                return
              }
              if (path === `${PREFIX}/api/action`) {
                if (request.method !== 'POST') {
                  sendJson(response, 405, { error: 'method not allowed' })
                  return
                }
                const body = await readBody(request)
                const payload = JSON.parse(body)
                const action = requireString(payload.action, 'action', 40)
                const actionPaths = typeof payload.sessionId === 'string'
                  ? workspacePaths(workspaceRootForSession(scope, payload.sessionId))
                  : paths
                const result = await applyAction(action, payload, ctx.get('attachments'), actionPaths)
                sendJson(response, 200, result)
                return
              }
              if (path === `${PREFIX}/api/reveal`) {
                // Kept here as well so a host that dispatches `/api` before the
                // more specific prefix still reveals instead of answering 404.
                await handleReveal(request, response, url)
                return
              }
              if (path === `${PREFIX}/api/evidence`) {
                if (request.method !== 'POST') {
                  sendJson(response, 405, { error: 'method not allowed' })
                  return
                }
                const payload = JSON.parse(await readBody(request))
                const dataUrl = requireString(payload?.dataUrl, 'dataUrl', 24 * 1024 * 1024)
                const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl)
                if (match === null) {
                  sendJson(response, 400, { error: 'dataUrl must be a base64 PNG' })
                  return
                }
                const bytes = Buffer.from(match[1], 'base64')
                if (bytes.byteLength === 0 || bytes.byteLength > 16 * 1024 * 1024) {
                  sendJson(response, 400, { error: 'evidence image is empty or too large (max 16MB)' })
                  return
                }
                const evidenceDir = join(paths.dir, 'evidence')
                await mkdir(evidenceDir, { recursive: true })
                const name = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.png`
                await writeFile(join(evidenceDir, name), bytes)
                sendJson(response, 200, {
                  ok: true,
                  name,
                  bytes: bytes.byteLength,
                  url: `${PREFIX}/evidence/${name}`,
                })
                return
              }
              if (path === `${PREFIX}/api/health`) {
                sendJson(response, 200, {
                  ok: true,
                  name: NAME,
                  dataDir: paths.dir,
                  workspaceRoot: workspaceRootForSession(scope, sessionId),
                  legacyDir: dataDir(),
                })
                return
              }
              sendJson(response, 404, { error: 'not found' })
            } catch (error) {
              const status = typeof error === 'object' && error !== null && Number.isInteger(error.statusCode) ? error.statusCode : error instanceof SyntaxError ? 400 : 500
              sendJson(response, status, { error: error instanceof Error ? error.message : String(error) })
            }
          },
        }),
      'prototype-workbench: api routes',
    )
  })
}

/** ‖ The single-source-of-truth contract the agent must follow for prototypes. */
const PROMPT_POLICY = `## Prototype workbench: PRD is the single source of truth

The PRD of a route is the only authoritative description of its business logic. The canvas HTML is merely the visual rendering of that PRD; it is never the source of truth.

- Every prototype change must trace back to a PRD clause. If no clause covers it, write one first.
- Every interaction the PRD describes must exist in the canvas HTML. If the PRD states a state, feedback or validation rule, the HTML must show it.
- When a user asks to change an interaction, a flow, a state or a validation rule (not purely cosmetic pixels), make the change as a pair:
  1. call \`update_prd\` to add or revise the governing clause;
  2. then call \`update_prototype\` to make the canvas match it.
  Two steps, never split, never reversed. A visual-only edit of behaviour is a defect.
- When a canvas element is selected, the user message carries its selector/id/data attributes plus the matching PRD clause: treat that clause as the requirement you are editing, and keep the two in sync.
- If you do not know the current content, call \`get_prototype_context\` instead of guessing.

### How to write a PRD clause (rich text, not flat prose)

Load the \`prototype-prd-authoring\` skill before authoring or reviewing PRD content; these are its hard rules:

- One clause = one testable rule. A section that is a single \`##\` heading followed by a wall of text is a defect: split it until each section has exactly one rule.
- A usable section carries: \`锚点：<css selectors>\` on its first line (so canvas selection can find it), an enumerable set of states (normal / loading / empty / error / no-permission …), the trigger, the visible feedback for each state, and an acceptance line ("how does QA prove this is right").
- Use the rich-text blocks the editor round-trips: \`##\` sections, \`###\` subheads inside a section, \`-\` / \`1.\` lists, \`**bold**\`, inline \`code\`, \`> quote\` for constraints, fenced code for payloads/state machines, \`---\`, and \`![caption](/prototype-workbench/evidence/<name>.png)\` for region screenshots.
- Never use tables (they do not survive the HTML↔Markdown round-trip), raw HTML, task lists, footnotes, or \`####\` as structure.
- Keep sections under ~800 characters and the whole PRD under 20,000; a section body that is inexplicably huge (tens of thousands of characters, runs of backslashes) means the data was double-escaped — report it, do not render it.
- Do not keep stable section ids when editing in place, do not reorder sections for cosmetics, and never rewrite the document periodically without a content change (each write bumps \`revision\`).

### What a route PRD must cover

Documenting element styles alone is not a PRD. Every route PRD must cover ten families, and five of them are mandatory regardless of which template the team uses: **business scenario** (who, when, why, frequency, explicit non-goals), **navigation and flow** (entry source with params, exits, back behaviour and state retention), **events and states** (per element: trigger → in-progress → success → failure, plus page-level states normal/loading/empty/partial-failure/no-permission/offline/read-only), **data and validation** (field source, format, rule, verbatim error copy), and **acceptance criteria** (each line judgeable by QA). Also expected, trimmed when not applicable: page structure with rationale, exceptions and edge cases (slow request, double submit, extremes, privilege boundary), telemetry and metrics, non-functional budgets, and an open-questions section that admits what is undecided. The canonical layout lives in \`templates/prd-template.md\`; a team may replace that template, but those five families must survive the swap.`

/**
 * Inject the single-source-of-truth contract into every agent turn. The section
 * is static so the prompt prefix stays cache-stable; it is skipped when no agent
 * is attached (non-agent scopes).
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 */
function registerSystemPrompt(ctx) {
  ctx.inject(['systemPrompt'], (scope) => {
    const systemPrompt = scope.get('systemPrompt')
    if (systemPrompt === undefined || typeof systemPrompt.section !== 'function') return
    scope.effect(
      () =>
        systemPrompt.section({
          name: 'prototype-workbench:single-source',
          order: 8500,
          text: (context) => (context === undefined || context === null || context.agent === undefined ? '' : PROMPT_POLICY),
        }),
      'prototype-workbench: single source of truth policy',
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
  registerSystemPrompt(ctx)
  ctx.logger?.info?.('prototype-workbench: host half ready at %s', dataDir())
}

/** Internals exercised by `test/workbench.test.js`. */
export const internals = {
  DATA_SUBDIR,
  workspacePaths,
  prdToMarkdown,
  parsePrdMarkdown,
  replaceElementInner,
  nextRouteHtml,
  PROMPT_POLICY,
}
