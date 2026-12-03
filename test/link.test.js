import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { internals } from '../index.js'

const { applyLinkEdit, applyAction, linkSummary, normaliseSelectors } = internals

/**
 * Build a throwaway workspace so the storage layer sees a real folder.
 * @returns {Promise<object>} `internals.workspacePaths()` for the temp root.
 */
async function workspace() {
  const root = await mkdtemp(join(tmpdir(), 'pw-link-'))
  return internals.workspacePaths(root)
}

/**
 * Create one route with two PRD clauses, through the same action the UI uses.
 * @param {object} paths - workspace paths.
 * @returns {Promise<string>} the new route id.
 */
async function seed(paths) {
  await applyAction("create-route", { routeId: "login", name: "登录页", path: "/login", width: 375, height: 812 }, undefined, paths);
  await applyAction(
    "apply",
    {
      route: "login",
      prd: [
        { id: "prd-aaa", title: "业务场景", body: "角色：工厂管理人员。", anchors: [] },
        { id: "prd-bbb", title: "事件与状态", body: "点击登录后进入加载态。", anchors: ["#loginBtn"] },
      ],
    },
    undefined,
    paths,
  );
  return "login";
}

test('normaliseSelectors trims, drops empties, de-duplicates and caps the list', async () => {
  assert.deepEqual(normaliseSelectors(['  #a  ', '', '   ', '#a', '.b']), ['#a', '.b'])
  assert.deepEqual(normaliseSelectors([]), [])
  const many = Array.from({ length: 40 }, (_, index) => `#item-${index}`)
  assert.equal(normaliseSelectors(many).length, 20)
  const long = normaliseSelectors([`#${'x'.repeat(300)}`])
  assert.equal(long[0].length, 200)
  assert.throws(() => normaliseSelectors('nope'), /selectors must be an array/)
  assert.throws(() => normaliseSelectors([1]), /selectors must be an array/)
})

test('applyLinkEdit set/add/remove/clear on a section found by id or title', async () => {
  const paths = await workspace()
  const routeId = await seed(paths)
  const document = await internals.readDocument(paths)

  const byTitle = applyLinkEdit(document, { route: routeId, sectionTitle: '业务场景', selectors: ['#loginBtn', '.login-card'] })
  assert.equal(byTitle.section.title, '业务场景')
  assert.deepEqual(byTitle.section.anchors, ['#loginBtn', '.login-card'])

  const added = applyLinkEdit(document, { route: routeId, sectionId: byTitle.section.id, selectors: ['.login-card', '#submit'], mode: 'add' })
  assert.deepEqual(added.section.anchors, ['#loginBtn', '.login-card', '#submit'])

  const removed = applyLinkEdit(document, { route: routeId, sectionTitle: '业务场景', selectors: ['#submit'], mode: 'remove' })
  assert.deepEqual(removed.section.anchors, ['#loginBtn', '.login-card'])

  const cleared = applyLinkEdit(document, { route: routeId, sectionId: document.routes.find((item) => item.id === routeId).prd[1].id, selectors: [], mode: 'clear' })
  assert.deepEqual(cleared.section.anchors, [])

  assert.equal(document.routes.find((item) => item.id === routeId).prd.length, 2)
})

test('applyLinkEdit defaults to the active route and refuses unknown targets', async () => {
  const paths = await workspace()
  const routeId = await seed(paths)
  const document = await internals.readDocument(paths)
  assert.equal(document.activeRouteId, routeId)

  const touched = applyLinkEdit(document, { sectionTitle: '业务场景', selectors: ['#loginBtn'] })
  assert.equal(touched.route.id, routeId)

  assert.throws(() => applyLinkEdit(document, { route: 'nope', sectionTitle: '业务场景', selectors: [] }), /route not found/)
  assert.throws(() => applyLinkEdit(document, { route: routeId, sectionTitle: '不存在', selectors: [] }), /section not found/)
  assert.throws(() => applyLinkEdit(document, { route: routeId, selectors: [] }), /sectionId or sectionTitle is required/)
})

test('bindings survive the prd.md round trip and linkSummary reports them', async () => {
  const paths = await workspace()
  const routeId = await seed(paths)
  const document = await internals.readDocument(paths)
  applyLinkEdit(document, {
    route: routeId,
    sectionTitle: '业务场景',
    selectors: ['#loginBtn', '.login-card', '.login-tip'],
  })
  const written = await internals.persistDocument(document, document.revision, paths)
  assert.ok(written.revision > document.revision - 1)

  const storage = internals.routeStorage(written.routes).get(routeId)
  const raw = await readFile(join(paths.dir, storage.prd), 'utf8')
  assert.match(raw, /^## 业务场景$/m)
  assert.match(raw, /^锚点：#loginBtn, \.login-card, \.login-tip$/m)

  const reread = await internals.readDocument(paths)
  const route = reread.routes.find((item) => item.id === routeId)
  assert.deepEqual(route.prd[0].anchors, ['#loginBtn', '.login-card', '.login-tip'])
  const summary = linkSummary(route)
  assert.deepEqual(summary, [
    { sectionId: route.prd[0].id, title: '业务场景', selectors: ['#loginBtn', '.login-card', '.login-tip'] },
    { sectionId: route.prd[1].id, title: '事件与状态', selectors: ['#loginBtn'] },
  ])
})
