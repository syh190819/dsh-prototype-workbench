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
import { AsyncLocalStorage } from 'node:async_hooks'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile, access } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Stable identifier shared with the browser half. */
const NAME = 'dsh-prototype-workbench'
/** URL prefix owned by this plugin. */
const PREFIX = '/prototype-workbench'

/**
 * Folder owned by this plugin *inside each workspace*. The path is fixed,
 * relative and visible (no leading dot) on purpose: people open it in the file
 * manager, so `prototype/` must be a normal folder, and every workspace carries
 * its own document instead of bleeding state into its neighbours.
 */
const DATA_SUBDIR = 'prototype'
/** Previous hidden folder name, still migrated on first read. */
const OLD_DATA_SUBDIR = '.prototype-workbench'
/** Where a migrated hidden folder is parked (kept for rollback, never deleted). */
const MIGRATED_DATA_SUBDIR = '.prototype-workbench.migrated'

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
 * Layout of a workspace's workbench folder. `index.json` carries metadata only;
 * every route owns a readable `page.html` and `prd.md` under `pages/`, so the
 * folder can be browsed (and edited) without a JSON viewer.
 *
 * @param {string | null | undefined} root - workspace root, when known.
 * @returns {{ dir: string, index: string, file: string, pages: string, evidence: string, legacy: string, marker: string, oldDir: string, retiredDir: string }} absolute paths.
 */
function workspacePaths(root) {
  const dir = typeof root === 'string' && root !== '' ? join(root, DATA_SUBDIR) : dataDir()
  const index = join(dir, 'index.json')
  const inWorkspace = typeof root === 'string' && root !== ''
  return {
    dir,
    index,
    // Legacy alias kept for callers that still think in terms of "the document file".
    file: index,
    pages: join(dir, 'pages'),
    evidence: join(dir, 'evidence'),
    legacy: join(dir, 'state.json'),
    marker: join(dir, 'migrated.json'),
    oldDir: inWorkspace ? join(root, OLD_DATA_SUBDIR) : dir,
    retiredDir: inWorkspace ? join(root, MIGRATED_DATA_SUBDIR) : dir,
  }
}

/** Backup name a migrated single-file document is renamed to (never deleted). */
const LEGACY_BACKUP = 'state.legacy.json'
/** Placeholder a route gets when its `page.html` disappeared from disk. */
const MISSING_PAGE_HTML = '<!doctype html><html><body></body></html>'
/** Characters a folder name may not keep verbatim across platforms. */
const DIR_SAFE = /[^\p{L}\p{N}._-]+/gu

/** @param {string} text @returns {string} short stable hash used to avoid folder collisions. */
function shortHash(text) {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(36).padStart(6, '0').slice(-6)
}

/**
 * A path segment that is safe on every platform but still recognisable.
 * Ids that need rewriting get a hash suffix so two ids can never collide.
 * @param {string} text - route id or folder segment.
 * @param {number} [max] - maximum kept characters.
 * @returns {string} filesystem-safe segment.
 */
function safeSegment(text, max = 40) {
  const raw = String(text)
  const cleaned = raw.replace(DIR_SAFE, '-').replace(/^[.\-_]+|[.\-_]+$/g, '')
  if (cleaned === '') return `r-${shortHash(raw)}`
  if (cleaned === raw && raw.length <= max) return cleaned
  const clipped = cleaned.slice(0, max).replace(/[.\-_]+$/g, '')
  return `${clipped === '' ? 'r' : clipped}-${shortHash(raw)}`
}

/**
 * Folder slug for a route path: no leading slash, non-alphanumerics collapsed to
 * `-`, lower case, at most 40 characters; the root path becomes `home`.
 * @param {string} [routePath] - route path such as `/checkout`.
 * @returns {string} slug.
 */
function slugForPath(routePath) {
  const raw = typeof routePath === 'string' ? routePath : ''
  const trimmed = raw.replace(/^\/+|\/+$/g, '')
  if (trimmed === '') return 'home'
  const slug = trimmed
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '')
  return slug === '' ? 'home' : slug
}

/**
 * `pages/<slug>-<routeId>` with a deterministic collision suffix.
 * @param {{ id: string, path?: string }} route - route metadata.
 * @param {Set<string>} taken - lower-cased names already used in this document.
 * @returns {string} folder name, not a path.
 */
function routeDirName(route, taken) {
  const base = `${slugForPath(route.path)}-${safeSegment(route.id, 40)}`
  let name = base
  let counter = 2
  while (taken.has(name.toLowerCase())) {
    name = `${base}-${counter}`
    counter += 1
  }
  taken.add(name.toLowerCase())
  return name
}

/**
 * Relative file locations for every route in one document. Used both when
 * writing and when rendering the "saved to …" hint of a tool result.
 * @param {Array<{ id: string, path?: string }>} routes - normalised routes.
 * @returns {Map<string, { dir: string, page: string, prd: string }>} route id → relative paths.
 */
function routeStorage(routes) {
  const taken = new Set()
  const storage = new Map()
  for (const route of routes) {
    const dir = `pages/${routeDirName(route, taken)}`
    storage.set(route.id, { dir, page: `${dir}/page.html`, prd: `${dir}/prd.md` })
  }
  return storage
}

/**
 * Resolve a stored relative path inside the workbench folder, rejecting
 * absolute paths and `..` segments so a hand-edited index.json cannot escape.
 * @param {string} baseDir - workbench folder.
 * @param {unknown} relative - forward-slash relative path from index.json.
 * @returns {string | null} absolute path, or null when unusable.
 */
function resolveInside(baseDir, relative) {
  if (typeof relative !== 'string' || relative === '' || relative.includes('\0')) return null
  const normalized = relative.replace(/\\/g, '/')
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return null
  const parts = normalized.split('/')
  if (parts.some((part) => part === '' || part === '.' || part === '..')) return null
  const root = resolve(baseDir)
  const absolute = resolve(root, ...parts)
  return absolute !== root && absolute.startsWith(root + sep) ? absolute : null
}

/** The document location used when no session/workspace can be resolved. */
function globalPaths() {
  return workspacePaths(null)
}

/**
 * Directory of the starter template bundled with the plugin. Unlike workspace
 * data this is read-only: it is shown when a workspace has no `prototype/`
 * folder yet, and copied into that folder on the first save.
 */
const TEMPLATE_DIR = resolve(fileURLToPath(new URL('./templates/prototype/', import.meta.url)))

