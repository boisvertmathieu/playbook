import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import { parse } from 'yaml'
import { newGrader } from '../shared/graders.js'
import { examples } from '../shared/examples.js'
import { compileSuite, wazaEnv, reportedUsage } from '../server/waza.js'
import { parseGeneration } from '../server/copilot.js'
import { bookSchema } from '../server/schema.js'
import { Store } from '../server/storage.js'
import { AgentCatalog } from '../server/agents.js'
import { Runner } from '../server/runner.js'
import { createApp } from '../server/api.js'
import { once } from 'node:events'

const bin = resolve('tests/waza-fixture.mjs')
const book = examples()[0]
const agents = new AgentCatalog(process.cwd(), resolve('.playbook'))

test('un scénario conserve son prompt et sa grille même avec des caractères YAML', async () => {
  const prompt = '---\n\nname: faux\n!test &ref \n# éà'
  const sample = {
    ...book,
    judges: ['modele-1', 'modele-2'],
    scenarios: [
      {
        ...book.scenarios[0],
        prompt,
        graders: [...book.scenarios[0].graders, newGrader('text', { contains: 'été' })],
      },
    ],
  }
  const files = await compileSuite(sample, agents)
  const spec = parse(files['eval.yaml'])
  assert.equal(spec.config.executor, 'copilot-sdk')
  assert.equal(spec.config.model, book.model)
  const task = parse(files['tasks/001.yaml'])
  assert.equal(task.inputs.prompt, prompt)
  assert.deepEqual(
    task.graders.map((g: any) => g.type),
    ['prompt', 'prompt', 'text'],
  )
  assert.equal(task.graders[1].config.model, 'modele-2')
  assert.equal(task.graders[0].config.continue_session, false)
  assert.ok(task.graders[0].config.prompt.includes(sample.scenarios[0].graders[0].config.criterion))
  assert.ok(files['agent/assistant.agent.md'].includes('tools: []'))
  assert.deepEqual(task.graders[2].config.contains, ['été'])
  assert.equal(wazaEnv(sample).COPILOT_BASE_URL, undefined)
  assert.equal(wazaEnv({ ...sample, provider: 'ollama' }).COPILOT_BASE_URL, 'http://127.0.0.1:11434/v1')
})

test('les brouillons restent éditables, les entrées non valides ne sont pas exécutables', async () => {
  const draft = { ...book, instructions: '' }
  assert.ok(bookSchema.safeParse(draft).success)
  await assert.rejects(compileSuite(draft, agents), /instructions/)
  await assert.rejects(compileSuite({ ...book, source: '/tmp/other.agent.md' }, agents), /--agent/)
  for (const change of [
    { id: '../foo' },
    { scenarios: [book.scenarios[0], book.scenarios[0]] },
    { trials: 0 },
    { model: 'x\n' },
    { judges: ['dup', 'dup'] },
  ]) {
    assert.ok(!bookSchema.safeParse({ ...book, ...change }).success)
  }
})
test('les propositions du SDK doivent avoir le format et le nombre demandés', () => {
  const reply =
    '\x60\x60\x60json\n[{"name":"Test","prompt":"Demande","graders":[{"type":"prompt","config":{"criterion":"OK"}}],"id":"interdit"}]\n\x60\x60\x60'
  const list = parseGeneration(reply, 1)
  assert.ok(bookSchema.safeParse({ ...book, scenarios: list }).success)
  assert.notEqual(list[0].id, 'interdit')
  assert.throws(() => parseGeneration(reply, 2))
  assert.throws(() => parseGeneration('texte libre', 1))
})
test('historique, fichier lié relu à chaque essai, échec, incident et arrêt', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'playbook-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const source = join(dir, 'externe.agent.md')
  const sample = { ...book, source }
  const write = (instruction: string) =>
    writeFile(source, '---\nname: externe\ndescription: test\ntools: []\n---\n' + instruction + '\n')
  const store = new Store(dir)
  await store.init()
  const runner = new Runner(store, bin, new AgentCatalog(dir, dir, source))
  await store.save(sample, 0)
  await assert.rejects(store.save(sample, 0), /autre fenêtre/)
  async function run(instruction: string, stop = false) {
    await write(instruction)
    const value = await runner.start(sample)
    await assert.rejects(runner.start(sample), /déjà/)
    if (stop) runner.stop(value.id)
    for (let n = 0; n < 200 && runner.activeBook; n++) await sleep(25)
    assert.equal(runner.activeBook, undefined)
    return runner.details(value.id)
  }
  const first = await run('Première version')
  const second = await run('TEST_FAIL')
  assert.equal(first.run.status, 'passed')
  assert.equal(first.run.passed, 4)
  assert.notEqual(first.run.agentHash, second.run.agentHash)
  assert.equal(second.run.status, 'failed')
  assert.equal(second.outcomes[0].trials[0].verdicts[0].feedback, 'Critère manquant')
  assert.equal((await run('TEST_WAIT', true)).run.status, 'cancelled')
  assert.equal((await run('TEST_ERROR')).run.status, 'error')
  const reopened = new Store(dir)
  await reopened.init()
  assert.equal(reopened.runs(sample.id).length, 4)
  assert.deepEqual(reopened.get(sample.id).book, sample)
  assert.equal((await reopened.readRun(first.run.id)).agent, first.agent)
  assert.equal(parse(await readFile(join(store.runPath(first.run.id), 'eval.yaml'), 'utf8')).skill, 'externe')
  await reopened.remove(sample.id, 1)
  assert.equal(reopened.runs(sample.id).length, 0)
  assert.ok((await readFile(source, 'utf8')).includes('TEST_ERROR'))
})

test('API locale, protection origine et chemins, exécution ciblée, export', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'playbook-api-'))
  const store = new Store(dir)
  await store.init()
  await store.save(book, 0)
  const runner = new Runner(store, bin, agents)
  const server = createApp(store, runner, '0.42.6').listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.close()
    await rm(dir, { recursive: true, force: true })
  })
  const addr = server.address()
  assert.ok(addr && typeof addr === 'object')
  const url = 'http://127.0.0.1:' + addr.port + '/api/'
  const path = url + 'books/' + book.id
  assert.equal((await fetch(path + '/runs', { headers: { Origin: 'https://other.example' } })).status, 403)
  assert.equal((await fetch(path + '/runs', { method: 'POST', body: '{}' })).status, 415)
  assert.equal((await fetch(url + 'runs/not-an-id/report')).status, 400)
  const resp = await fetch(path + '/files?zip=1')
  assert.equal(resp.headers.get('Content-Type'), 'application/zip')
  const post = (data: object) =>
    fetch(path + '/runs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    })
  assert.equal((await post({ revision: 2 })).status, 409)
  const result = await post({ revision: 1, scenario: book.scenarios[2].id })
  assert.equal(result.status, 202)
  const { id } = await result.json()
  for (let n = 0; n < 100 && runner.activeBook; n++) await sleep(25)
  const data = await (await fetch(url + 'runs/' + id)).json()
  assert.equal(data.outcomes.length, 1)
  assert.equal(data.outcomes[0].id, book.scenarios[2].id)
})

test('le compteur montre les modèles mesurés et ne devine pas la consommation', () => {
  assert.equal(reportedUsage({ summary: {} }), undefined)
  assert.deepEqual(
    reportedUsage({
      summary: {
        usage: {
          model_metrics: {
            'agent-model': { request_count: 1 },
            'judge-model': { request_count: 2 },
          },
        },
      },
    }),
    [
      { model: 'agent-model', requests: 1 },
      { model: 'judge-model', requests: 2 },
    ],
  )
})
