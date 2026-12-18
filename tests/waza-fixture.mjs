#!/usr/bin/env node
// Stand-in for lifecycle and UI tests. Never forwards requests to Copilot or Waza.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { parse } from 'yaml'

const cmd = process.argv[2]
if (cmd === '--version') {
  writeFileSync(1, 'waza version 0.42.6\n')
  process.exit(0)
}
if (cmd === 'preflight') {
  writeFileSync(1, JSON.stringify({ diagnostics: [] }))
  process.exit(0)
}

const read = (path) => readFileSync(path, 'utf8')
const evalFile = parse(read('eval.yaml'))
const agent = read('agent/assistant.agent.md')
const taskFiles = readdirSync('tasks').sort()
const globalGraders = Array.isArray(evalFile.graders) ? evalFile.graders : []

function argValue(flag) {
  const i = process.argv.indexOf(flag)
  return i >= 0 ? process.argv[i + 1] : undefined
}

function gradeText(g, text) {
  const hay = text.toLowerCase()
  const contains = g.config?.contains ?? []
  const notContains = g.config?.not_contains ?? []
  const ok =
    contains.every((s) => hay.includes(String(s).toLowerCase())) &&
    notContains.every((s) => !hay.includes(String(s).toLowerCase()))
  return {
    type: 'text',
    passed: ok,
    score: ok ? 1 : 0,
    feedback: ok ? 'All text checks passed' : 'Text check failed',
  }
}

if (cmd === 'grade') {
  const resultsPath = argValue('--results')
  const outPath = argValue('-o') ?? argValue('--output') ?? 'results.json'
  const prev = JSON.parse(read(resultsPath))
  const byId = new Map(taskFiles.map((f) => {
    const t = parse(read('tasks/' + f))
    return [t.id, t]
  }))
  const tasks = prev.tasks.map((pt) => {
    const task = byId.get(pt.test_id)
    if (!task) return pt
    const allGraders = [...globalGraders, ...(task.graders ?? [])]
    const runs = (pt.runs ?? []).map((r) => {
      const response = r.final_output ?? ''
      const validations = Object.fromEntries(
        allGraders.map((g) => {
          if (g.type === 'text') return [g.name, gradeText(g, response)]
          const ok = !agent.includes('TEST_FAIL')
          return [
            g.name,
            {
              type: g.type,
              passed: ok,
              score: ok ? 1 : 0,
              details: ok ? { passes: 'pass: Critère satisfait' } : { failures: 'fail: Critère manquant' },
            },
          ]
        }),
      )
      const allOk = Object.values(validations).every((v) => v.passed)
      return { ...r, status: allOk ? 'passed' : 'failed', validations }
    })
    const passed = runs.every((r) => r.status === 'passed')
    return { ...pt, status: passed ? 'passed' : 'failed', runs }
  })
  const succeeded = tasks.filter((t) => t.status === 'passed').length
  writeFileSync(
    outPath,
    JSON.stringify({
      ...prev,
      summary: {
        ...(prev.summary ?? {}),
        total_tests: tasks.length,
        succeeded,
        failed: tasks.length - succeeded,
        aggregate_score: tasks.length ? succeeded / tasks.length : 1,
      },
      tasks,
    }),
  )
  process.exit(0)
}

if (agent.includes('TEST_WAIT')) await new Promise((resolve) => setTimeout(resolve, 60000))
if (agent.includes('TEST_ERROR')) {
  console.error('Erreur simulée')
  process.exit(2)
}

const verbose = process.argv.includes('-v')
const passed = !agent.includes('TEST_FAIL')
const status = passed ? 'passed' : 'failed'
const trials = evalFile.config.trials_per_task
const tasks = taskFiles.map((file, idx) => {
  const task = parse(read('tasks/' + file))
  if (verbose) process.stdout.write(`[${idx + 1}/${taskFiles.length}] Running test: ${task.name}\n`)
  const allGraders = [...globalGraders, ...(task.graders ?? [])]
  const validations = Object.fromEntries(
    allGraders.map((g) => [
      g.name,
      {
        type: g.type,
        passed,
        score: passed ? 1 : 0,
        details: passed ? { passes: 'pass: Critère satisfait' } : { failures: 'fail: Critère manquant' },
      },
    ]),
  )
  const runs = Array.from({ length: trials }, (_, t) => {
    if (verbose) process.stdout.write(`  Run ${t + 1}/${trials}...\n`)
    return {
      status,
      validations,
      prompt: task.inputs.prompt,
      final_output: passed ? 'Réponse A' : 'Réponse B',
      duration_ms: 1843,
    }
  })
  if (verbose) process.stdout.write(`  Test ${task.name}: ${status}\n`)
  return {
    test_id: task.id,
    display_name: task.name,
    status,
    stats: {
      pass_rate: passed ? 1 : 0,
      avg_score: passed ? 1 : 0,
      flaky: false,
    },
    runs,
  }
})
const succeeded = tasks.filter((t) => t.status === 'passed').length
writeFileSync(
  argValue('-o') ?? 'results.json',
  JSON.stringify({
    summary: {
      total_tests: tasks.length,
      succeeded,
      failed: tasks.length - succeeded,
      aggregate_score: tasks.length ? succeeded / tasks.length : 1,
      success_rate: tasks.length ? succeeded / tasks.length : 1,
    },
    tasks,
  }),
)
process.exitCode = passed ? 0 : 1
