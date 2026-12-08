/**
 * Host-half HTTP and storage-boundary tests.
 *
 * The routes are exercised through their registered handlers with a fake
 * request/response pair, so no server is started. Everything runs against
 * temporary workspaces; the install-wide fallback lives in a temp DSH_HOME.
 */
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'

process.env.DSH_HOME = await mkdtemp(join(tmpdir(), 'pw-http-home-'))

const { apply, applyAction, internals } = await import('../index.js')

const PREFIX = '/prototype-workbench'
const roots = [process.env.DSH_HOME]

/** @returns {Promise<string>} a fresh temporary workspace root. */
async function makeRoot() {
  const root = await mkdtemp(join(tmpdir(), 'pw-http-ws-'))
  roots.push(root)
  return root
}

/** @param {string} root - workspace root. @returns {string} its metadata file. */
function indexPath(root) {
  return join(root, internals.DATA_SUBDIR, 'index.json')
}

/** Minimal Cordis stand-in, same shape as the one in workbench.test.js. */
function fakeContext(services) {
  const tools = new Map()
  const sections = []
  const routes = []
  const captured = { tools, sections, routes }
  const table = {
    tools: {
      register(definition) {
        tools.set(definition.name, definition)
        return () => tools.delete(definition.name)
      },
    },
    systemPrompt: { section(definition) { sections.push(definition); return () => {} } },
    webServer: {
      register(definition) {
        routes.push(definition)
        return () => {}
      },
    },
    attachments: { async saveImage() { throw new Error('not used') } },
    ...services,
  }
  const scopeFor = () => ({ get: (name) => table[name], effect: (fn) => fn() })
  const ctx = {
    get: (name) => table[name],
    effect: (fn) => fn(),
    inject: (_names, callback) => callback(scopeFor()),
    logger: { info() {} },
  }
  return { ctx, captured }
}

/** @param {Record<string, string>} workspaces - session id → workspace root. */
function sessionServices(workspaces) {
  return {
    workingDirectory: {
      async ensure() { return Object.values(workspaces)[0] },
      get() { return undefined },
    },
    sessions: {
      get(sessionId) {
        const root = workspaces[sessionId]
        return root === undefined ? undefined : { header: { cwd: root } }
      },
    },
  }
}

/** @param {Record<string, string>} workspaces - session id → workspace root. */
function routesFor(workspaces) {
  const { ctx, captured } = fakeContext(sessionServices(workspaces))
  apply(ctx)
  return (suffix) => captured.routes.find((route) => route.path === `${PREFIX}${suffix}`)
}

/** @param {object} options - method/url/headers/body. */
function fakeRequest({ method = 'GET', url = '/', headers = {}, body = '' } = {}) {
  const chunks = body === '' ? [] : [Buffer.from(body, 'utf8')]
  return {
    method,
    url,
    headers,
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk
    },
  }
}

function fakeResponse() {
  const state = { status: 0, headers: {}, body: '' }
  return {
    writeHead(status, headers) {
      state.status = status
      state.headers = headers ?? {}
    },
    end(chunk) {
      if (chunk !== undefined) state.body = chunk
    },
    state,
  }
}

/**
 * @param {object} route - a registered route definition.
 * @param {object} options - fake request options.
 * @returns {Promise<{ status: number, headers: Record<string, string>, body: any }>} the response.
 */
async function callRoute(route, options) {
  const response = fakeResponse()
  await route.handler(fakeRequest(options), response)
  return response.state
}

/** @param {{ body: any }} state - response state. @returns {any} parsed JSON body. */
function json(state) {
  return JSON.parse(String(state.body))
}

after(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true })
})

