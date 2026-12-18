import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { parse } from 'yaml'
import { definitions, graderTypes, newGrader, sameGraders, type Grader } from '../shared/graders.js'
import { examples } from '../shared/examples.js'
import { evaluationPlan, problem } from '../shared/types.js'
import { generateSchema, bookSchema, grader } from '../server/schema.js'
import { generationPrompt, parseGeneration } from '../server/copilot.js'
import { AgentCatalog } from '../server/agents.js'
import { Store } from '../server/storage.js'
import { compileSuite } from '../server/waza.js'

const agents = new AgentCatalog(process.cwd(), resolve('.playbook'))
function withRules(...graders: Grader[]) {
  const book = examples()[0]
  return { ...book, scenarios: [{ ...book.scenarios[0], graders }] }
}

test('les anciens brouillons et résultats sont lisibles sans modifier les fichiers', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'playbook-legacy-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const book = examples()[0]
  const { id, name, prompt } = book.scenarios[0]
  const legacy = {
    ...book,
    scenarios: [{ id, name, prompt, criterion: 'Respecte le délai.', contains: ' 30 jours ' }],
  }
  const store = new Store(dir)
  await store.init()
  const path = join(dir, 'books', book.id + '.json')
  const data = JSON.stringify({ book: legacy, revision: 9, updated: new Date().toISOString() })
  await writeFile(path, data)
  const runId = crypto.randomUUID()
  const runPath = store.runPath(runId)
  await mkdir(runPath)
  await writeFile(join(runPath, 'run.json'), JSON.stringify({ id: runId, status: 'passed', bookId: book.id }))
  await writeFile(join(runPath, 'detail.json'), JSON.stringify({ book: legacy }))
  const reopened = new Store(dir)
  await reopened.init()
  const saved = reopened.get(book.id)
  assert.equal(saved.revision, 9)
  assert.deepEqual(saved.book.scenarios[0].graders, [
    newGrader('prompt', { criterion: 'Respecte le délai.' }),
    newGrader('text', { contains: '30 jours' }),
  ])
  assert.deepEqual((await reopened.readRun(runId)).book, saved.book)
  assert.equal(await readFile(path, 'utf8'), data)
})

test('les configurations du catalogue produisent les types YAML attendus', async () => {
  const rules = graderTypes.map((type) =>
    newGrader(type, Object.fromEntries(definitions[type].fields.map((f) => [f.key, f.example]))),
  )
  const sample = bookSchema.parse(withRules(...rules))
  const files = await compileSuite(sample, agents)
  const { graders } = parse(files['tasks/001.yaml'])
  assert.deepEqual(
    graders.map((g: Grader) => g.type),
    graderTypes,
  )
  const configs = Object.fromEntries(graders.map((g: Grader) => [g.type, g.config]))
  assert.equal(configs.json_schema.schema.type, 'object')
  assert.equal(configs.json_schema.extract_json, false)
  assert.equal(configs.behavior.max_duration_ms, 30000)
  assert.equal(configs.tool_calls.min_calls, 1)
  assert.deepEqual(configs.tool_constraint.allow_only, [])
  assert.deepEqual(configs.tool_constraint.expect_tools, [{ tool: '^view$' }])
  assert.deepEqual(configs.action_sequence.expected_actions, ['view', 'edit'])
  assert.equal(configs.skill_invocation.allow_extra, true)
  assert.deepEqual(configs.file.must_not_exist, ['.env'])
  assert.deepEqual(configs.diff.expected_files, [
    { path: 'rapport.md', contains: ['+# Résultats', '-À compléter'] },
  ])
})

