import { useEffect, useMemo, useState, useRef } from 'react'
import {
  CheckCircle2,
  CircleAlert,
  XCircle,
  LoaderCircle,
  Download,
  ChevronRight,
  History,
  Square,
  ChartNoAxesColumn,
  Clock3,
  CircleMinus,
  Pin,
  PinOff,
  RotateCw,
  Sparkles,
  Scale,
  Copy,
  Check,
  Trash2,
  Pencil,
  RotateCcw,
  FileDiff,
  Wrench,
  AlertTriangle,
  GitCompareArrows,
  Layers,
} from 'lucide-react'
import { definitions, graderSummary, type GraderType } from '../shared/graders.js'
import { diffLines, diffStats } from '../shared/diff.js'
import { Criteria } from './graders.js'
import { DiffView, WordDiff } from './diff.js'
import {
  evaluationPlan,
  type Book,
  type Outcome,
  type QueuedRun,
  type Run,
  type RunDetail,
  type Trial,
} from '../shared/types.js'
import { Dialog } from './ui.js'
import { request, type Notify } from './api.js'

const labels: Record<string, string> = {
  running: 'En cours',
  passed: 'Réussi',
  failed: 'Échec',
  error: 'Erreur',
  cancelled: 'Annulé',
  skipped: 'Ignoré',
  pending: 'En attente',
}

function Status({ value }: { value: string }) {
  const Icon =
    value === 'running'
      ? LoaderCircle
      : value === 'passed'
        ? CheckCircle2
        : value === 'failed'
          ? XCircle
          : value === 'error'
            ? CircleAlert
            : CircleMinus
  return (
    <span className={'status ' + value}>
      <Icon className={value === 'running' ? 'spin' : ''} />
      {labels[value] || value}
    </span>
  )
}

const stamp = (run: Run) =>
  new Date(run.started).toLocaleString('fr-FR', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })

function durationMs(run: Run) {
  return Math.max(0, (run.ended ? Date.parse(run.ended) : Date.now()) - Date.parse(run.started))
}

function duration(run: Run) {
  const ms = durationMs(run)
  if (ms < 1000) return ms + ' ms'
  return Math.round(ms / 1000) + ' s'
}

function pct(value: number) {
  return Math.round(value * 100) + ' %'
}

function sharedChanged(a: Book, b: Book) {
  const ga = a.graders ?? []
  const gb = b.graders ?? []
  if (ga.length !== gb.length) return true
  return ga.some((g, i) => g.type !== gb[i].type || graderSummary(g) !== graderSummary(gb[i]))
}

function judgeDisagreements(trial: Trial): Set<string> {
  const groups = new Map<string, { pass: number; fail: number }>()
  for (const v of trial.verdicts) {
    if (v.type !== 'prompt') continue
    const match = v.name.match(/^(global-)?juge-\d+-(\d+)$/)
    const slot = match ? (match[1] ?? '') + match[2] : v.name
    const entry = groups.get(slot) ?? { pass: 0, fail: 0 }
    if (v.passed) entry.pass++
    else entry.fail++
    groups.set(slot, entry)
  }
  const conflicted = new Set<string>()
  for (const [slot, counts] of groups) {
    if (counts.pass > 0 && counts.fail > 0) conflicted.add(slot)
  }
  return conflicted
}

function outcomeHasDisagreement(outcome?: Outcome) {
  return !!outcome?.trials.some((t) => judgeDisagreements(t).size > 0)
}

function buildMarkdownReport(current: RunDetail, baseline?: RunDetail) {
  const { run, outcomes } = current
  const lines: string[] = []
  const rate = run.total ? pct(run.passed / run.total) : '0 %'
  lines.push(`## ${current.book.name}${run.label ? ' — ' + run.label : ''}`)
  lines.push('')
  lines.push(
    `- **Statut** : ${labels[run.status] || run.status} (${run.passed}/${run.total}, ${rate})` +
      (typeof run.score === 'number' ? ` · **Score moyen** : ${pct(run.score)}` : ''),
  )
  lines.push(
    `- **Agent** : \`${run.agentHash}\` · **Modèle** : \`${run.model}\` · **Durée** : ${duration(run)}`,
  )
  if (run.judges.length) lines.push(`- **Juges IA** : ${run.judges.map((j) => '`' + j + '`').join(', ')}`)
  if (baseline) {
    const bRate = baseline.run.total ? pct(baseline.run.passed / baseline.run.total) : '0 %'
    lines.push(
      `- **Référence** : \`${baseline.run.agentHash}\` (${baseline.run.model}) · ${baseline.run.passed}/${baseline.run.total} (${bRate})`,
    )
    const d = diffStats(diffLines(baseline.agent, current.agent))
    lines.push(
      `- **Diff agent** : ${d.added || d.removed ? `+${d.added} / −${d.removed} lignes` : 'identique'}`,
    )
  }
  lines.push('')
  if (baseline) {
    lines.push('| Scénario | Avant | Après | Évolution |')
    lines.push('| --- | --- | --- | --- |')
    const all = [
      ...outcomes,
      ...baseline.outcomes.filter((t) => !outcomes.some((o) => o.id === t.id)),
    ]
    for (const o of all) {
      const before = baseline.outcomes.find((t) => t.id === o.id)
      const now = outcomes.find((t) => t.id === o.id)
      const delta =
        before && now && before.status !== now.status
          ? now.status === 'passed'
            ? 'Amélioration'
            : 'Régression'
          : '—'
      lines.push(
        `| ${o.name.replace(/\|/g, '\\|')} | ${before ? labels[before.status] || before.status : '—'} | ${now ? labels[now.status] || now.status : '—'} | ${delta} |`,
      )
    }
  } else {
    lines.push('| Scénario | Statut | Durée |')
    lines.push('| --- | --- | --- |')
    for (const o of outcomes) {
      const ms = o.trials.reduce((acc, t) => acc + t.duration, 0)
      lines.push(
        `| ${o.name.replace(/\|/g, '\\|')} | ${labels[o.status] || o.status} | ${(ms / 1000).toFixed(1)} s |`,
      )
    }
  }
  return lines.join('\n')
}

