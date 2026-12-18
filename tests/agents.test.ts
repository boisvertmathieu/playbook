import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { parse } from 'yaml'
import { AgentCatalog } from '../server/agents.js'
import { createApp } from '../server/api.js'
import { Runner } from '../server/runner.js'
import { Store } from '../server/storage.js'
import { examples } from '../shared/examples.js'

const content = '---\nname: SAV\ndescription: Support en français\ntools: []\n---\nConsignes privées'
const nested = '.github/agents/équipe/support.agent.md'

test('découverte récursive, métadonnées, exclusions et liens explicites', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'playbook-discovery-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const root = join(dir, 'repo')
  const external = join(dir, 'hors-depot.agent.md')
  const data = join(root, 'local', 'data')
  const catalog = new AgentCatalog(root, data)
  await mkdir(root)
  assert.deepEqual((await catalog.list()).agents, [])
  for (const sub of ['.git', '.playbook/runs/x/agent', 'local/data/runs/x/agent', 'node_modules/pkg']) {
    await mkdir(join(root, sub), { recursive: true })
    await writeFile(join(root, sub, 'copie.agent.md'), content)
    await assert.rejects(catalog.read(sub + '/copie.agent.md'))
  }
  await mkdir(join(root, '.github/agents/équipe'), { recursive: true })
  await writeFile(join(root, nested), content)
  await writeFile(join(root, 'sans-nom.agent.md'), '---\r\ndescription: Test\r\n---\r\nVersion 1')
  await writeFile(join(root, 'autre.md'), content)
  await writeFile(join(root, 'invalide.agent.md'), '---\nname: [\n---\n')
  await writeFile(join(root, 'gros.agent.md'), content + 'a'.repeat(128000))
  await writeFile(external, content)
  await symlink(external, join(root, 'lien.agent.md'))
  await symlink(dir, join(root, 'lien'))
  const list = await catalog.list()
  assert.deepEqual(list.skipped.map((item) => item.source).sort(), ['gros.agent.md', 'invalide.agent.md'])
  assert.deepEqual(list.agents, [
    { name: 'sans-nom', description: 'Test', source: 'sans-nom.agent.md' },
    { name: 'SAV', description: 'Support en français', source: nested },
  ])
  assert.equal((await catalog.read(nested)).text, content)
  for (const source of [
    'autre.md',
    'invalide.agent.md',
    'gros.agent.md',
    'lien.agent.md',
    'lien/hors-depot.agent.md',
    '../hors-depot.agent.md',
    external,
    'local/../' + nested,
  ]) {
    await assert.rejects(catalog.read(source))
  }
  const withLink = new AgentCatalog(root, data, external)
  assert.equal((await withLink.list()).agents.length, 3)
  assert.equal((await withLink.read(external)).text, content)
  const inside = new AgentCatalog(root, data, join(root, nested))
  const local = await inside.list()
  assert.equal(local.linked, nested)
  assert.deepEqual(local.agents, list.agents)
  assert.equal((await catalog.read(join(root, nested))).text, content)
  await rm(join(root, nested))
  await symlink(external, join(root, nested))
  await assert.rejects(catalog.read(nested))
  assert.equal((await catalog.list()).agents.length, 1)
})

test('API des agents, contrôle des chemins et relecture lors de l’export', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'playbook-agents-api-'))
  const store = new Store(join(root, '.playbook'))
  await store.init()
  const agents = new AgentCatalog(root, store.dir)
  const runner = new Runner(store, resolve('tests/waza-fixture.mjs'), agents)
  const server = createApp(store, runner, '0.42.6').listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.close()
    await rm(root, { recursive: true, force: true })
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const url = 'http://127.0.0.1:' + address.port + '/api/'
  const book = examples()[0]
  const save = (source: string) =>
    fetch(url + 'books', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ book: { ...book, source }, revision: 0 }),
    })
  const read = (source: string) => fetch(url + 'agent?source=' + encodeURIComponent(source))
  for (const source of ['../fichier.agent.md', 'README.md', '.playbook/runs/x/agent/assistant.agent.md']) {
    assert.equal((await read(source)).status, 400)
    assert.equal((await save(source)).status, 400)
  }
  const source = 'équipe #1.agent.md'
  const file = join(root, source)
  await writeFile(file, content)
  const list = await (await fetch(url + 'agents')).json()
  assert.equal(list.agents[0].source, source)
  assert.ok(!JSON.stringify(list).includes('Consignes privées'))
  assert.equal((await (await read(source)).json()).agent, content)
  assert.equal((await save(source)).status, 200)
  await writeFile(file, content + ' v2')
  const path = url + 'books/' + book.id
  const files = await (await fetch(path + '/files')).json()
  assert.equal(files['agent/assistant.agent.md'], content + ' v2')
  assert.equal(parse(files['eval.yaml']).skill, 'SAV')
  await rm(file)
  assert.equal((await read(source)).status, 400)
  assert.equal((await fetch(path + '/files')).status, 400)
  await assert.rejects(runner.start(store.get(book.id).book), /inaccessible/)
})