describe('HTTP exposure', () => {
  it('answers 409 for a session that does not resolve and writes nothing', async () => {
    const rootA = await makeRoot()
    const stateRoute = routesFor({ 's-a': rootA })('/api')
    const read = await callRoute(stateRoute, { url: `${PREFIX}/api/state?sessionId=stale` })
    assert.equal(read.status, 409)
    assert.equal(json(read).error, 'workspace not resolved for this session')

    const write = await callRoute(stateRoute, {
      method: 'POST',
      url: `${PREFIX}/api/state?sessionId=stale`,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ revision: 0, routes: [] }),
    })
    assert.equal(write.status, 409)
    await assert.rejects(() => readFile(join(rootA, internals.DATA_SUBDIR, 'index.json')))
    await assert.rejects(() => readFile(join(process.env.DSH_HOME, 'prototype-workbench', 'index.json')))
  })

  it('keeps the session-less legacy path read-only', async () => {
    const rootA = await makeRoot()
    const stateRoute = routesFor({ 's-a': rootA })('/api')
    const read = await callRoute(stateRoute, { url: `${PREFIX}/api/state` })
    assert.equal(read.status, 200)
    assert.equal(json(read).revision, 0)

    const write = await callRoute(stateRoute, {
      method: 'POST',
      url: `${PREFIX}/api/state`,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ revision: 0, routes: [] }),
    })
    assert.equal(write.status, 403)
    assert.match(json(write).error, /sessionId bound to a workspace/)
    await assert.rejects(() => readFile(join(process.env.DSH_HOME, 'prototype-workbench', 'index.json')))
  })

  it('rejects a cross-site request and requires JSON on writes', async () => {
    const rootA = await makeRoot()
    const find = routesFor({ 's-a': rootA })
    const crossSite = await callRoute(find('/api'), {
      url: `${PREFIX}/api/health?sessionId=s-a`,
      headers: { 'sec-fetch-site': 'cross-site' },
    })
    assert.equal(crossSite.status, 403)
    assert.equal(json(crossSite).error, 'cross-site request rejected')

    const sameOrigin = await callRoute(find('/api'), {
      url: `${PREFIX}/api/health?sessionId=s-a`,
      headers: { 'sec-fetch-site': 'same-origin' },
    })
    assert.equal(sameOrigin.status, 200)

    const formPost = await callRoute(find('/api'), {
      method: 'POST',
      url: `${PREFIX}/api/action?sessionId=s-a`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'action=apply',
    })
    assert.equal(formPost.status, 415)
    assert.equal(json(formPost).error, 'content-type must be application/json')
  })

  it('serves evidence only to the session that owns it', async () => {
    const rootA = await makeRoot()
    const rootB = await makeRoot()
    const find = routesFor({ 's-a': rootA, 's-b': rootB })
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

    const upload = await callRoute(find('/api'), {
      method: 'POST',
      url: `${PREFIX}/api/evidence?sessionId=s-a`,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        dataUrl: `data:image/png;base64,${png.toString('base64')}`,
        width: 100,
        height: 80,
        sessionId: 's-a',
      }),
    })
    assert.equal(upload.status, 200)
    const uploaded = json(upload)
    assert.equal(uploaded.url.includes('?sessionId=s-a'), true)
    assert.equal(uploaded.sessionId, 's-a')
    assert.equal(await readFile(join(rootA, internals.DATA_SUBDIR, 'evidence', uploaded.name)).then((body) => body.byteLength), png.byteLength)

    const own = await callRoute(find('/evidence'), { url: uploaded.url })
    assert.equal(own.status, 200)
    assert.equal(own.headers['content-type'], 'image/png')
    assert.equal(Buffer.compare(Buffer.from(own.body), png), 0)

    const foreign = await callRoute(find('/evidence'), { url: uploaded.url.replace('sessionId=s-a', 'sessionId=s-b') })
    assert.equal(foreign.status, 404)
    const anonymous = await callRoute(find('/evidence'), { url: uploaded.url.replace('?sessionId=s-a', '') })
    assert.equal(anonymous.status, 404)
  })

  it('reports ok:false when index.json cannot be read', async () => {
    const rootA = await makeRoot()
    const paths = internals.workspacePaths(rootA)
    await mkdir(paths.dir, { recursive: true })
    await writeFile(paths.index, '{oops', 'utf8')
    const health = await callRoute(routesFor({ 's-a': rootA })('/api'), { url: `${PREFIX}/api/health?sessionId=s-a` })
    assert.equal(health.status, 200)
    assert.equal(json(health).ok, false)
    assert.match(json(health).error, /is not valid JSON/)
    assert.equal(json(health).dataDir, paths.dir)
  })

  it('reports oversized PRD bodies as health warnings', async () => {
    const rootA = await makeRoot()
    const paths = internals.workspacePaths(rootA)
    await applyAction(
      'create-route',
      { routeId: 'big', name: '大节', prd: [{ id: 'big-1', title: '长节', body: 'x'.repeat(25_000) }] },
      undefined,
      paths,
    )
    const health = await callRoute(routesFor({ 's-a': rootA })('/api'), { url: `${PREFIX}/api/health?sessionId=s-a` })
    assert.equal(json(health).ok, true)
    assert.equal(json(health).warningCount, 1)
    assert.equal(json(health).warnings[0].code, 'prd-body-oversized')
    assert.equal(json(health).warnings[0].chars, 25_000)
  })

  it('rejects an unknown reveal target instead of normalising it', async () => {
    const rootA = await makeRoot()
    const reveal = await callRoute(routesFor({ 's-a': rootA })('/api/reveal'), {
      method: 'POST',
      url: `${PREFIX}/api/reveal?sessionId=s-a`,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ target: 'bogus' }),
    })
    assert.equal(reveal.status, 400)
    assert.equal(json(reveal).error, 'target must be "state" or "evidence"')
  })
})