/** @returns {{ dir: string, index: string, pages: string }} paths into the bundled template. */
function templatePaths() {
  return { dir: TEMPLATE_DIR, index: join(TEMPLATE_DIR, 'index.json'), pages: join(TEMPLATE_DIR, 'pages') }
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

/** Error text every fail-closed session path reports. */
const UNRESOLVED_WORKSPACE = 'workspace not resolved for this session'

/**
 * Resolve the workspace a request belongs to without ever guessing.
 *
 * A request that names a session must resolve to that session's workspace; when
 * it does not, there is no safe location to read or write and the caller answers
 * 409. Only a request that carries no session id at all (the legacy compatible
 * path) may read the install-wide folder, and that path is never writable.
 *
 * @param {{ get: (name: string) => any }} scope - Cordis scope with services.
 * @param {string | null | undefined} sessionId - session id from query or body.
 * @returns {{ paths: ReturnType<typeof workspacePaths> | null, sessionId: string, resolved: boolean, legacy: boolean, writable: boolean, root?: string }} where the request may act.
 */
function resolveRequestWorkspace(scope, sessionId) {
  const wanted = typeof sessionId === 'string' ? sessionId.trim() : ''
  if (wanted === '') {
    return { paths: globalPaths(), sessionId: '', resolved: false, legacy: true, writable: false }
  }
  const root = workspaceRootForSession(scope, wanted)
  if (typeof root !== 'string' || root === '') {
    return { paths: null, sessionId: wanted, resolved: false, legacy: false, writable: false }
  }
  return { paths: workspacePaths(root), sessionId: wanted, resolved: true, legacy: false, writable: true, root }
}

/**
 * Resolve the per-workspace document location for a running tool call.
 * @param {{ get: (name: string) => any }} scope - Cordis scope with services.
 * @param {{ agent?: unknown, signal?: AbortSignal }} exec - tool execution context.
 * @returns {Promise<{ root: string, dir: string, index: string, legacy: string, marker: string }>} where to read/write the document.
 */
async function pathsForAgent(scope, exec) {
  let root
  try {
    root = await scope.get('workingDirectory')?.ensure?.(exec.agent, exec.signal)
  } catch {
    root = undefined
  }
  if (typeof root === 'string' && root !== '') return workspacePaths(root)
  // A tool call always belongs to a session. Falling back to the install-wide
  // folder here would silently read (and later overwrite) another workspace's
  // document, so an unresolvable root is a hard error instead.
  const error = new Error(UNRESOLVED_WORKSPACE)
  error.statusCode = 409
  throw error
}

/** The empty document a fresh profile starts from. */
function emptyDocument() {
  return {
    version: 2,
    revision: 0,
    home: 'home',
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
    home:
      typeof input.home === 'string' && normalizedRoutes.some((route) => route.id === input.home)
        ? input.home
        : normalizedRoutes[0]?.id ?? 'home',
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

/** A PRD body above this length is treated as damaged (double-escaped) data. */
const OVERSIZED_BODY_LIMIT = 20000
/** How much of an oversized body is shown before the warning suffix. */
const OVERSIZED_BODY_KEEP = 2000

/**
 * Marker appended to a truncated body. It also identifies a body that must not
 * be written back: the full text only exists in `prd.md` on disk.
 * @param {number} chars - original body length.
 * @returns {string} human readable suffix.
 */
function oversizedNotice(chars) {
  return `…（本节 ${chars} 字符，疑似被重复转义；请勿直接编辑，先复制备份）`
}

/** Matches a body that was truncated for display. */
const OVERSIZED_NOTICE_PATTERN = /…（本节 \d+ 字符，疑似被重复转义；请勿直接编辑，先复制备份）$/

/**
 * Never hand a multi-hundred-kilobyte PRD body to the renderer: truncate it,
 * flag the section, and collect one warning per section for `/api/health`.
 * @param {object} document - normalised document read from disk.
 * @returns {object} the same document, possibly with truncated sections.
 */
function guardOversizedPrd(document) {
  const warnings = []
  for (const route of document.routes) {
    for (const [index, section] of route.prd.entries()) {
      if (typeof section.body !== 'string' || section.body.length <= OVERSIZED_BODY_LIMIT) continue
      const chars = section.body.length
      warnings.push({ code: 'prd-body-oversized', routeId: route.id, sectionId: section.id, index, chars })
      section.body = `${section.body.slice(0, OVERSIZED_BODY_KEEP)}${oversizedNotice(chars)}`
      section.oversized = true
    }
  }
  document.warnings = warnings
  return document
}

/**
 * Atomic text write: a reader sees either the previous file or the new one.
 * @param {string} file - absolute target path.
 * @param {string} contents - UTF-8 text.
 */
let temporaryCounter = 0
async function writeFileAtomic(file, contents) {
  await mkdir(dirname(file), { recursive: true })
  temporaryCounter += 1
  const temporary = `${file}.${process.pid}.${Date.now()}.${temporaryCounter}.tmp`
  await writeFile(temporary, contents, 'utf8')
  try {
    await rename(temporary, file)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {})
    throw error
  }
}

/** @param {string} message @returns {Error} a 500 error the HTTP layer forwards as `{ error }`. */
function storageError(message) {
  const error = new Error(message)
  error.statusCode = 500
  return error
}

/**
 * Metadata written to `index.json`. It never holds route HTML or PRD prose.
 * Evidence refs (attachment id + rectangle) are metadata rather than prose and
 * are kept here so moving to the file tree does not drop screenshots.
 * @param {object} document - normalised document.
 * @returns {object} JSON payload for `index.json`.
 */
function indexPayload(document) {
  const storage = routeStorage(document.routes)
  return {
    version: document.version ?? 2,
    revision: document.revision ?? 0,
    updatedAt: new Date().toISOString(),
    home: document.home ?? document.routes[0]?.id ?? 'home',
    activeRouteId: document.activeRouteId,
    activeTab: document.activeTab,
    annotations: document.annotations ?? [],
    routes: document.routes.map((route) => {
      const files = storage.get(route.id)
      const prdEvidence = (route.prd ?? [])
        .map((section, sectionIndex) => ({ section: sectionIndex, evidence: section.evidence }))
        .filter((row) => Array.isArray(row.evidence) && row.evidence.length > 0)
      return {
        id: route.id,
        name: route.name,
        path: route.path,
        ...(route.parentRouteId ? { parentRouteId: route.parentRouteId } : {}),
        width: route.width,
        height: route.height,
        dir: files.dir,
        files: { page: files.page, prd: files.prd },
        ...(prdEvidence.length > 0 ? { prdEvidence } : {}),
      }
    }),
  }
}

/**
 * Write the whole document as a readable file tree: one `page.html` and one
 * `prd.md` per route, then `index.json` last so a crash never leaves an index
 * pointing at files that were never written.
 * @param {object} document - normalised document (revision already decided).
 * @param {{ dir: string, index: string }} paths - workbench folder.
 * @returns {Promise<object>} the same document.
 */
/**
 * Structural fingerprint of a PRD body (bullets, headings, text volume). The
 * client refuses a save that loses most of it; this mirror exists so the host
 * can keep a copy of the previous file when a write still regresses it.
 * @param {string} markdown - document text.
 * @returns {{ bullets: number, headings: number, chars: number }} counts.
 */
function structureProfile(markdown) {
  const text = typeof markdown === 'string' ? markdown : ''
  const profile = { bullets: 0, headings: 0, chars: 0 }
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    if (/^\s*[-*+]\s+/.test(line)) profile.bullets += 1
    if (/^\s*#{2,4}\s+/.test(line)) profile.headings += 1
    profile.chars += line.trim().length
  }
  return profile
}

/**
 * Would writing `next` over `previous` destroy most of the document?
 * @param {string} previous - text on disk.
 * @param {string} next - text about to be written.
 * @returns {boolean} true when the new text lost a large share.
 */
function structureRegression(previous, next) {
  const a = structureProfile(previous)
  const b = structureProfile(next)
  return (
    (a.bullets >= 6 && b.bullets < Math.ceil(a.bullets * 0.6)) ||
    (a.headings >= 4 && b.headings < Math.ceil(a.headings * 0.6)) ||
    (a.chars >= 400 && b.chars < Math.ceil(a.chars * 0.5))
  )
}

/** `prd.md.bak-20261208-151700` next to the file it copies. */
function backupStamp() {
  const now = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  return (
    now.getFullYear() +
    pad(now.getMonth() + 1) +
    pad(now.getDate()) +
    '-' +
    pad(now.getHours()) +
    pad(now.getMinutes()) +
    pad(now.getSeconds())
  )
}

async function writeDocumentTree(document, paths) {
  const storage = routeStorage(document.routes)
  for (const route of document.routes) {
    const files = storage.get(route.id)
    const page = resolveInside(paths.dir, files.page)
    const prd = resolveInside(paths.dir, files.prd)
    if (page === null || prd === null) throw storageError(`workbench: unsafe route folder for "${route.id}"`)
    await writeFileAtomic(page, route.html)
    const nextPrd = `${prdToMarkdown(route.prd)}\n`
    // A save that guts the document must not be the only copy: keep the pre-image
    // beside it. The client asks for confirmation once, but a silent field bug
    // (the wipe this guard exists for) needs the data, not just an apology.
    try {
      const previousPrd = await readFile(prd, 'utf8')
      if (previousPrd !== nextPrd && structureRegression(previousPrd, nextPrd)) {
        await writeFileAtomic(`${prd}.bak-${backupStamp()}`, previousPrd)
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    await writeFileAtomic(prd, nextPrd)
  }
  await writeFileAtomic(paths.index, `${JSON.stringify(indexPayload(document), null, 2)}\n`)
  return document
}

/**
 * Read a legacy single file without swallowing a corruption: the caller decides
 * whether that is fatal.
 * @param {string} file - absolute `state.json` path.
 * @returns {Promise<unknown | undefined>} parsed value, or undefined when absent.
 */
async function readLegacyJson(file) {
  let raw
  try {
    raw = await readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return undefined
    throw error
  }
  try {
    return JSON.parse(raw)
  } catch (error) {
    throw storageError(
      `workbench: ${file} is not valid JSON (${error instanceof Error ? error.message : String(error)}). Fix or restore the file; it was left untouched.`,
    )
  }
}

/**
 * Rename a migrated `state.json` to `state.legacy.json` so it can be rolled
 * back. A pre-existing backup gets a timestamp rather than being overwritten.
 * @param {string} file - absolute path of the migrated single file.
 */
async function retireLegacyFile(file) {
  const backup = join(dirname(file), LEGACY_BACKUP)
  try {
    await rename(file, backup)
    return
  } catch (error) {
    if (error?.code === 'ENOENT') return
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  try {
    await rename(file, backup.replace(/\.json$/, `.${stamp}.json`))
  } catch {
    /* keep the original in place rather than losing it */
  }
}

/**
 * Adopt a single-file document found in this workspace: write the readable
 * tree, then retire the JSON source.
 * @param {object} document - normalised document.
 * @param {{ dir: string, index: string, legacy: string }} paths - workbench folder.
 * @returns {Promise<object>} the adopted document.
 */
async function adoptLegacyDocument(document, paths) {
  await writeDocumentTree(document, paths)
  await retireLegacyFile(paths.legacy)
  return document
}

/**
 * Import the install-wide starter document into a workspace, read only.
 * The source file is never renamed or edited: it predates per-workspace folders
 * and may still serve other workspaces. `prototype/migrated.json` records that
 * this workspace already imported it.
 * @param {{ dir: string, index: string, marker: string }} paths - target location.
 * @returns {Promise<object | null>} the imported document, or null when there is nothing to import.
 */
async function migrateLegacyDocument(paths) {
  if (paths.dir === dataDir()) return null
  if (await exists(paths.marker)) return null
  let legacy
  try {
    legacy = await readLegacyJson(statePath())
  } catch {
    // An unreadable install-wide document must not block a fresh workspace.
    return null
  }
  if (legacy === undefined) return null
  try {
    const document = normaliseDocument(legacy)
    await writeDocumentTree(document, paths)
    await writeFile(paths.marker, JSON.stringify({ source: statePath(), importedAt: new Date().toISOString() }, null, 2), 'utf8')
    return document
  } catch {
    return null
  }
}

/**
 * @param {string} file - path to probe.
 * @returns {Promise<boolean>} whether it exists.
 */
async function exists(file) {
  try {
    await access(file)
    return true
  } catch {
    return false
  }
}

/**
 * Park the hidden `.prototype-workbench/` folder after its content moved into the
 * visible `prototype/` folder. Renamed, never deleted; a second migration picks a
 * timestamped name instead of clobbering the first backup.
 * @param {{ oldDir: string, dir: string, retiredDir: string }} paths - workbench folder.
 */
async function retireWorkspaceDir(paths) {
  if (paths.oldDir === paths.dir || !(await exists(paths.oldDir))) return
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  for (const target of [paths.retiredDir, `${paths.retiredDir}.${stamp}`]) {
    if (await exists(target)) continue
    try {
      await rename(paths.oldDir, target)
      return
    } catch {
      // fall through to the timestamped target
    }
  }
}

/**
 * Adopt a hidden `.prototype-workbench/` folder: either a file tree written by an
 * earlier build of this feature, or a single `state.json`.
 * @param {{ dir: string, oldDir: string }} paths - workbench folder.
 * @returns {Promise<object | null>} the adopted document, or null when the folder holds neither.
 */
async function adoptHiddenFolder(paths) {
  const hiddenIndex = join(paths.oldDir, 'index.json')
  const hiddenState = join(paths.oldDir, 'state.json')
  let document = null
  try {
    if (await exists(hiddenIndex)) {
      document = await readDocumentFromIndex(JSON.parse(await readFile(hiddenIndex, 'utf8')), { ...paths, dir: paths.oldDir })
    } else if (await exists(hiddenState)) {
      document = normaliseDocument(JSON.parse(await readFile(hiddenState, 'utf8')))
    }
  } catch (error) {
    throw storageError(
      `workbench: cannot migrate ${paths.oldDir} (${error instanceof Error ? error.message : String(error)}). The folder was left untouched.`,
    )
  }
  if (document === null) return null
  await writeDocumentTree(document, paths)
  await retireWorkspaceDir(paths)
  return document
}

/**
 * Rebuild the in-memory document (the shape the browser half already consumes)
 * from `index.json` plus one file pair per route.
 * @param {object} index - parsed `index.json`.
 * @param {{ dir: string }} paths - workbench folder.
 * @returns {Promise<object>} normalised document.
 */
async function readDocumentFromIndex(index, paths) {
  const entries = Array.isArray(index?.routes)
    ? index.routes.filter((entry) => typeof entry === 'object' && entry !== null)
    : []
  const taken = new Set()
  const routes = []
  for (const [position, entry] of entries.entries()) {
    const id = typeof entry.id === 'string' && entry.id !== '' ? entry.id : `route-${position}`
    const files = typeof entry.files === 'object' && entry.files !== null ? entry.files : {}
    let page = resolveInside(paths.dir, files.page)
    let prd = resolveInside(paths.dir, files.prd)
    if (page === null || prd === null) {
      const derived = `pages/${routeDirName({ id, path: entry.path }, taken)}`
      page ??= resolveInside(paths.dir, `${derived}/page.html`)
      prd ??= resolveInside(paths.dir, `${derived}/prd.md`)
    }
    let html = MISSING_PAGE_HTML
    if (page !== null) {
      try {
        html = await readFile(page, 'utf8')
      } catch {
        /* a missing page is a placeholder, not a read failure */
      }
    }
    let sections = []
    if (prd !== null) {
      try {
        sections = parsePrdMarkdown(await readFile(prd, 'utf8'))
      } catch {
        /* a missing or hand-written prose file means "no sections yet" */
      }
    }
    const evidenceByIndex = new Map()
    if (Array.isArray(entry.prdEvidence)) {
      for (const row of entry.prdEvidence) {
        if (row !== null && typeof row === 'object' && Number.isInteger(row.section) && Array.isArray(row.evidence)) {
          evidenceByIndex.set(row.section, row.evidence)
        }
      }
    }
    const sectionIds = new Set()
    const restored = sections.map((section, sectionIndex) => {
      let sectionId = section.id
      while (sectionIds.has(sectionId)) sectionId = `${section.id}-${sectionIndex + 1}`
      sectionIds.add(sectionId)
      const evidence = evidenceByIndex.get(sectionIndex)
      return { ...section, id: sectionId, ...(evidence === undefined ? {} : { evidence }) }
    })
    routes.push({
      id,
      name: typeof entry.name === 'string' && entry.name !== '' ? entry.name : `页面 ${position + 1}`,
      path: typeof entry.path === 'string' ? entry.path : `/${position}`,
      ...(typeof entry.parentRouteId === 'string' && entry.parentRouteId !== '' ? { parentRouteId: entry.parentRouteId } : {}),
      width: Number(entry.width),
      height: Number(entry.height),
      html,
      prd: restored,
    })
  }
  return normaliseDocument({
    version: index?.version,
    revision: index?.revision,
    home: index?.home,
    activeRouteId: index?.activeRouteId,
    activeTab: index?.activeTab,
    annotations: index?.annotations,
    routes,
  })
}

/**
 * Read the bundled starter template as a normal document. It is never written
 * to; a save materialises a copy into the workspace's own `prototype/` folder.
 * @returns {Promise<object | null>} template document, or null when unavailable.
 */
async function readTemplateDocument() {
  let index
  try {
    index = JSON.parse(await readFile(join(TEMPLATE_DIR, 'index.json'), 'utf8'))
  } catch {
    return null
  }
  const document = await readDocumentFromIndex(index, templatePaths())
  // Marker for /api/health and tests; normaliseDocument drops it on write.
  document.isTemplate = true
  return document
}

/**
 * First read in a folder without `index.json`: adopt a legacy single file, or
 * claim the install-wide document.
 * @param {{ dir: string, index: string, legacy: string }} paths - workbench folder.
 * @returns {Promise<object>} the current document.
 */
async function bootstrapDocument(paths) {
  // Remember whether the workspace has its own folder before any migration
  // creates one: the starter template is only for the "nothing here yet" case.
  const folderExists = await exists(paths.dir)
  let legacy
  try {
    legacy = await readLegacyJson(paths.legacy)
  } catch (error) {
    // The install-wide directory may keep falling back to its single file; a
    // broken workspace file is reported instead of being replaced by an empty
    // document on the next write.
    if (paths.dir === dataDir()) legacy = undefined
    else throw error
  }
  if (legacy !== undefined) {
    const document = normaliseDocument(legacy)
    // The install-wide folder keeps its single file; a workspace adopts it in place.
    return paths.dir === dataDir() ? document : adoptLegacyDocument(document, paths)
  }
  if (paths.dir === dataDir()) return emptyDocument()
  // A hidden `.prototype-workbench/` folder from an earlier build moves into the
  // visible `prototype/` folder, then is parked for rollback.
  if (paths.oldDir !== paths.dir && (await exists(paths.oldDir))) {
    const adopted = await adoptHiddenFolder(paths)
    if (adopted !== null) return adopted
  }
  const migrated = await migrateLegacyDocument(paths)
  if (migrated !== null) return migrated
  if (!folderExists) return (await readTemplateDocument()) ?? emptyDocument()
  return emptyDocument()
}

/**
 * Read the workbench document, tolerating a first run.
 * A corrupt `index.json` is reported instead of being overwritten with an empty
 * document; a missing route file only degrades that route.
 * @param {{ dir: string, index: string, legacy: string }} [paths] - workspace document location.
 * @returns {Promise<object>} the current document.
 */
/**
 * Read `index.json` and its route files exactly as stored, without the display
 * guard, so a caller can recover an untouched section body before writing.
 * @param {{ dir: string, index: string }} paths - workbench folder.
 * @returns {Promise<object | null>} the document, or null when `index.json` is absent.
 */
async function readStoredDocument(paths) {
  let raw
  try {
    raw = await readFile(paths.index, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw storageError(`workbench: cannot read ${paths.index} (${error instanceof Error ? error.message : String(error)})`)
  }
  let index
  try {
    index = JSON.parse(raw)
  } catch (error) {
    throw storageError(
      `workbench: ${paths.index} is not valid JSON (${error instanceof Error ? error.message : String(error)}). Refusing to overwrite it; fix or restore the file.`,
    )
  }
  return readDocumentFromIndex(index, paths)
}

/**
 * Marks the async context of a queued write, so a read can tell whether it is
 * already running inside that write or needs the queue itself.
 */
const writeScope = new AsyncLocalStorage()

/**
 * Run a first-read migration inside the write queue, unless the current call
 * already runs inside a queued write: nesting would deadlock, and a read that
 * merely observes another write in progress must still queue (two migrations
 * writing the same page.html at once fail with EPERM on Windows).
 * @param {() => Promise<any>} operation - migration work.
 * @returns {Promise<any>} the operation result.
 */
function withMigration(operation) {
  return writeScope.getStore() === true ? operation() : serializeWrite(operation)
}

/**
 * Read the workbench document, tolerating a first run.
 * A corrupt `index.json` is reported instead of being overwritten with an empty
 * document; a missing route file only degrades that route. First-read migration
 * is serialized, and every body above the display limit is truncated with an
 * `oversized` flag plus a document warning instead of being handed to a renderer.
 * @param {{ dir: string, index: string, legacy: string }} [paths] - workspace document location.
 * @returns {Promise<object>} the current document.
 */
async function readDocument(paths = globalPaths()) {
  const stored = await readStoredDocument(paths)
  if (stored !== null) return guardOversizedPrd(stored)
  return withMigration(async () => {
    const again = await readStoredDocument(paths)
    if (again !== null) return guardOversizedPrd(again)
    return guardOversizedPrd(await bootstrapDocument(paths))
  })
}

let writeQueue = Promise.resolve()

/**
 * Serialize every persisted change so concurrent writers cannot interleave, and
 * advance the revision monotonically inside the queued operation.
 * First-read migrations use the same queue (see `withMigration`), so a write that
 * arrives while a migration runs waits for it instead of racing it.
 * @param {() => Promise<any>} operation - the write to run.
 * @returns {Promise<any>} the operation result.
 */
function serializeWrite(operation) {
  const run = () => writeScope.run(true, operation)
  const pending = writeQueue.then(run, run)
  writeQueue = pending.then(
    () => undefined,
    () => undefined,
  )
  return pending
}

/**
 * A section body that carries the display-truncation marker must never be
 * written back over the real file. When the section is still on disk under the
 * same route, index and title, restore its full text; otherwise refuse the write
 * instead of silently replacing tens of kilobytes with the 2 kB preview.
 * @param {object} document - normalised document about to be written.
 * @param {{ dir: string, index: string }} paths - workbench folder.
 */
async function restoreOversizedBodies(document, paths) {
  const truncated = (section) => typeof section.body === 'string' && OVERSIZED_NOTICE_PATTERN.test(section.body)
  if (!document.routes.some((route) => route.prd.some(truncated))) return
  const stored = await readStoredDocument(paths)
  for (const route of document.routes) {
    const previousRoute = stored?.routes.find((item) => item.id === route.id)
    for (const [index, section] of route.prd.entries()) {
      if (!truncated(section)) continue
      const previous = previousRoute?.prd[index]
      if (
        previous !== undefined &&
        previous.title === section.title &&
        typeof previous.body === 'string' &&
        previous.body.length > OVERSIZED_BODY_LIMIT
      ) {
        section.body = previous.body
        delete section.oversized
        continue
      }
      const error = new Error(
        `prd[${index}] "${section.title}" is truncated for display and cannot be written back. Re-send the full section text, or restore prd.md by hand.`,
      )
      error.statusCode = 409
      throw error
    }
  }
}

/**
 * Persist the whole workbench document as a file tree.
 * @param {unknown} value - untrusted document from the browser half.
 * @param {number} previousRevision - revision last seen, to stay monotonic.
 * @param {{ dir: string, index: string }} [paths] - workbench folder.
 * @returns {Promise<object>} the normalised document actually written.
 */
async function persistDocument(value, previousRevision = 0, paths = globalPaths()) {
  const document = normaliseDocument(value)
  document.revision = Math.max(document.revision, previousRevision) + 1
  await restoreOversizedBodies(document, paths)
  return writeDocumentTree(document, paths)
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
      const body = typeof section.body === 'string' ? section.body : ''
      const anchors = Array.isArray(section.anchors) && section.anchors.length > 0 ? section.anchors.join(', ') : ''
      // Anchors belong to the head of a clause, right under the heading. A body
      // that already declares an anchor line keeps its own line instead of
      // gaining a second copy.
      const declared = /(^|\n)\s*锚点\s*[：:]/.test(body)
      const head = anchors !== '' && !declared ? `锚点：${anchors}\n\n` : ''
      return `## ${section.title}\n${head}${body}`
    })
    .join('\n\n')
}

/**
 * Deterministic section id derived from the title, so the same `prd.md` read
 * twice yields the same ids (canvas anchors and selections stop drifting).
 * @param {string} title - section title.
 * @returns {string} `prd-` plus the first six hex characters of sha1(title).
 */
function sectionId(title) {
  return `prd-${createHash('sha1').update(String(title), 'utf8').digest('hex').slice(0, 6)}`
}

/**
 * Normalise a selector list coming from the browser or a model: trimmed,
 * de-duplicated, bounded, and never empty strings (an empty anchor would look
 * like a binding that links nowhere).
 * @param {unknown} input - candidate selector list.
 * @returns {string[]} clean selectors.
 */
function normaliseSelectors(input) {
  if (!Array.isArray(input)) throw invalid('selectors must be an array of CSS selector strings')
  const seen = new Set()
  const out = []
  for (const item of input) {
    if (typeof item !== 'string') throw invalid('selectors must be an array of CSS selector strings')
    const value = item.trim().slice(0, 200)
    if (value === '' || seen.has(value)) continue
    seen.add(value)
    out.push(value)
    if (out.length >= 20) break
  }
  return out
}

/**
 * Point one PRD section at a set of canvas selectors. This is the only writer
 * of `section.anchors`: the browser rail and the agent tool both land here, so
 * "bound in the UI" and "bound by the agent" cannot drift apart.
 * @param {object} document - workbench document (mutated in place).
 * @param {object} args - { route?, sectionId?, sectionTitle?, selectors?, mode? }.
 * @returns {{route: object, section: object, mode: string}} touched records.
 */
function applyLinkEdit(document, args) {
  const wantedRoute = typeof args.route === 'string' && args.route !== '' ? args.route : document.activeRouteId
  const route = document.routes.find((item) => item.id === wantedRoute)
  if (route === undefined) throw invalid(`route not found: ${wantedRoute}`)
  if (!Array.isArray(route.prd) || route.prd.length === 0) throw invalid(`route "${route.id}" has no PRD sections to bind`)
  const byId = typeof args.sectionId === 'string' && args.sectionId !== ''
  const byTitle = typeof args.sectionTitle === 'string' && args.sectionTitle !== ''
  if (!byId && !byTitle) throw invalid('sectionId or sectionTitle is required')
  const section = byId
    ? route.prd.find((item) => item.id === args.sectionId)
    : route.prd.find((item) => item.title === args.sectionTitle.trim())
  if (section === undefined) throw invalid(`section not found: ${byId ? args.sectionId : args.sectionTitle}`)
  const mode = args.mode === 'add' || args.mode === 'remove' || args.mode === 'clear' ? args.mode : 'set'
  const incoming = normaliseSelectors(args.selectors === undefined ? [] : args.selectors)
  const current = Array.isArray(section.anchors) ? section.anchors : []
  if (mode === 'clear') section.anchors = []
  else if (mode === 'set') section.anchors = incoming
  else if (mode === 'add') section.anchors = [...current, ...incoming.filter((item) => !current.includes(item))].slice(0, 20)
  else section.anchors = current.filter((item) => !incoming.includes(item))
  return { route, section, mode }
}

/** The binding table of one route, for get_prototype_context and /api/health. */
function linkSummary(route) {
  return (Array.isArray(route.prd) ? route.prd : []).map((section) => ({
    sectionId: section.id,
    title: section.title,
    selectors: Array.isArray(section.anchors) ? section.anchors.slice() : [],
  }))
}

/**
 * Parse a Markdown PRD document into sections. Every `## Title` starts a
 * section; an `锚点：a, b` line (normally the first line of a section) becomes `anchors`.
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
  const usedIds = new Set()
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
    const base = sectionId(mark.title)
    let id = base
    let suffix = 2
    while (usedIds.has(id)) {
      id = `${base}-${suffix}`
      suffix += 1
    }
    usedIds.add(id)
    sections.push({
      id,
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
 * Non-fatal authoring feedback for a freshly written PRD. Nothing here rejects
 * the write — the agent gets the notes in the tool result and fixes them in the
 * same turn. Each rule maps to one sentence of the shipped policy.
 * @param {Array<object>} sections - validated PRD sections.
 * @returns {string[]} human-readable warnings, empty when the document is fine.
 */
function prdAuthoringWarnings(sections) {
  const warnings = []
  const list = Array.isArray(sections) ? sections : []
  if (list.length > 0 && list.length < 5) {
    warnings.push(`只有 ${list.length} 章：模板的十类章节都应出现，不适用也要保留标题并写「无」或「/」。`)
  }
  for (const section of list) {
    const body = typeof section.body === 'string' ? section.body.trim() : ''
    if (body === '') {
      warnings.push(`「${section.title}」是空章节：不适用的正文写「无」或「/」。`)
      continue
    }
    const hasSubhead = /^#{3,4}[ \t]+\S/m.test(body)
    if (!hasSubhead && body.length > 400) {
      warnings.push(`「${section.title}」是一整段平铺文字（${body.length} 字）：用 ### 子节把规则拆开，像文档而不是散文。`)
    }
  }
  return warnings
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
    if (subagents === undefined || typeof subagents.startActivation !== 'function') {
      ctx.logger?.info?.('prototype-workbench: subagents service unavailable; delegate_to_specialist is not registered')
      return
    }

    scope.effect(() => {
      const dispose = tools.register({
        name: 'delegate_to_specialist',
        description:
          'Start a specialist child agent for a scoped task about the current prototype. The brief carries the active route viewport size, the first 12000 characters of the route HTML and the PRD section index (id, title, anchors); the child must call get_prototype_context itself when it needs the full HTML or the PRD prose. Returns the started activation name; the answer is delivered back to the calling agent.',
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
          'Write the authoritative PRD of a prototype route. The PRD is the single source of truth for business logic and is what developers implement from; the canvas HTML is only its visual rendering. For any interaction change call update_prd first, then update_prototype for the same route — never the other way round, and never a visual-only edit without a matching PRD clause. Use the "sections" array for a full replacement, or "content" Markdown where each "## Title" starts a chapter. Authoring rules (see the prototype-prd-authoring skill): "## " is a chapter, "### " a rule section and "#### " a finer point, numbered like a spec (## 4. 事件与状态 / ### 4.1 提交); every template chapter must be present and a chapter that does not apply gets the body 无 or / instead of being deleted; write implemented behaviour with verbatim copy, field names, endpoints, validation and refresh/back behaviour, and mark unbuilt parts 未实现 and undecided ones 待确认; put an "锚点：" line after the chapter heading when it governs canvas elements; richtext blocks that survive the editor round-trip are h2–h4 headings, lists, bold/italic/inline code, blockquote, fenced code, hr and evidence images — no tables, no raw HTML, no chapter that is one heading plus a single paragraph.',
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
            content: { type: 'string', description: 'Markdown PRD; each "## Title" line starts a chapter, "### "/"#### " nest rules inside it, an optional "锚点：a, b" line after the heading sets anchors. Include every template chapter, writing 无 or / when a chapter does not apply.' },
          },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            required: ['ok', 'routeId', 'sectionCount', 'revision', 'prdPath'],
            properties: {
              ok: { type: 'boolean' },
              routeId: { type: 'string' },
              sectionCount: { type: 'number' },
              revision: { type: 'number' },
              prdPath: { type: 'string', description: 'Markdown file that now stores this PRD, relative to the workbench folder.' },
              warnings: { type: 'array', items: { type: 'string' }, description: 'Non-fatal authoring notes (empty chapter, prose wall, missing chapters).' },
            },
          },
          render: (_args, value) =>
            [
              {
                type: 'text',
                text:
                  `PRD of route "${value.routeId}" updated: ${value.sectionCount} section(s), revision ${value.revision}. 已写入 ${value.prdPath}. Next step: call update_prototype for the same route.` +
                  (Array.isArray(value.warnings) && value.warnings.length > 0
                    ? `\n\n文档结构提醒（同一轮内修完）：\n- ${value.warnings.join('\n- ')}`
                    : ''),
              },
            ],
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
            route.prd = validatePrd(
              Array.isArray(args.sections)
                ? args.sections
                : parsePrdMarkdown(requireString(args.content, 'content', 200000)),
            )
            document.activeRouteId = route.id
            const result = await persistDocument(document, document.revision, paths)
            return {
              ok: true,
              routeId: route.id,
              sectionCount: route.prd.length,
              revision: result.revision,
              prdPath: routeStorage(result.routes).get(route.id).prd,
              warnings: prdAuthoringWarnings(route.prd),
            }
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
            required: ['ok', 'routeId', 'length', 'revision', 'pagePath'],
            properties: {
              ok: { type: 'boolean' },
              routeId: { type: 'string' },
              length: { type: 'number' },
              revision: { type: 'number' },
              pagePath: { type: 'string', description: 'HTML file that now stores this route canvas, relative to the workbench folder.' },
            },
          },
          render: (_args, value) => [
            {
              type: 'text',
              text: `route "${value.routeId}" HTML updated (${value.length} chars), revision ${value.revision}. 已写入 ${value.pagePath}. PRD and canvas are now in sync.`,
            },
          ],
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
            return {
              ok: true,
              routeId: route.id,
              length: route.html.length,
              revision: saved.revision,
              pagePath: routeStorage(saved.routes).get(route.id).page,
            }
          })
          return result
        },
      })
      return () => dispose()
    }, 'prototype-workbench: update_prototype tool')

    scope.effect(() => {
      const dispose = tools.register({
        name: 'prototype_link',
        description:
          'Bind or unbind a PRD section to canvas elements. This is the ONLY sanctioned way to change which elements a clause governs: it edits the section anchors (the "锚点：" line in prd.md) and nothing else, so a clause never drifts from the markup it describes. Use mode "set" (default) to replace the binding, "add"/"remove" to adjust one selector, "clear" to unbind. The user gets the same operation from the PRD rail, so both paths stay identical.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          required: ['selectors'],
          properties: {
            route: { type: 'string', description: 'Route id. Defaults to the active route.' },
            sectionId: { type: 'string', description: 'PRD section id (from get_prototype_context). Use with or instead of sectionTitle.' },
            sectionTitle: { type: 'string', description: 'PRD section title, when the id is not known.' },
            selectors: { type: 'array', items: { type: 'string' }, description: 'CSS selectors of the canvas elements this clause governs. Ids (#save) and classes (.toolbar) are preferred over long descendant chains.' },
            mode: { type: 'string', enum: ['set', 'add', 'remove', 'clear'], description: 'set (default) replaces, add/remove adjust one selector, clear unbinds everything.' },
          },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            required: ['ok', 'routeId', 'sectionId', 'sectionTitle', 'selectors', 'mode', 'revision', 'prdPath'],
            properties: {
              ok: { type: 'boolean' },
              routeId: { type: 'string' },
              sectionId: { type: 'string' },
              sectionTitle: { type: 'string' },
              selectors: { type: 'array', items: { type: 'string' } },
              mode: { type: 'string' },
              revision: { type: 'number' },
              prdPath: { type: 'string' },
            },
          },
          render: (_args, value) => [
            {
              type: 'text',
              text:
                value.selectors.length === 0
                  ? `section "${value.sectionTitle}" is now unbound (no selectors). 已写入 ${value.prdPath}.`
                  : `section "${value.sectionTitle}" now governs ${value.selectors.join(', ')} (${value.mode}). 已写入 ${value.prdPath}.`,
            },
          ],
          presentationMeta: (_args, value) => ({ kind: 'prototype_link', routeId: value.routeId }),
        },
        isConcurrencySafe: () => false,
        execute: async (args, exec) => {
          exec.signal.throwIfAborted()
          const paths = await pathsForAgent(scope, exec)
          return serializeWrite(async () => {
            const document = await readDocument(paths)
            const touched = applyLinkEdit(document, args)
            document.activeRouteId = touched.route.id
            const saved = await persistDocument(document, document.revision, paths)
            const storage = routeStorage(saved.routes).get(touched.route.id)
            return {
              ok: true,
              routeId: touched.route.id,
              sectionId: touched.section.id,
              sectionTitle: touched.section.title,
              selectors: touched.section.anchors.slice(),
              mode: touched.mode,
              revision: saved.revision,
              prdPath: storage === undefined ? null : storage.prd,
            }
          })
        },
      })
      return () => dispose()
    }, 'prototype-workbench: prototype_link tool')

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
            required: ['routeId', 'path', 'width', 'height', 'prd', 'routes', 'links'],
            properties: {
              routeId: { type: 'string' },
              path: { type: 'string' },
              width: { type: 'number' },
              height: { type: 'number' },
              prd: { type: 'string' },
              html: { type: 'string' },
              routes: { type: 'array', items: { type: 'object', additionalProperties: true } },
              links: { type: 'array', items: { type: 'object', additionalProperties: true } },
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
                '## Element bindings (PRD section → canvas selectors)',
                ...(value.links.length === 0
                  ? ['- none: no section is bound to an element yet']
                  : value.links.map((link) =>
                      link.selectors.length === 0
                        ? `- ${link.sectionId} ${link.title}: (unbound)`
                        : `- ${link.sectionId} ${link.title}: ${link.selectors.join(', ')}`,
                    )),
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
            links: linkSummary(route),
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
     * Same-origin gate shared by every route this plugin owns.
     *
     * `sec-fetch-site` is attached by the browser itself, so a cross-site form or
     * script cannot forge it; `same-origin` and `none` (typed URL, bookmark) pass.
     * A write additionally has to declare a JSON body: an HTML form can only send
     * urlencoded or multipart, so requiring JSON closes the classic cross-site
     * form POST without introducing a token, which would break the
     * `document.baseURI` request scheme the browser half relies on.
     * @param {import('node:http').IncomingMessage} request - inbound request.
     * @param {import('node:http').ServerResponse} response - outbound response.
     * @param {boolean} write - whether the handler mutates state.
     * @returns {boolean} true when the request may proceed.
     */
    const guardRequest = (request, response, write) => {
      const site = request.headers['sec-fetch-site']
      if (typeof site === 'string' && site !== '' && site !== 'same-origin' && site !== 'none') {
        sendJson(response, 403, { error: 'cross-site request rejected' })
        return false
      }
      if (write) {
        const type = request.headers['content-type']
        if (typeof type !== 'string' || !/^application\/json(?:\s*;|$)/i.test(type)) {
          sendJson(response, 415, { error: 'content-type must be application/json' })
          return false
        }
      }
      return true
    }

    /**
     * @param {import('node:http').IncomingMessage} request - inbound request.
     * @returns {boolean} whether the method mutates state.
     */
    const isWriteMethod = (request) => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(String(request.method ?? '').toUpperCase())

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
      if (!guardRequest(request, response, true)) return
      if (request.method !== 'POST') {
        sendJson(response, 405, { error: 'method not allowed' })
        return
      }
      const raw = (await readBody(request)).trim()
      const payload = raw === '' ? {} : JSON.parse(raw)
      const requestedTarget = payload?.target
      // An unknown target is a client bug: report it instead of quietly revealing
      // the state file (which used to hide mistakes behind a plausible folder).
      if (
        requestedTarget !== undefined &&
        requestedTarget !== null &&
        requestedTarget !== 'state' &&
        requestedTarget !== 'evidence'
      ) {
        sendJson(response, 400, { error: 'target must be "state" or "evidence"' })
        return
      }
      const bodySession = typeof payload?.sessionId === 'string' ? payload.sessionId : ''
      const target = resolveRequestWorkspace(scope, bodySession !== '' ? bodySession : url.searchParams.get('sessionId'))
      if (target.paths === null) {
        sendJson(response, 409, { error: UNRESOLVED_WORKSPACE })
        return
      }
      const kind = requestedTarget === 'evidence' ? 'evidence' : 'state'
      const targetPath = kind === 'evidence' ? join(target.paths.dir, 'evidence') : target.paths.index
      // The evidence folder does not exist until the first region screenshot.
      if (kind === 'evidence') await mkdir(targetPath, { recursive: true })
      const outcome = await revealInFileManager(targetPath, kind === 'evidence' ? 'directory' : 'file')
      sendJson(response, 200, {
        ok: true,
        path: targetPath,
        target: kind,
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
            if (!guardRequest(request, response, false)) return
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
     *
     * A snapshot belongs to exactly one workspace, so the owning session has to
     * be part of the request: without a session that resolves to a writable
     * workspace the file is not readable at all, not from the install-wide folder
     * and not from another session's folder.
     */
    const EVIDENCE_FILE = /^[a-z0-9]{6,64}\.png$/

    scope.effect(
      () =>
        webServer.register({
          kind: 'prefix',
          path: `${PREFIX}/evidence`,
          handler: async (request, response) => {
            if (!guardRequest(request, response, false)) return
            const url = new URL(request.url ?? '/', 'http://localhost')
            const name = url.pathname.startsWith(`${PREFIX}/evidence/`)
              ? url.pathname.slice(`${PREFIX}/evidence/`.length)
              : ''
            const target = resolveRequestWorkspace(scope, url.searchParams.get('sessionId'))
            if (request.method !== 'GET' || !EVIDENCE_FILE.test(name) || target.paths === null || !target.writable) {
              response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
              response.end('not found')
              return
            }
            try {
              const body = await readFile(join(target.paths.dir, 'evidence', name))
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
     * route that shells out; the `/api` handler above still falls back to it, so
     * either dispatch order works.
     */
    scope.effect(
      () =>
        webServer.register({
          kind: 'prefix',
          path: `${PREFIX}/api/reveal`,
          handler: async (request, response) => {
            const url = new URL(request.url ?? '/', 'http://localhost')
            await handleReveal(request, response, url)
          },
        }),
      'prototype-workbench: reveal route',
    )

    scope.effect(
      () =>
        webServer.register({
          kind: 'prefix',
          path: `${PREFIX}/api`,
          handler: async (request, response) => {
            if (!guardRequest(request, response, isWriteMethod(request))) return
            const url = new URL(request.url ?? '/', 'http://localhost')
            const path = url.pathname
            const querySession = url.searchParams.get('sessionId')
            try {
              if (path === `${PREFIX}/api/state`) {
                if (request.method === 'GET') {
                  const target = resolveRequestWorkspace(scope, querySession)
                  if (target.paths === null) {
                    sendJson(response, 409, { error: UNRESOLVED_WORKSPACE })
                    return
                  }
                  sendJson(response, 200, await readDocument(target.paths))
                  return
                }
                if (request.method === 'PUT' || request.method === 'POST') {
                  const payload = JSON.parse(await readBody(request))
                  const target = resolveRequestWorkspace(
                    scope,
                    typeof payload?.sessionId === 'string' ? payload.sessionId : querySession,
                  )
                  if (target.paths === null) {
                    sendJson(response, 409, { error: UNRESOLVED_WORKSPACE })
                    return
                  }
                  if (!target.writable) {
                    sendJson(response, 403, { error: 'writing requires a sessionId bound to a workspace' })
                    return
                  }
                  sendJson(response, 200, await writeDocument(payload, target.paths))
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
                const payload = JSON.parse(await readBody(request))
                const action = requireString(payload.action, 'action', 40)
                const target = resolveRequestWorkspace(
                  scope,
                  typeof payload.sessionId === 'string' ? payload.sessionId : querySession,
                )
                if (target.paths === null) {
                  sendJson(response, 409, { error: UNRESOLVED_WORKSPACE })
                  return
                }
                if (!target.writable) {
                  sendJson(response, 403, { error: 'writing requires a sessionId bound to a workspace' })
                  return
                }
                sendJson(response, 200, await applyAction(action, payload, ctx.get('attachments'), target.paths))
                return
              }
              if (path === `${PREFIX}/api/reveal`) {
                await handleReveal(request, response, url)
                return
              }
              if (path === `${PREFIX}/api/evidence`) {
                if (request.method !== 'POST') {
                  sendJson(response, 405, { error: 'method not allowed' })
                  return
                }
                const payload = JSON.parse(await readBody(request))
                const target = resolveRequestWorkspace(
                  scope,
                  typeof payload?.sessionId === 'string' && payload.sessionId !== '' ? payload.sessionId : querySession,
                )
                if (target.paths === null) {
                  sendJson(response, 409, { error: UNRESOLVED_WORKSPACE })
                  return
                }
                if (!target.writable) {
                  sendJson(response, 403, { error: 'writing requires a sessionId bound to a workspace' })
                  return
                }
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
                const evidenceDir = join(target.paths.dir, 'evidence')
                await mkdir(evidenceDir, { recursive: true })
                const name = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.png`
                await writeFile(join(evidenceDir, name), bytes)
                sendJson(response, 200, {
                  ok: true,
                  name,
                  bytes: bytes.byteLength,
                  sessionId: target.sessionId,
                  // The session that owns the workspace is part of the URL, so the
                  // browser half can paste it into a PRD image and the GET above
                  // resolves the same folder instead of 404ing.
                  url: `${PREFIX}/evidence/${name}?sessionId=${encodeURIComponent(target.sessionId)}`,
                })
                return
              }
              if (path === `${PREFIX}/api/link`) {
                if (request.method !== 'POST') {
                  sendJson(response, 405, { error: 'method not allowed' })
                  return
                }
                const payload = JSON.parse(await readBody(request))
                const target = resolveRequestWorkspace(
                  scope,
                  typeof payload?.sessionId === 'string' && payload.sessionId !== '' ? payload.sessionId : querySession,
                )
                if (target.paths === null) {
                  sendJson(response, 409, { error: UNRESOLVED_WORKSPACE })
                  return
                }
                if (!target.writable) {
                  sendJson(response, 403, { error: 'writing requires a sessionId bound to a workspace' })
                  return
                }
                const saved = await serializeWrite(async () => {
                  const document = await readDocument(target.paths)
                  const touched = applyLinkEdit(document, {
                    route: payload?.route,
                    sectionId: payload?.sectionId,
                    sectionTitle: payload?.sectionTitle,
                    selectors: payload?.selectors,
                    mode: payload?.mode,
                  })
                  document.activeRouteId = touched.route.id
                  const written = await persistDocument(document, document.revision, target.paths)
                  const storage = routeStorage(written.routes).get(touched.route.id)
                  return {
                    ok: true,
                    routeId: touched.route.id,
                    sectionId: touched.section.id,
                    sectionTitle: touched.section.title,
                    selectors: touched.section.anchors.slice(),
                    mode: touched.mode,
                    revision: written.revision,
                    prdPath: storage === undefined ? null : storage.prd,
                  }
                })
                sendJson(response, 200, saved)
                return
              }
              if (path === `${PREFIX}/api/paths`) {
                if (request.method !== 'POST') {
                  sendJson(response, 405, { error: 'method not allowed' })
                  return
                }
                const payload = JSON.parse(await readBody(request))
                const target = resolveRequestWorkspace(
                  scope,
                  typeof payload?.sessionId === 'string' && payload.sessionId !== '' ? payload.sessionId : querySession,
                )
                if (target.paths === null) {
                  sendJson(response, 409, { error: UNRESOLVED_WORKSPACE })
                  return
                }
                try {
                  const document = await readDocument(target.paths)
                  const routeId =
                    typeof payload?.routeId === 'string' && payload.routeId !== '' ? payload.routeId : document.activeRouteId
                  const route = document.routes.find((item) => item.id === routeId)
                  if (route === undefined) {
                    sendJson(response, 404, { error: `route not found: ${routeId}` })
                    return
                  }
                  const storage = routeStorage(document.routes).get(route.id)
                  sendJson(response, 200, {
                    ok: true,
                    routeId: route.id,
                    folder: storage === undefined ? null : resolveInside(target.paths.dir, storage.dir),
                    page: storage === undefined ? null : resolveInside(target.paths.dir, storage.page),
                    prd: storage === undefined ? null : resolveInside(target.paths.dir, storage.prd),
                    relative: storage === undefined ? null : storage.dir,
                  })
                } catch (error) {
                  sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) })
                }
                return
              }
              if (path === `${PREFIX}/api/health`) {
                if (request.method !== 'GET') {
                  sendJson(response, 405, { error: 'method not allowed' })
                  return
                }
                const target = resolveRequestWorkspace(scope, querySession)
                const base = {
                  ok: true,
                  name: NAME,
                  dataDir: target.paths === null ? null : target.paths.dir,
                  workspaceRoot: target.root ?? null,
                  sessionResolved: target.resolved,
                  legacyDir: dataDir(),
                  // Absolute paths: the browser half copies `layout.index` straight
                  // into the reveal fallback, so a relative name would be shown as the
                  // workspace path.
                  layout:
                    target.paths === null
                      ? null
                      : { index: target.paths.index, pages: target.paths.pages, evidence: join(target.paths.dir, 'evidence') },
                  warnings: [],
                  warningCount: 0,
                  template: false,
                }
                if (target.paths === null) {
                  sendJson(response, 200, { ...base, ok: false, error: UNRESOLVED_WORKSPACE })
                  return
                }
                try {
                  const document = await readDocument(target.paths)
                  const warnings = Array.isArray(document.warnings) ? document.warnings : []
                  sendJson(response, 200, {
                    ...base,
                    template: document.isTemplate === true,
                    warnings,
                    warningCount: warnings.length,
                  })
                } catch (error) {
                  sendJson(response, 200, {
                    ...base,
                    ok: false,
                    error: error instanceof Error ? error.message : String(error),
                  })
                }
                return
              }
              sendJson(response, 404, { error: 'not found' })
            } catch (error) {
              const status =
                typeof error === 'object' && error !== null && Number.isInteger(error.statusCode)
                  ? error.statusCode
                  : error instanceof SyntaxError
                    ? 400
                    : 500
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

### Document shape: chapter → section → rule

Load the \`prototype-prd-authoring\` skill before authoring or reviewing PRD content; these are its hard rules:

- \`##\` is a **chapter** (one of the ten families below), \`###\` is a **section** holding rules, \`####\` is one finer point (a field, an error message, an endpoint). Number them — \`## 4. 事件与状态\`, \`### 4.1 提交按钮\` — so a reviewer can cite "4.1" and the document reads like a spec rather than a pile of paragraphs.
- A chapter that is one \`##\` heading plus a wall of prose is a defect: give it \`###\` sections, each with trigger → states → visible feedback → acceptance ("how does QA prove this is right").
- **Every chapter of the template must appear, in order, even when nothing applies: write \`无\` or \`/\` as its body. Never drop a heading to mean "not applicable" — a missing chapter hides the question, an explicit \`无\` records the answer.**
- \`锚点：<css selectors>\` stays on the first line after the \`##\` heading when the chapter governs canvas elements, so canvas selection can find it.
- Use the rich-text blocks the editor round-trips: \`##\` / \`###\` / \`####\` headings, \`-\` / \`1.\` lists, \`**bold**\`, inline \`code\`, \`> quote\` for constraints, fenced code for payloads/state machines, \`---\`, and \`![caption](/prototype-workbench/evidence/<name>.png)\` for region screenshots.
- Never use tables (they do not survive the HTML↔Markdown round-trip), raw HTML, task lists, footnotes, or headings deeper than \`####\`.
- Keep a section under ~800 characters and the whole PRD under 20,000; a body that is inexplicably huge (tens of thousands of characters, runs of backslashes) means the data was double-escaped — report it, do not render it.

### Write what was actually built (developers implement from this document)

- The PRD records behaviour that exists or is explicitly agreed, not aspiration. For every interaction write the trigger, the in-flight state, success, failure, and the verbatim copy the user sees.
- Say where each value comes from (endpoint, route param, storage), the validation rule with its verbatim error text, and what survives refresh / back / retry.
- The prototype is front-end only, but the document is not: include the developer-facing contract — request/response shapes, status codes, permission rules, persistence. Mark what is not built as \`未实现\` and what is not decided as \`待确认\`; never present a guess as fact.
- Use the same names as the code: field names, route paths, tool names, selector ids.
- Keep sections under ~800 characters and the whole PRD under 20,000; a section body that is inexplicably huge (tens of thousands of characters, runs of backslashes) means the data was double-escaped — report it, do not render it.
- Section ids are derived from the section title (prd- plus the first six hex characters of sha1(title)) and stay stable across reads: keep an existing id when you edit a clause in place, and do not renumber or reorder sections for cosmetics. Never rewrite the document periodically without a content change (each write bumps revision).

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
  templatePaths,
  readTemplateDocument,
  routeStorage,
  readDocument,
  writeDocumentTree,
  prdToMarkdown,
  parsePrdMarkdown,
  replaceElementInner,
  nextRouteHtml,
  normaliseSelectors,
  applyLinkEdit,
  linkSummary,
  persistDocument,
  applyAction,
  PROMPT_POLICY,
  prdAuthoringWarnings,
}
