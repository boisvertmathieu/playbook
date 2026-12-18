import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { graderTypes, definitions, newGrader } from '../shared/graders.js'
import { examples, newScenario } from '../shared/examples.js'
import { AgentCatalog } from '../server/agents.js'
import { ensureWaza } from '../server/setup.js'
import { compileSuite, parseReport, preflight, writeSuite } from '../server/waza.js'

const { bin } = await ensureWaza()
const dir = await mkdtemp(join(tmpdir(), 'playbook-mock-'))
try {
  const book = examples()[0]
  book.judges = ['model-a', 'model-b']
  book.scenarios[0].graders.push({ type: 'text', config: { contains: 'Mock' } })
  book.trials = 2
  const automatic = newScenario('Sans juge', 'Un exemple')
  automatic.graders = [
    newGrader('text', { contains: 'mock', not_contains: 'absent', regex_match: '(?i)mock' }),
    newGrader('behavior', { max_tool_calls: '3' }),
    newGrader('tool_calls', { forbidden_tools: 'bash' }),
  ]
  const all = newScenario('Tous les types', 'Message de test')
  all.graders = graderTypes.map((type) =>
    newGrader(type, Object.fromEntries(definitions[type].fields.map((f) => [f.key, f.example]))),
  )
  book.scenarios.push(automatic, all)
  const agents = new AgentCatalog(process.cwd(), dir)
  const files = await compileSuite(book, agents)
  await preflight(bin, files, book)
  await writeSuite(dir, files)
  const proc = spawnSync(
    bin,
    ['run', 'eval.yaml', '--engine', 'mock', '--no-update-check', '--no-telemetry', '-o', 'results.json'],
    { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  )
  assert.match(proc.stdout, /Engine: mock/)
  // The mock engine makes no grading tool calls, so prompt graders must fail.
  assert.equal(proc.status, 1, proc.stderr)
  const report = JSON.parse(await readFile(join(dir, 'results.json'), 'utf8'))
  assert.equal(report.config.engine_type, 'mock')
  const rows = parseReport(report, book)
  assert.equal(rows.length, 6)
  for (const row of rows) {
    assert.equal(row.trials.length, 2)
    for (const trial of row.trials) {
      assert.match(trial.response, /Mock response/)
      const judges = trial.verdicts.filter((v) => v.type === 'prompt')
      assert.equal(judges.length, row.id === automatic.id ? 0 : 2)
      for (const judge of judges) assert.equal(judge.feedback, 'Judge returned no verdict')
    }
  }
  assert.ok(rows[0].trials[0].verdicts.some((v) => v.type === 'text' && v.passed))
  assert.equal(rows[4].status, 'passed')
  assert.deepEqual(new Set(rows[5].trials[0].verdicts.map((v) => v.type)), new Set(graderTypes))
  automatic.graders = [newGrader('text', { regex_match: '(' })]
  await assert.rejects(preflight(bin, await compileSuite(book, agents), book), /Sans juge.*RE2/)

  // Verify global graders, tags, parallel/workers preflight, and `waza grade` against real Waza.
  const subDir = join(dir, 'regrade')
  const simple = {
    ...examples()[0],
    judges: [],
    parallel: true,
    workers: 2,
    graders: [newGrader('text', { contains: 'Mock' })],
    scenarios: [{ ...automatic, graders: [newGrader('text', { contains: 'response' })], tags: ['smoke'] }],
  }
  const simpleFiles = await compileSuite(simple, agents)
  await preflight(bin, simpleFiles, simple)
  await writeSuite(subDir, simpleFiles)
  const r1 = spawnSync(
    bin,
    ['run', 'eval.yaml', '--engine', 'mock', '-v', '--no-update-check', '--no-telemetry', '-o', 'r1.json'],
    { cwd: subDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  )
  assert.equal(r1.status, 0, r1.stderr)
  const parsed1 = parseReport(JSON.parse(await readFile(join(subDir, 'r1.json'), 'utf8')), simple)
  assert.ok(parsed1[0].trials[0].verdicts.some((v) => v.global && v.passed))

  // Tighten global grader and re-grade without re-running agent.
  const strict = { ...simple, graders: [newGrader('text', { contains: 'ABSENT_TOKEN' })] }
  const strictDir = join(dir, 'regrade-strict')
  await writeSuite(strictDir, await compileSuite(strict, agents))
  const r2 = spawnSync(
    bin,
    [
      'grade',
      'eval.yaml',
      '--results',
      join(subDir, 'r1.json'),
      '-o',
      'r2.json',
      '--no-update-check',
      '--no-telemetry',
    ],
    { cwd: strictDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  )
  assert.equal(r2.status, 0, r2.stderr)
  const parsed2 = parseReport(JSON.parse(await readFile(join(strictDir, 'r2.json'), 'utf8')), strict)
  assert.equal(parsed2[0].status, 'failed')
  assert.match(parsed2[0].trials[0].response, /Mock response/)
  console.log(
    'Waza mock OK · 10 types, scénario sans juge, règles globales, tags, parallèle, waza grade et rejet d’un motif invalide',
  )
} finally {
  await rm(dir, { recursive: true, force: true })
}