describe('storage boundaries', () => {
  it('serializes the first read so a migration cannot run twice', async () => {
    const root = await makeRoot()
    const paths = internals.workspacePaths(root)
    await mkdir(paths.dir, { recursive: true })
    await writeFile(
      paths.legacy,
      JSON.stringify({
        version: 2,
        revision: 9,
        activeRouteId: 'old',
        activeTab: 'demo',
        routes: [{ id: 'old', name: '旧页面', path: '/', width: 1200, height: 800, html: '<!doctype html><html><body>old</body></html>', prd: [] }],
        annotations: [],
      }),
      'utf8',
    )

    const [first, second] = await Promise.all([internals.readDocument(paths), internals.readDocument(paths)])
    assert.equal(first.revision, 9)
    assert.equal(second.revision, 9)
    assert.equal(first.routes.length, 1)
    assert.equal(second.routes[0].id, 'old')

    const index = JSON.parse(await readFile(paths.index, 'utf8'))
    assert.equal(index.revision, 9)
    assert.equal(index.routes.length, 1)
    assert.equal(JSON.parse(await readFile(join(paths.dir, 'state.legacy.json'), 'utf8')).revision, 9)
    await assert.rejects(() => readFile(paths.legacy))
  })

  it('tool calls fail closed when the workspace root cannot be resolved', async () => {
    const { ctx, captured } = fakeContext(sessionServices({}))
    apply(ctx)
    const exec = { agent: { id: 'agent-x' }, signal: new AbortController().signal }
    await assert.rejects(
      () => captured.tools.get('update_prd').execute({ content: '## 标题\n\n正文' }, exec),
      /workspace not resolved for this session/,
    )
    await assert.rejects(() => readFile(join(process.env.DSH_HOME, 'prototype-workbench', 'index.json')))
  })
})

it('keeps a .bak copy when a write guts the PRD', async () => {
  const root = await makeRoot()
  const paths = internals.workspacePaths(root)
  const body = Array.from({ length: 8 }, (_v, i) => `- 步骤 ${i} 的说明文字`).join('\n')
  await applyAction(
    'create-route',
    { routeId: 'gut', name: '腰斩', prd: [{ id: 'p1', title: '流程', body }] },
    undefined,
    paths,
  )
  const index = JSON.parse(await readFile(join(paths.dir, 'index.json'), 'utf8'))
  const relative = index.routes.find((item) => item.id === 'gut').files.prd
  const prdFile = join(paths.dir, relative)
  assert.ok((await readFile(prdFile, 'utf8')).includes('步骤 7'))
  await applyAction('apply', { route: 'gut', prd: [{ id: 'p1', title: '流程', body: '只剩一行' }] }, undefined, paths)
  const files = await readdir(join(prdFile, '..'))
  assert.ok(
    files.some((name) => name.startsWith('prd.md.bak-')),
    'the pre-image must survive next to prd.md',
  )
})