test('les règles seules se passent de juge et le coût dépend des graders de la sélection', async () => {
  const manual = withRules(
    newGrader('text', {
      case: 'exact',
      contains: 'OK\n 30 jours\n',
      not_contains: 'TEST',
      regex_match: '(?i)jours',
    }),
  )
  manual.judges = []
  const files = await compileSuite(bookSchema.parse(manual), agents)
  assert.deepEqual(
    parse(files['tasks/001.yaml']).graders.map((g: Grader) => g.config),
    [{ contains_cs: ['OK', '30 jours'], not_contains_cs: ['TEST'], regex_match: ['(?i)jours'] }],
  )
  const mixed = withRules(newGrader('prompt', { criterion: 'A' }), newGrader('prompt', { criterion: 'B' }))
  mixed.scenarios.push(...manual.scenarios)
  mixed.judges = ['a', 'b']
  mixed.trials = 3
  const plan = evaluationPlan(mixed)
  assert.equal(plan.trials, 6)
  assert.equal(plan.judgments, 12)
  assert.equal(plan.automatic, 3)
  assert.equal(evaluationPlan(mixed, manual.scenarios).judgments, 0)
  assert.ok(problem({ ...mixed, judges: [] }))
  const all = await compileSuite(mixed, agents)
  const yaml = parse(all['tasks/001.yaml'])
  assert.equal(new Set(yaml.graders.map((g: { name: string }) => g.name)).size, 4)
})

test('les brouillons incomplets sont acceptés, les configurations dangereuses ou contradictoires ne sont pas exécutées', async () => {
  for (const g of [
    newGrader('prompt'),
    newGrader('text', { case: 'exact' }),
    newGrader('text', { contains: 'oui', not_contains: 'OUI' }),
    newGrader('behavior', { max_tokens: '0' }),
    newGrader('tool_calls', { min_calls: '5', max_calls: '2' }),
    newGrader('json_schema', { schema: '[]' }),
    newGrader('json_schema', { schema: '{"properties":{"x":{"$ref":"file:///secret"}}}' }),
    newGrader('action_sequence', { matching_mode: 'exact_match' }),
    newGrader('file', { must_exist: '../privé' }),
    newGrader('diff', { path: '/etc/test', contains: 'a' }),
    newGrader('skill_invocation', { mode: 'any_order' }),
  ]) {
    const sample = bookSchema.parse(withRules(g))
    assert.ok(problem(sample), g.type)
    await assert.rejects(compileSuite(sample, agents), /Demande de remboursement/)
  }
  for (const g of [
    { type: 'program', config: { command: 'test' } },
    newGrader('text', { command: 'test' }),
    newGrader('text', { case: 'faux' }),
    newGrader('prompt', { model: 'autre' }),
  ])
    assert.equal(grader.safeParse(g).success, false)
})

test('le SDK reçoit les consignes et les champs choisis, les propositions restent limitées aux graders demandés', () => {
  const graders = [newGrader('text', { case: 'exact' }), newGrader('behavior', { max_tokens: '800' })]
  const input = generateSchema.parse({
    provider: 'copilot',
    model: 'auto',
    goal: 'Délais',
    instructions: 'Retours',
    description: 'Boutique',
    count: 1,
    graders,
  })
  const sent = JSON.parse(generationPrompt(input))
  assert.equal(sent.instructionsAgent, 'Retours')
  assert.deepEqual(
    sent.gradersDansOrdre.map((g: Grader) => g.type),
    ['text', 'behavior'],
  )
  assert.equal(sent.gradersDansOrdre[1].configurationActuelle.max_tokens, '800')
  const reply = (graders: unknown[]) => JSON.stringify([{ name: 'Cas', prompt: 'Bonjour', graders }])
  const proposed = [
    { type: 'text', config: { contains: ['30 jours', 'reçu'] } },
    { type: 'behavior', config: { max_tokens: 1000 } },
  ]
  const [row] = parseGeneration(reply(proposed), 1, graders)
  assert.deepEqual(row.graders, [
    newGrader('text', { contains: '30 jours\nreçu', case: 'exact' }),
    graders[1],
  ])
  assert.throws(() => parseGeneration(reply([...proposed].reverse()), 1, graders))
  assert.throws(() => parseGeneration(reply([proposed[0]]), 1, graders))
  assert.throws(() =>
    parseGeneration(reply([{ type: 'program', config: { command: 'test' } }, proposed[1]]), 1, graders),
  )
  assert.throws(() =>
    parseGeneration(reply([newGrader('text', { contains: ' ', case: 'ignore' }), proposed[1]]), 1, graders),
  )
  const [suggestion] = parseGeneration(reply([proposed[0]]), 1, [graders[0]], 'Message original')
  assert.equal(suggestion.prompt, 'Message original')
  assert.equal(suggestion.graders[0].config.contains, '30 jours\nreçu')
})

