import { definitions, graderProblem, type Grader } from './graders.js'
export type Provider = 'copilot' | 'ollama'
export interface ModelEntry {
  id: string
  name: string
  vendor?: string
  multiplier?: number
}
export interface Catalog {
  models: ModelEntry[]
  error?: string
  connected?: boolean
}
export interface AgentFile {
  source: string
  name: string
  description: string
}
export interface AgentList {
  agents: AgentFile[]
  linked: string | null
  skipped: { source: string; message: string }[]
}
export interface Info {
  catalogs: Record<Provider, Catalog>
  linked?: string | null
  version: string
  waza: string
  dir: string
}

export interface Scenario {
  id: string
  name: string
  prompt: string
  graders: Grader[]
  tags?: string[]
  enabled?: boolean
}
export interface Book {
  id: string
  name: string
  description: string
  instructions: string
  source: string | null
  provider: Provider
  model: string
  judges: string[]
  trials: number
  timeout: number
  parallel?: boolean
  workers?: number
  graders?: Grader[]
  scenarios: Scenario[]
}
export interface Saved {
  book: Book
  revision: number
  updated: string
}

export interface Verdict {
  name: string
  type: string
  passed: boolean
  score?: number
  feedback: string
  global?: boolean
}
export interface Trial {
  status: string
  duration: number
  response: string
  error?: string
  toolsUsed?: string[]
  toolCalls?: number
  verdicts: Verdict[]
}
export interface OutcomeStats {
  passRate: number
  avgScore?: number
  flaky?: boolean
  flakiness?: number
  avgDuration?: number
}
export interface Outcome {
  id: string
  name: string
  status: string
  stats?: OutcomeStats
  trials: Trial[]
}
export interface RunProgress {
  completed: number
  total: number
  currentTask?: string
  currentTrial?: number
  trials?: number
  tasks: { id: string; name: string; status: 'pending' | 'running' | 'passed' | 'failed' | 'error' }[]
}
export type RunStatus = 'running' | 'passed' | 'failed' | 'error' | 'cancelled'
export interface RunSummary {
  score?: number
  successRate?: number
  passHatK?: number[]
}
export interface Run {
  id: string
  bookId: string
  started: string
  ended?: string
  status: RunStatus
  model: string
  judges: string[]
  total: number
  passed: number
  agentHash: string
  error?: string
  label?: string
  note?: string
  pinned?: boolean
  partial?: boolean
  suiteTotal?: number
  batchId?: string
  regradedFrom?: string
  score?: number
  summary?: RunSummary
  progress?: RunProgress
}
export interface UsageEntry {
  model: string
  requests: number
  regrade?: boolean
}
export interface RunDetail {
  run: Run
  book: Book
  agent: string
  outcomes: Outcome[]
  log: string
  usage?: UsageEntry[]
}
export interface GeneratedPlaybook {
  name: string
  description: string
  graders: Grader[]
  scenarios: Scenario[]
}
export interface AgentImprovement {
  summary: string
  changes: string[]
  agent: string
}
export interface QueuedRun {
  bookId: string
  model: string
  batchId?: string
  label?: string
  total: number
}

export function isEnabled(s: Scenario) {
  return s.enabled !== false
}

export function activeScenarios(book: Book) {
  return book.scenarios.filter(isEnabled)
}

export function evaluationPlan(book: Book, scenarios = activeScenarios(book)) {
  const shared = book.graders ?? []
  const graders = scenarios.flatMap((s) => [...shared, ...s.graders])
  const prompts = graders.filter((g) => g.type === 'prompt').length
  return {
    scenarios: scenarios.length,
    trials: scenarios.length * book.trials,
    judgments: prompts * book.judges.length * book.trials,
    judges: prompts ? book.judges : [],
    automatic: (graders.length - prompts) * book.trials,
    types: [...new Set(graders.map((g) => g.type))],
  }
}

export function scenarioProblem(s: Scenario, hasShared = false) {
  if (!s.name.trim() || !s.prompt.trim()) return 'Complétez le titre et le message.'
  if (!s.graders.length && !hasShared) return 'Ajoutez au moins un grader.'
  for (const grader of s.graders) {
    const reason = graderProblem(grader)
    if (reason) return definitions[grader.type].title + ' · ' + reason
  }
}

export function problem(book: Book, includeDisabled = false): string | undefined {
  if (!book.source && !book.instructions.trim())
    return 'Ajoutez les instructions de l’agent dans l’onglet Agent.'
  if (!book.model.trim()) return 'Sélectionnez le modèle de l’agent.'
  const shared = book.graders ?? []
  for (const grader of shared) {
    const reason = graderProblem(grader)
    if (reason) return 'Règle globale · ' + definitions[grader.type].title + ' · ' + reason
  }
  const targets = includeDisabled ? book.scenarios : activeScenarios(book)
  if (!book.scenarios.length) return 'Ajoutez au moins un scénario.'
  if (!targets.length) return 'Activez au moins un scénario avant de lancer l’évaluation.'
  const plan = evaluationPlan(book, targets)
  if (plan.types.includes('prompt') && (!plan.judges.length || plan.judges.some((id) => !id.trim())))
    return 'Sélectionnez un modèle évaluateur pour le juge IA.'
  for (const [index, s] of targets.entries()) {
    const reason = scenarioProblem(s, shared.length > 0)
    if (reason) return (s.name.trim() || 'Scénario ' + (index + 1)) + ' — ' + reason
  }
}