export function useRuns(
  id: string | undefined,
  active: Run | undefined,
  finished: (detail?: RunDetail) => void,
  notify: Notify,
) {
  const [runs, setRuns] = useState<Run[]>([])
  const [selected, select] = useState('')
  const [current, setCurrent] = useState<RunDetail>()
  const [compare, setCompare] = useState('')
  const [baseline, setBaseline] = useState<RunDetail>()
  const [latestDetail, setLatestDetail] = useState<RunDetail>()
  const [batchDetails, setBatchDetails] = useState<RunDetail[]>([])
  const [reloadKey, setReloadKey] = useState(0)
  const activeId = active?.id
  const selectedRef = useRef(selected)
  selectedRef.current = selected

  useEffect(() => {
    select('')
    setRuns([])
    setCurrent(undefined)
    setLatestDetail(undefined)
    setCompare('')
    setBatchDetails([])
  }, [id])

  useEffect(() => {
    let live = true
    if (id)
      request<Run[]>('books/' + id + '/runs')
        .then((list) => {
          if (live) setRuns(list)
        })
        .catch((e) => notify(e.message))
    return () => {
      live = false
    }
  }, [id, activeId, reloadKey])

  useEffect(() => {
    if (!activeId) return
    let live = true,
      timer: number
    async function poll() {
      try {
        const detail = await request<RunDetail>('runs/' + activeId)
        if (!live) return
        if (detail.book.id === id && (!selectedRef.current || selectedRef.current === activeId))
          setCurrent(detail)
        if (detail.run.status !== 'running') {
          if (detail.book.id === id && ['passed', 'failed'].includes(detail.run.status)) {
            setLatestDetail(detail)
          }
          setReloadKey((k) => k + 1)
          finished(detail)
          return
        }
        timer = window.setTimeout(poll, 650)
      } catch (e) {
        if (live) {
          notify((e as Error).message)
          timer = window.setTimeout(poll, 3500)
        }
      }
    }
    void poll()
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [id, activeId])

  const chosen = selected || runs[0]?.id
  useEffect(() => {
    if (!chosen || chosen === activeId) return
    let live = true
    request<RunDetail>('runs/' + chosen)
      .then((data) => {
        if (live) setCurrent(data)
      })
      .catch((e) => notify(e.message))
    return () => {
      live = false
    }
  }, [chosen, activeId])

  // Keep latest completed run detail handy for status badges in the Scenarios tab.
  const latestCompletedId = runs.find((r) => ['passed', 'failed', 'error'].includes(r.status))?.id
  useEffect(() => {
    if (!latestCompletedId) {
      setLatestDetail(undefined)
      return
    }
    if (current?.run.id === latestCompletedId) {
      setLatestDetail(current)
      return
    }
    if (latestDetail?.run.id === latestCompletedId) return
    let live = true
    request<RunDetail>('runs/' + latestCompletedId)
      .then((data) => {
        if (live) setLatestDetail(data)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [latestCompletedId, current?.run.id])

  useEffect(() => {
    let live = true
    setBaseline(undefined)
    if (compare)
      request<RunDetail>('runs/' + compare)
        .then((data) => {
          if (live) setBaseline(data)
        })
        .catch((e) => notify(e.message))
    return () => {
      live = false
    }
  }, [compare])

  // Load sibling runs for multi-model batch matrix.
  const currentBatchId = current?.run.batchId
  const batchIdsKey = useMemo(() => {
    if (!currentBatchId) return ''
    return runs
      .filter((r) => r.batchId === currentBatchId && ['passed', 'failed'].includes(r.status))
      .map((r) => r.id)
      .sort()
      .join(',')
  }, [currentBatchId, runs])

  useEffect(() => {
    if (!batchIdsKey || !batchIdsKey.includes(',')) {
      setBatchDetails([])
      return
    }
    let live = true
    const ids = batchIdsKey.split(',')
    Promise.all(ids.map((runId) => request<RunDetail>('runs/' + runId)))
      .then((items) => {
        if (live) {
          items.sort((a, b) => a.run.started.localeCompare(b.run.started))
          setBatchDetails(items)
        }
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [batchIdsKey])

  const lastStatuses = useMemo(() => {
    const map: Record<string, string> = {}
    if (!latestDetail || latestDetail.book.id !== id) return map
    for (const o of latestDetail.outcomes) map[o.id] = o.status
    return map
  }, [latestDetail, id])

  async function patchRun(runId: string, patch: { label?: string | null; note?: string | null; pinned?: boolean }) {
    const updated = await request<Run>('runs/' + runId, 'PATCH', patch)
    setRuns((prev) =>
      prev.map((r) => {
        if (r.id === updated.id) return updated
        if (patch.pinned && r.pinned) {
          const copy = { ...r }
          delete copy.pinned
          return copy
        }
        return r
      }),
    )
    setCurrent((prev) => (prev && prev.run.id === updated.id ? { ...prev, run: updated } : prev))
    setBaseline((prev) => (prev && prev.run.id === updated.id ? { ...prev, run: updated } : prev))
    return updated
  }

  async function removeRun(runId: string) {
    await request('runs/' + runId, 'DELETE', {})
    setRuns((prev) => prev.filter((r) => r.id !== runId))
    if (selected === runId) select('')
    if (compare === runId) setCompare('')
    if (current?.run.id === runId) setCurrent(undefined)
  }

  return {
    runs,
    choose: (value: string, compareWith = '') => {
      select(value)
      setCompare(compareWith)
    },
    current: current?.book.id === id && current?.run.id === chosen ? current : undefined,
    compare,
    setCompare,
    baseline,
    latestDetail: latestDetail?.book.id === id ? latestDetail : undefined,
    lastStatuses,
    batchDetails,
    patchRun,
    removeRun,
    refresh: () => setReloadKey((k) => k + 1),
  }
}

function Report({
  outcome,
  detail,
  other,
  showDiff = false,
}: {
  outcome?: Outcome
  detail: RunDetail
  other?: Outcome
  showDiff?: boolean
}) {
  if (!outcome) return <p className="report">Scénario absent de cette exécution.</p>
  const task = detail.book.scenarios.find((s) => s.id === outcome.id)
  const shared = detail.book.graders ?? []
  return (
    <div className="report stack">
      <div className="row wrap">
        <Status value={outcome.status} />
        {detail.run.label && <span className="pill">{detail.run.label}</span>}
        <small>{detail.run.model}</small>
        <small>{stamp(detail.run)}</small>
        {outcome.stats?.avgScore !== undefined && (
          <small className="end">Score {pct(outcome.stats.avgScore)}</small>
        )}
      </div>
      {outcome.stats && outcome.trials.length > 1 && (
        <div className="row wrap">
          <small>
            Taux de réussite : {pct(outcome.stats.passRate)} (
            {outcome.trials.filter((t) => t.status === 'passed').length}/{outcome.trials.length})
          </small>
          {outcome.stats.flaky && <span className="pill warn">Instable</span>}
        </div>
      )}
      <div>
        <strong>Message</strong>
        <p>{task?.prompt}</p>
      </div>
      {task && <Criteria graders={[...shared, ...task.graders]} />}
      {outcome.trials.map((t, i) => {
        const conflicted = judgeDisagreements(t)
        const prevResponse = other?.trials[i]?.response
        return (
          <div className="stack compact trial-block" key={i}>
            <div>
              <div className="row wrap">
                <strong>Réponse {outcome.trials.length > 1 ? i + 1 : ''}</strong>
                <small>{(t.duration / 1000).toFixed(1)} s</small>
                {t.toolsUsed && t.toolsUsed.length > 0 && (
                  <span className="row wrap end agent-tools">
                    <Wrench />
                    {t.toolsUsed.map((tool) => (
                      <span className="pill" key={tool}>
                        {tool}
                      </span>
                    ))}
                    {typeof t.toolCalls === 'number' && <small>({t.toolCalls})</small>}
                  </span>
                )}
              </div>
              {t.error && <p className="danger">{t.error}</p>}
              {showDiff && prevResponse !== undefined ? (
                <WordDiff before={prevResponse} after={t.response} />
              ) : (
                <p className="response">{t.response || 'Aucune réponse.'}</p>
              )}
            </div>
            {t.verdicts.map((v) => {
              const isGlobal = !!v.global || v.name.startsWith('global-')
              const rawName = isGlobal && v.name.startsWith('global-') ? v.name.slice('global-'.length) : v.name
              const parts = rawName.split('-')
              const judge = detail.book.judges[Number(parts[1]) - 1]
              const index = Number(parts[v.type === 'prompt' ? 2 : 1])
              const sourceGraders = isGlobal ? shared : (task?.graders ?? [])
              const title = Object.hasOwn(definitions, v.type)
                ? definitions[v.type as GraderType].title
                : rawName
              const slotMatch = v.name.match(/^(global-)?juge-\d+-(\d+)$/)
              const isConflicted =
                v.type === 'prompt' && conflicted.has(slotMatch ? (slotMatch[1] ?? '') + slotMatch[2] : v.name)
              return (
                <div key={v.name} className="verdict-row">
                  <div className="row wrap">
                    <Status value={v.passed ? 'passed' : 'failed'} />
                    {isGlobal && <span className="pill">Global</span>}
                    <strong>
                      {sourceGraders.length > 1 && index > 0 ? index + '. ' : ''}
                      {v.name === 'agent_tools_implicit' ? 'Permissions des outils' : title}
                      {v.type === 'prompt' && judge && ' · ' + judge}
                    </strong>
                    {typeof v.score === 'number' && v.score > 0 && v.score < 1 && (
                      <small>{pct(v.score)}</small>
                    )}
                    {isConflicted && (
                      <span className="pill warn">
                        <AlertTriangle />
                        Désaccord
                      </span>
                    )}
                  </div>
                  <p>
                    {v.feedback === 'All tool constraint checks passed'
                      ? 'Les permissions ont été respectées.'
                      : v.feedback}
                  </p>
                </div>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}

function BatchMatrix({
  details,
  currentId,
  select,
}: {
  details: RunDetail[]
  currentId: string
  select: (id: string) => void
}) {
  const scenarios = useMemo(() => {
    const map = new Map<string, string>()
    for (const d of details) for (const o of d.outcomes) map.set(o.id, o.name)
    return [...map.entries()].map(([id, name]) => ({ id, name }))
  }, [details])

  return (
    <section className="card panel stack compact">
      <div className="row wrap">
        <Layers className="purple" />
        <h2>Comparaison multi-modèles</h2>
        <small>{details.length} modèles du même lot</small>
      </div>
      <div className="matrix-wrap">
        <table className="matrix">
          <thead>
            <tr>
              <th>Scénario</th>
              {details.map((d) => (
                <th key={d.run.id} className={d.run.id === currentId ? 'current' : ''}>
                  <button type="button" className="matrix-head" onClick={() => select(d.run.id)}>
                    <strong>{d.run.model}</strong>
                    <small>
                      {d.run.passed}/{d.run.total}
                      {typeof d.run.score === 'number' ? ' · ' + pct(d.run.score) : ''}
                    </small>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {scenarios.map((s) => (
              <tr key={s.id}>
                <td>{s.name}</td>
                {details.map((d) => {
                  const o = d.outcomes.find((x) => x.id === s.id)
                  const ms = o ? o.trials.reduce((a, t) => a + t.duration, 0) : 0
                  return (
                    <td key={d.run.id} className={d.run.id === currentId ? 'current' : ''}>
                      {o ? (
                        <div className="row matrix-cell">
                          <Status value={o.status} />
                          <small>{(ms / 1000).toFixed(1)} s</small>
                        </div>
                      ) : (
                        <small>—</small>
                      )}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function TrendChart({ runs, onSelect }: { runs: Run[]; onSelect: (id: string) => void }) {
  const series = useMemo(
    () =>
      [...runs]
        .filter((r) => ['passed', 'failed'].includes(r.status) && r.total > 0)
        .reverse()
        .slice(-24),
    [runs],
  )
  const [hover, setHover] = useState<Run>()
  if (series.length < 2) return null

  const w = 640
  const h = 150
  const padL = 36
  const padR = 16
  const padT = 16
  const padB = 26
  const innerW = w - padL - padR
  const innerH = h - padT - padB
  const x = (i: number) => padL + (series.length === 1 ? innerW / 2 : (i / (series.length - 1)) * innerW)
  const y = (rate: number) => padT + (1 - Math.max(0, Math.min(1, rate))) * innerH

  const passPoints = series.map((r, i) => `${x(i).toFixed(1)},${y(r.passed / r.total).toFixed(1)}`).join(' ')
  const hasScores = series.filter((r) => typeof r.score === 'number').length >= 2
  const scorePoints = hasScores
    ? series
        .map((r, i) =>
          typeof r.score === 'number' ? `${x(i).toFixed(1)},${y(r.score).toFixed(1)}` : null,
        )
        .filter(Boolean)
        .join(' ')
    : ''

  const sameDay =
    new Date(series[0].started).toDateString() ===
    new Date(series[series.length - 1].started).toDateString()
  const axisStamp = (iso: string) =>
    new Date(iso).toLocaleString(
      'fr-FR',
      sameDay ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short' },
    )

  return (
    <section className="card panel stack compact trend-card">
      <div className="row wrap">
        <h2>Évolution des performances</h2>
        <div className="row end trend-legend">
          <small className="row">
            <i className="swatch pass" /> Réussite
          </small>
          {hasScores && (
            <small className="row">
              <i className="swatch score" /> Score moyen
            </small>
          )}
        </div>
      </div>
      <svg className="trend-svg" viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Courbe d’évolution">
        {[0, 0.5, 1].map((v) => (
          <g key={v}>
            <line x1={padL} x2={w - padR} y1={y(v)} y2={y(v)} className="grid-line" />
            <text x={padL - 8} y={y(v) + 4} textAnchor="end" className="axis-label">
              {Math.round(v * 100)}%
            </text>
          </g>
        ))}
        {series.map((r, i) =>
          i > 0 && r.agentHash !== series[i - 1].agentHash ? (
            <line
              key={'chg-' + r.id}
              x1={x(i)}
              x2={x(i)}
              y1={padT}
              y2={h - padB}
              className="agent-tick"
            />
          ) : null,
        )}
        {scorePoints && <polyline fill="none" points={scorePoints} className="line-score" />}
        <polyline fill="none" points={passPoints} className="line-pass" />
        {series.map((r, i) => {
          const rate = r.passed / r.total
          return (
            <g
              key={r.id}
              className="trend-point"
              onMouseEnter={() => setHover(r)}
              onMouseLeave={() => setHover(undefined)}
              onClick={() => onSelect(r.id)}
            >
              {r.pinned && <circle cx={x(i)} cy={y(rate)} r="8" className="pin-ring" />}
              <circle
                cx={x(i)}
                cy={y(rate)}
                r={hover?.id === r.id ? '6' : '4.2'}
                className={r.status === 'passed' ? 'dot-pass' : 'dot-fail'}
              >
                <title>
                  {stamp(r)} · {r.passed}/{r.total} ({pct(rate)}) · {r.model} · agent {r.agentHash}
                  {r.label ? ' · ' + r.label : ''}
                </title>
              </circle>
            </g>
          )
        })}
        <text x={padL} y={h - 6} className="axis-label">
          {axisStamp(series[0].started)}
        </text>
        <text x={w - padR} y={h - 6} textAnchor="end" className="axis-label">
          {axisStamp(series[series.length - 1].started)}
        </text>
      </svg>
      <small className="hint">
        {hover
          ? `${stamp(hover)}${hover.label ? ' · ' + hover.label : ''} — ${hover.passed}/${hover.total} (${pct(hover.passed / hover.total)}) · ${hover.model} · agent ${hover.agentHash}`
          : 'Cliquez sur un point pour ouvrir l’exécution. Les traits verticaux indiquent un changement de version de l’agent.'}
      </small>
    </section>
  )
}

export function Results({
  history,
  state,
  view,
  notify,
  queue = [],
  busy = false,
  hasActive = false,
  onRerun,
  onRegrade,
  onImprove,
  onRestore,
  onRunsChanged,
}: {
  history: boolean
  state: ReturnType<typeof useRuns>
  view: (id: string, compareWith?: string) => void
  notify: Notify
  queue?: QueuedRun[]
  busy?: boolean
  hasActive?: boolean
  onRerun?: (ids?: string[], label?: string) => void
  onRegrade?: (detail: RunDetail) => void
  onImprove?: (detail: RunDetail) => void
  onRestore?: (detail: RunDetail) => void
  onRunsChanged?: () => void
}) {
  const { runs, current, baseline, compare, setCompare, batchDetails, patchRun, removeRun } = state
  const [filter, setFilter] = useState<'all' | 'failed' | 'passed' | 'changed' | 'regressed' | 'improved'>(
    'all',
  )
  const [diffResponses, setDiffResponses] = useState(false)
  const [copied, setCopied] = useState(false)
  const [editingMeta, setEditingMeta] = useState(false)
  const [labelDraft, setLabelDraft] = useState('')
  const [noteDraft, setNoteDraft] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<Run>()
  const [modelFilter, setModelFilter] = useState('')
  const [hidePartial, setHidePartial] = useState(false)

  useEffect(() => {
    setFilter('all')
    setEditingMeta(false)
    setCopied(false)
  }, [current?.run.id])

  if (!runs.length && !current)
    return (
      <div className="card empty">
        {history ? <History /> : <ChartNoAxesColumn />}
        <h2>Aucune exécution</h2>
        <p>Lancez un scénario ou le playbook complet pour consulter les verdicts.</p>
      </div>
    )

  if (history) {
    const models = [...new Set(runs.map((r) => r.model))].sort()
    const hasPartial = runs.some((r) => r.partial)
    const filtered = runs.filter((r) => {
      if (modelFilter && r.model !== modelFilter) return false
      if (hidePartial && r.partial) return false
      return true
    })
    return (
      <div className="stack">
        <TrendChart runs={filtered} onSelect={(id) => view(id)} />
        {(models.length > 1 || hasPartial) && (
          <div className="row wrap actions">
            {models.length > 1 && (
              <select
                aria-label="Filtrer par modèle"
                className="compact-select"
                value={modelFilter}
                onChange={(e) => setModelFilter(e.target.value)}
              >
                <option value="">Tous les modèles</option>
                {models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            )}
            {hasPartial && (
              <label className="row keep-settings">
                <input type="checkbox" checked={hidePartial} onChange={(e) => setHidePartial(e.target.checked)} />
                Masquer les exécutions partielles
              </label>
            )}
            <small className="end">
              {filtered.length} exécution{filtered.length > 1 ? 's' : ''}
            </small>
          </div>
        )}
        <div className="card">
          {filtered.map((r, idx) => {
            const prev = filtered
              .slice(idx + 1)
              .find((x) => ['passed', 'failed'].includes(x.status) && x.total === r.total)
            const delta =
              prev && ['passed', 'failed'].includes(r.status) ? r.passed - prev.passed : undefined
            return (
              <div className="row history-item" key={r.id}>
                <button className="row history grow" onClick={() => view(r.id)}>
                  <Status value={r.status} />
                  <span className="history-date">
                    <strong>{stamp(r)}</strong>
                    {r.label && <small className="truncate">{r.label}</small>}
                  </span>
                  <span className="mono">Agent {r.agentHash}</span>
                  <span className="truncate">{r.model}</span>
                  <span className="row history-tags">
                    {r.pinned && <span className="pill accent">Référence</span>}
                    {r.partial && <span className="pill">Partiel</span>}
                    {r.regradedFrom && <span className="pill">Ré-évalué</span>}
                    {r.batchId && <span className="pill">Lot</span>}
                  </span>
                  <b className="history-score">
                    {r.passed}/{r.total}
                    {delta !== undefined && delta !== 0 && (
                      <small className={delta > 0 ? 'positive' : 'danger'}>
                        {delta > 0 ? '+' + delta : delta}
                      </small>
                    )}
                  </b>
                  <ChevronRight />
                </button>
                <div className="row history-actions">
                  {['passed', 'failed'].includes(r.status) && (
                    <button
                      type="button"
                      className={'icon' + (r.pinned ? ' pinned' : '')}
                      title={r.pinned ? 'Retirer comme référence' : 'Définir comme référence'}
                      aria-label={r.pinned ? 'Retirer comme référence' : 'Définir comme référence'}
                      onClick={() => void patchRun(r.id, { pinned: !r.pinned }).catch((e) => notify(e.message))}
                    >
                      {r.pinned ? <PinOff /> : <Pin />}
                    </button>
                  )}
                  {r.status !== 'running' && (
                    <button
                      type="button"
                      className="icon danger"
                      title="Supprimer cette exécution"
                      aria-label="Supprimer cette exécution"
                      onClick={() => setDeleteTarget(r)}
                    >
                      <Trash2 />
                    </button>
                  )}
                </div>
              </div>
            )
          })}
          {!filtered.length && <p className="empty">Aucune exécution ne correspond aux filtres.</p>}
        </div>
        {deleteTarget && (
          <Dialog title="Supprimer cette exécution ?" close={() => setDeleteTarget(undefined)}>
            <p>
              Les résultats et journaux du {stamp(deleteTarget)} seront supprimés définitivement. Le playbook et
              l’agent ne sont pas modifiés.
            </p>
            <footer>
              <button className="btn" onClick={() => setDeleteTarget(undefined)}>
                Annuler
              </button>
              <button
                className="btn destructive"
                onClick={() =>
                  void removeRun(deleteTarget.id)
                    .then(() => {
                      setDeleteTarget(undefined)
                      onRunsChanged?.()
                    })
                    .catch((e) => notify(e.message))
                }
              >
                Supprimer
              </button>
            </footer>
          </Dialog>
        )}
      </div>
    )
  }

  if (!current) return <p>Chargement…</p>
  const { run, book, outcomes } = current
  const running = run.status === 'running'
  const others = runs.filter((r) => r.id !== run.id && ['passed', 'failed'].includes(r.status))
  const pinnedRun = others.find((r) => r.pinned)
  const prevRun = others[0]
  const failedIds = outcomes.filter((o) => o.status === 'failed').map((o) => o.id)
  const all = [...outcomes, ...(baseline?.outcomes ?? []).filter((t) => !outcomes.some((o) => o.id === t.id))]

  const rows = all.map((o) => {
    const before = baseline?.outcomes.find((t) => t.id === o.id)
    const now = outcomes.find((t) => t.id === o.id)
    const oldCase = baseline?.book.scenarios.find((s) => s.id === o.id)
    const newCase = book.scenarios.find((s) => s.id === o.id)
    const different =
      !!oldCase &&
      !!newCase &&
      !!baseline &&
      (oldCase.prompt !== newCase.prompt ||
        oldCase.graders.length !== newCase.graders.length ||
        oldCase.graders.some(
          (g, i) => g.type !== newCase.graders[i].type || graderSummary(g) !== graderSummary(newCase.graders[i]),
        ) ||
        sharedChanged(book, baseline.book) ||
        book.trials !== baseline.book.trials ||
        book.timeout !== baseline.book.timeout ||
        book.provider !== baseline.book.provider ||
        evaluationPlan(book, [newCase]).judges.join() !==
          evaluationPlan(baseline.book, [oldCase]).judges.join())
    const changed = !different && !!before && !!now && now.status !== before.status
    const improved = changed && now!.status === 'passed'
    const regressed = changed && now!.status !== 'passed'
    return { o, before, now, different, changed, improved, regressed }
  })

  const stats = {
    improved: rows.filter((r) => r.improved).length,
    regressed: rows.filter((r) => r.regressed).length,
    unchanged: rows.filter((r) => baseline && !r.different && r.before && r.now && !r.changed).length,
    different: rows.filter((r) => r.different).length,
  }
  const agentDiffStats = baseline ? diffStats(diffLines(baseline.agent, current.agent)) : undefined

  const visibleRows = rows.filter((r) => {
    if (filter === 'failed') return r.now?.status === 'failed' || r.now?.status === 'error'
    if (filter === 'passed') return r.now?.status === 'passed'
    if (filter === 'changed') return r.changed
    if (filter === 'regressed') return r.regressed
    if (filter === 'improved') return r.improved
    return true
  })

  async function copyMarkdown() {
    if (!current) return
    try {
      await navigator.clipboard.writeText(buildMarkdownReport(current, baseline))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      notify('Impossible de copier dans le presse-papiers.')
    }
  }

  return (
    <div className="stack">
      <section className="card panel stack">
        <div className="row wrap">
          <Status value={run.status} />
          <h2>{running ? 'Évaluation en cours' : run.passed + ' / ' + run.total + ' scénarios réussis'}</h2>
          {typeof run.score === 'number' && <span className="pill">Score {pct(run.score)}</span>}
          {run.pinned && <span className="pill accent">Référence</span>}
          {run.partial && (
            <span className="pill">
              Partiel{run.suiteTotal ? ` (${run.total}/${run.suiteTotal})` : ''}
            </span>
          )}
          {run.regradedFrom && <span className="pill">Ré-évalué</span>}
          <small>{stamp(run)}</small>
          <small className="row">
            <Clock3 />
            {duration(run)}
          </small>
        </div>

        {!running && (
          <div className="row wrap actions result-actions">
            {failedIds.length > 0 && onRerun && (
              <button
                className="btn primary"
                disabled={busy || hasActive}
                onClick={() => onRerun(failedIds, 'Relance des échecs')}
              >
                <RotateCw />
                Relancer les échecs ({failedIds.length})
              </button>
            )}
            {failedIds.length > 0 && onImprove && (
              <button className="btn violet" disabled={busy} onClick={() => onImprove(current)}>
                <Sparkles />
                Améliorer l’agent
              </button>
            )}
            {onRerun && !failedIds.length && (
              <button className="btn" disabled={busy || hasActive} onClick={() => onRerun()}>
                <RotateCw />
                Relancer
              </button>
            )}
            {['passed', 'failed'].includes(run.status) && onRegrade && (
              <button
                className="btn"
                disabled={busy || hasActive}
                title="Ré-appliquer les graders et juges actuels sur ces réponses sans relancer l’agent"
                onClick={() => onRegrade(current)}
              >
                <Scale />
                Ré-évaluer
              </button>
            )}
            {['passed', 'failed'].includes(run.status) && (
              <button
                className="btn"
                title={run.pinned ? 'Retirer comme référence' : 'Définir comme référence'}
                onClick={() => void patchRun(run.id, { pinned: !run.pinned }).catch((e) => notify(e.message))}
              >
                {run.pinned ? <PinOff /> : <Pin />}
                {run.pinned ? 'Épinglé' : 'Épingler'}
              </button>
            )}
            <button
              className="btn"
              onClick={() => {
                setLabelDraft(run.label ?? '')
                setNoteDraft(run.note ?? '')
                setEditingMeta(!editingMeta)
              }}
            >
              <Pencil />
              {run.label ? 'Note' : 'Annoter'}
            </button>
            {outcomes.length > 0 && (
              <>
                <button className="btn" onClick={() => void copyMarkdown()}>
                  {copied ? <Check /> : <Copy />}
                  {copied ? 'Copié' : 'Markdown'}
                </button>
                <a className="btn end" href={'/api/runs/' + run.id + '/report'}>
                  <Download />
                  Rapport JSON
                </a>
              </>
            )}
          </div>
        )}

        {running && (
          <div className="row wrap actions">
            <button
              className="btn danger"
              onClick={() =>
                request('runs/' + run.id + '/stop', 'POST', { all: false }).catch((e) => notify(e.message))
              }
            >
              <Square />
              Arrêter
            </button>
            {queue.length > 0 && (
              <button
                className="btn destructive"
                onClick={() =>
                  request('runs/' + run.id + '/stop', 'POST', { all: true }).catch((e) => notify(e.message))
                }
              >
                Arrêter tout le lot ({queue.length + 1})
              </button>
            )}
            {queue.length > 0 && (
              <small className="end">
                En attente : {queue.map((q) => q.model).join(', ')}
              </small>
            )}
          </div>
        )}

        {running && run.progress && (
          <div className="progress-panel stack compact">
            <div className="row wrap">
              <strong>
                {run.progress.completed} / {run.progress.total} scénarios terminés
              </strong>
              {run.progress.currentTask && (
                <small className="truncate">
                  En cours : {run.progress.currentTask}
                  {run.progress.trials && run.progress.trials > 1
                    ? ` (essai ${run.progress.currentTrial ?? 1}/${run.progress.trials})`
                    : ''}
                </small>
              )}
              <small className="end">Modèle : {run.model}</small>
            </div>
            <div className="progress-track" role="progressbar" aria-valuenow={run.progress.completed} aria-valuemax={run.progress.total}>
              <div
                className="progress-fill"
                style={{
                  width:
                    (run.progress.total ? Math.round((run.progress.completed / run.progress.total) * 100) : 0) +
                    '%',
                }}
              />
            </div>
            <div className="progress-tasks">
              {run.progress.tasks.map((t) => (
                <div className="row" key={t.id}>
                  <Status value={t.status} />
                  <span className="truncate">{t.name}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {(run.label || run.note) && !editingMeta && (
          <div className="run-note">
            {run.label && <strong>{run.label}</strong>}
            {run.note && <p>{run.note}</p>}
          </div>
        )}

        {editingMeta && (
          <form
            className="stack compact run-note-form"
            onSubmit={(e) => {
              e.preventDefault()
              void patchRun(run.id, {
                label: labelDraft.trim() || null,
                note: noteDraft.trim() || null,
              })
                .then(() => setEditingMeta(false))
                .catch((err) => notify(err.message))
            }}
          >
            <label>
              Étiquette
              <input
                maxLength={80}
                placeholder="Ex. v2 — règle de retour clarifiée"
                value={labelDraft}
                onChange={(e) => setLabelDraft(e.target.value)}
              />
            </label>
            <label>
              Note
              <textarea
                rows={2}
                maxLength={2000}
                placeholder="Observations, hypothèse testée…"
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
              />
            </label>
            <div className="row actions">
              <button type="button" className="btn" onClick={() => setEditingMeta(false)}>
                Annuler
              </button>
              <button className="btn primary">Enregistrer</button>
            </div>
          </form>
        )}

        {run.error && <p className="danger">{run.error}</p>}

        {run.summary?.passHatK && run.summary.passHatK.length > 1 && (
          <p>
            Fiabilité multi-essais ·{' '}
            {run.summary.passHatK.map((v, i) => `pass^${i + 1} = ${pct(v)}`).join(' · ')}
          </p>
        )}

        {current.usage && current.usage.length > 0 && (
          <p>
            Requêtes comptabilisées par Waza ·{' '}
            {current.usage
              .map((u) => u.model + ' (' + u.requests + (u.regrade ? ', ré-éval' : '') + ')')
              .join(', ')}
          </p>
        )}

        <details>
          <summary>
            Version de l’agent · {run.agentHash} · {book.model}
          </summary>
          <div className="row wrap" style={{ marginBottom: 10 }}>
            <p className="grow">
              {book.provider === 'ollama' ? 'Ollama' : 'GitHub Copilot'} · Évaluateurs{' '}
              {evaluationPlan(book, book.scenarios).judges.join(', ') || 'aucun'} · Essais {book.trials}
              {book.parallel ? ` · Parallèle (${book.workers ?? 3})` : ''}
              {book.graders?.length ? ` · ${book.graders.length} règle(s) globale(s)` : ''}
            </p>
            {onRestore && !running && (
              <button type="button" className="btn" onClick={() => onRestore(current)}>
                <RotateCcw />
                Restaurer cet agent
              </button>
            )}
          </div>
          <pre>{current.agent}</pre>
        </details>

        <details open={running || run.status === 'error'}>
          <summary>Journal Waza</summary>
          <pre>{current.log || 'Démarrage…'}</pre>
        </details>

        {!!outcomes.length && others.length > 0 && (
          <div className="compare-bar row wrap">
            <label className="grow">
              Comparer avec
              <select value={compare} onChange={(e) => setCompare(e.target.value)}>
                <option value="">Aucune comparaison</option>
                {others.map((r) => (
                  <option key={r.id} value={r.id}>
                    {stamp(r)}
                    {r.label ? ' · ' + r.label : ''} · {r.agentHash} · {r.model} · {r.passed}/{r.total} réussis
                    {r.pinned ? ' ★' : ''}
                  </option>
                ))}
              </select>
            </label>
            <div className="row wrap actions">
              {pinnedRun && compare !== pinnedRun.id && (
                <button type="button" className="btn" onClick={() => setCompare(pinnedRun.id)}>
                  <Pin />
                  Référence
                </button>
              )}
              {prevRun && compare !== prevRun.id && (
                <button type="button" className="btn" onClick={() => setCompare(prevRun.id)}>
                  <GitCompareArrows />
                  Précédent
                </button>
              )}
            </div>
          </div>
        )}

        {baseline && (
          <>
            <div className="delta-banner">
              <div>
                <small>Réussite</small>
                <strong>
                  {baseline.run.passed}/{baseline.run.total} → {run.passed}/{run.total}
                  {baseline.run.total > 0 && run.total > 0 && (
                    <span
                      className={
                        run.passed / run.total > baseline.run.passed / baseline.run.total
                          ? 'positive'
                          : run.passed / run.total < baseline.run.passed / baseline.run.total
                            ? 'danger'
                            : ''
                      }
                    >
                      {' '}
                      ({run.passed / run.total >= baseline.run.passed / baseline.run.total ? '+' : ''}
                      {Math.round((run.passed / run.total - baseline.run.passed / baseline.run.total) * 100)} %)
                    </span>
                  )}
                </strong>
              </div>
              {typeof baseline.run.score === 'number' && typeof run.score === 'number' && (
                <div>
                  <small>Score moyen</small>
                  <strong>
                    {pct(baseline.run.score)} → {pct(run.score)}
                    <span
                      className={
                        run.score > baseline.run.score
                          ? 'positive'
                          : run.score < baseline.run.score
                            ? 'danger'
                            : ''
                      }
                    >
                      {' '}
                      ({run.score >= baseline.run.score ? '+' : ''}
                      {Math.round((run.score - baseline.run.score) * 100)} %)
                    </span>
                  </strong>
                </div>
              )}
              <div>
                <small>Évolutions</small>
                <div className="row wrap delta-pills">
                  <span className={stats.improved ? 'pill ok' : 'pill'}>
                    {stats.improved ? '+' + stats.improved : '0'} amélioration{stats.improved > 1 ? 's' : ''}
                  </span>
                  <span className={stats.regressed ? 'pill bad' : 'pill'}>
                    {stats.regressed} régression{stats.regressed > 1 ? 's' : ''}
                  </span>
                  <span className="pill">{stats.unchanged} inchangé{stats.unchanged > 1 ? 's' : ''}</span>
                  {stats.different > 0 && <span className="pill warn">{stats.different} modifié{stats.different > 1 ? 's' : ''}</span>}
                </div>
              </div>
              <div>
                <small>Durée</small>
                <strong>
                  {duration(baseline.run)} → {duration(run)}
                </strong>
              </div>
            </div>
            <details>
              <summary className="diff-summary">
                Diff de l’agent · {baseline.run.agentHash} → {run.agentHash}{' '}
                {agentDiffStats && (agentDiffStats.added || agentDiffStats.removed) ? (
                  <>
                    <span className="diff-stat add">+{agentDiffStats.added}</span>{' '}
                    <span className="diff-stat del">−{agentDiffStats.removed}</span>
                  </>
                ) : (
                  <span className="pill">Identique</span>
                )}
              </summary>
              <DiffView
                before={baseline.agent}
                after={current.agent}
                showMeta={false}
                emptyLabel="Les deux exécutions ont utilisé exactement le même fichier agent."
              />
            </details>
          </>
        )}
      </section>

      {batchDetails.length >= 2 && (
        <BatchMatrix details={batchDetails} currentId={run.id} select={(id) => view(id)} />
      )}

      {!running && (rows.length > 1 || baseline) && (
        <div className="row wrap actions">
          <div className="chips row wrap" role="group" aria-label="Filtrer les résultats">
            {(
              [
                ['all', `Tous (${rows.length})`],
                ['failed', `Échecs (${rows.filter((r) => r.now?.status === 'failed' || r.now?.status === 'error').length})`],
                ['passed', `Réussis (${rows.filter((r) => r.now?.status === 'passed').length})`],
                ...(baseline
                  ? ([
                      ['changed', `Changements (${stats.improved + stats.regressed})`],
                      ['regressed', `Régressions (${stats.regressed})`],
                      ['improved', `Améliorations (${stats.improved})`],
                    ] as const)
                  : []),
              ] as const
            ).map(([key, text]) => (
              <button
                key={key}
                type="button"
                className={'chip' + (filter === key ? ' active' : '')}
                onClick={() => setFilter(key)}
              >
                {text}
              </button>
            ))}
          </div>
          {baseline && (
            <button
              type="button"
              className={'btn end' + (diffResponses ? ' primary' : '')}
              onClick={() => setDiffResponses(!diffResponses)}
            >
              <FileDiff />
              Diff réponses
            </button>
          )}
        </div>
      )}

      {visibleRows.map(({ o, before, now, different, changed }, i) => {
        const flaky = !!now?.stats?.flaky
        const disagreed = outcomeHasDisagreement(now)
        return (
          <details className="card result" key={run.id + o.id} open={i === 0 || !!changed || now?.status === 'failed'}>
            <summary>
              <span className="result-title">{o.name}</span>{' '}
              {flaky && <span className="pill warn">Instable</span>}{' '}
              {disagreed && <span className="pill warn">Désaccord</span>}{' '}
              {different && <span className="warning">Conditions différentes</span>}{' '}
              {changed && (
                <span className={now!.status === 'passed' ? 'positive' : 'danger'}>
                  {now!.status === 'passed' ? 'Amélioration' : 'Régression'}
                </span>
              )}
              <Status value={now?.status ?? 'skipped'} />
            </summary>
            <div className="reports">
              {baseline && <Report outcome={before} detail={baseline} />}
              <Report outcome={now} detail={current} other={before} showDiff={!!baseline && diffResponses} />
            </div>
          </details>
        )
      })}
      {!running && rows.length > 0 && visibleRows.length === 0 && (
        <div className="card empty compact">
          <p>Aucun résultat ne correspond au filtre sélectionné.</p>
          <button className="btn" onClick={() => setFilter('all')}>
            Afficher tous les résultats
          </button>
        </div>
      )}
    </div>
  )
}