test('une génération depuis les réglages conserve les conditions marquées comme fixes', () => {
  const template = [newGrader('text', { contains: '30 jours', case: 'exact' })]
  const answer = JSON.stringify([
    { name: 'Remboursement', prompt: 'Quel délai ?', graders: [newGrader('text', { contains: 'un mois' })] },
  ])
  const [scenario] = parseGeneration(answer, 1, template, undefined, true)
  assert.deepEqual(scenario.graders, template)
})

test('le SDK local utilise le modèle choisi et transmet seulement les champs nécessaires, sans outils', async (t) => {
  const { CopilotClient } = await import('@microsoft/copilot-sdk')
  const { generate } = await import('../server/copilot.js')
  const client = CopilotClient.prototype
  const calls: string[] = []
  t.mock.method(client, 'start', async () => {})
  t.mock.method(client, 'stop', async () => {
    calls.push('stop')
  })
  t.mock.method(client, 'deleteSession', async () => {
    calls.push('delete')
  })
  t.mock.method(client, 'createSession', async (options: Parameters<typeof client.createSession>[0]) => {
    assert.equal(options?.model, 'mon-modele')
    assert.deepEqual(options?.tools?.availableTools, [])
    assert.equal(options?.inference?.defaultProvider, 'ollama')
    return {
      sessionId: 'draft',
      disconnect: async () => {
        calls.push('disconnect')
      },
      sendAndWait: async ({ prompt }: { prompt: string }) => {
        calls.push('send')
        const payload = JSON.parse(prompt)
        assert.equal(payload.messageFixe, 'Quelles informations ?')
        assert.equal(payload.gradersDansOrdre[0].type, 'json_schema')
        return {
          data: {
            content: JSON.stringify([
              {
                graders: [
                  {
                    type: 'json_schema',
                    config: { schema: { type: 'object', required: ['statut'] }, extract_json: true },
                  },
                ],
              },
            ]),
          },
        }
      },
    }
  })
  const [result] = await generate(
    generateSchema.parse({
      provider: 'ollama',
      model: 'mon-modele',
      instructions: 'Agent',
      goal: '',
      message: 'Quelles informations ?',
      count: 1,
      graders: [newGrader('json_schema')],
    }),
  )
  assert.equal(result.graders[0].config.extract_json, 'true')
  assert.deepEqual(JSON.parse(result.graders[0].config.schema).required, ['statut'])
  assert.deepEqual(calls, ['send', 'disconnect', 'delete', 'stop'])
})

test('la comparaison distingue les conditions et neutralise les valeurs par défaut', () => {
  const base = [newGrader('text', { contains: 'OK' })]
  assert.ok(sameGraders(base, [newGrader('text', { case: 'ignore', contains: 'OK' })]))
  assert.ok(!sameGraders(base, [newGrader('text', { case: 'exact', contains: 'OK' })]))
  assert.ok(!sameGraders(base, [newGrader('text', { not_contains: 'OK' })]))
  assert.ok(!sameGraders(base, [...base, ...base]))
})

test('les règles du playbook et du scénario ont des identifiants distincts', async () => {
  const sample = withRules(newGrader('text', { contains: 'OK' }))
  const shared = [newGrader('text', { not_contains: 'secret' })]
  const files = await compileSuite({ ...sample, graders: shared }, agents)
  const global = parse(files['eval.yaml']).graders[0]
  const local = parse(files['tasks/001.yaml']).graders[0]
  assert.notEqual(global.name, local.name)
  assert.deepEqual(global.config.not_contains, ['secret'])
})
