import { useMemo, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Sparkles,
  Plus,
  MessageSquareText,
  Copy,
  Trash2,
  ArrowUp,
  ArrowDown,
  Play,
  GripVertical,
  Search,
  Tag,
  X,
  ShieldCheck,
  EyeOff,
  Eye,
  CheckCircle2,
  XCircle,
  CircleAlert,
  ChevronsUpDown,
} from 'lucide-react'
import { newGrader, graderProblem, definitions } from '../shared/graders.js'
import { GraderList, GraderFields, Criteria } from './graders.js'
import { newScenario } from '../shared/examples.js'
import { isEnabled, type Book, type GeneratedPlaybook, type Info, type Provider, type Scenario } from '../shared/types.js'
import { request, type Edit } from './api.js'
import { Copilot, Dialog, Menu, ModelPicker } from './ui.js'
import { AgentPicker, readAgentInfo, type AgentState } from './agents.js'

function TagEditor({ tags = [], change }: { tags?: string[]; change: (next: string[] | undefined) => void }) {
  const [draft, setDraft] = useState('')
  function add(raw: string) {
    const clean = raw
      .split(',')
      .map((s) => s.trim().toLowerCase().replace(/[\x00-\x1f,]/g, '').slice(0, 40))
      .filter(Boolean)
    if (!clean.length) return
    const next = [...tags]
    for (const item of clean) {
      if (!next.includes(item) && next.length < 10) next.push(item)
    }
    change(next.length ? next : undefined)
    setDraft('')
  }
  function remove(value: string) {
    const next = tags.filter((t) => t !== value)
    change(next.length ? next : undefined)
  }
  return (
    <div className="tag-editor">
      <div className="row wrap tag-list">
        <Tag className="tag-icon" />
        {tags.map((t) => (
          <span className="pill tag" key={t}>
            {t}
            <button
              type="button"
              className="tag-x"
              aria-label={'Retirer le tag ' + t}
              onClick={() => remove(t)}
            >
              <X />
            </button>
          </span>
        ))}
        {tags.length < 10 && (
          <input
            className="tag-input"
            aria-label="Ajouter un tag"
            placeholder={tags.length ? '+ tag' : 'Ajouter un tag (Entrée)…'}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ',') {
                e.preventDefault()
                add(draft)
              } else if (e.key === 'Backspace' && !draft && tags.length) {
                remove(tags[tags.length - 1])
              }
            }}
            onBlur={() => {
              if (draft.trim()) add(draft)
            }}
          />
        )}
      </div>
    </div>
  )
}

export function Scenarios({
  book,
  edit,
  open,
  setOpen,
  generate,
  run,
  runMany,
  statuses,
  jumpToResult,
}: {
  book: Book
  edit: Edit
  open: string
  setOpen: (id: string) => void
  generate: (grader?: number) => void
  run: (id: string) => void
  runMany?: (ids: string[], label?: string) => void
  statuses?: Record<string, string>
  jumpToResult?: () => void
}) {
  const rows = book.scenarios
  const shared = book.graders ?? []
  const [remove, setRemove] = useState<Scenario>()
  const [dragging, setDragging] = useState(-1)
  const [over, setOver] = useState(-1)
  const [sharedOpen, setSharedOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [tagFilter, setTagFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'failed' | 'passed' | 'disabled'>('all')
  const [allExpanded, setAllExpanded] = useState(false)

  const allTags = useMemo(() => {
    const set = new Set<string>()
    for (const s of rows) for (const t of s.tags ?? []) set.add(t)
    return [...set].sort((a, b) => a.localeCompare(b, 'fr'))
  }, [rows])

  const hasStatuses = statuses && Object.keys(statuses).length > 0
  const failedIds = useMemo(
    () => (statuses ? rows.filter((s) => isEnabled(s) && statuses[s.id] === 'failed').map((s) => s.id) : []),
    [rows, statuses],
  )
  const disabledCount = useMemo(() => rows.filter((s) => !isEnabled(s)).length, [rows])
  const filtering = !!(query.trim() || tagFilter || statusFilter !== 'all')
  const showToolbar = rows.length >= 3 || allTags.length > 0 || disabledCount > 0 || !!hasStatuses

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return rows
      .map((s, i) => ({ s, i }))
      .filter(({ s }) => {
        if (tagFilter && !s.tags?.includes(tagFilter)) return false
        if (statusFilter === 'disabled' && isEnabled(s)) return false
        if (statusFilter === 'failed' && statuses?.[s.id] !== 'failed') return false
        if (statusFilter === 'passed' && statuses?.[s.id] !== 'passed') return false
        if (!needle) return true
        return (
          s.name.toLowerCase().includes(needle) ||
          s.prompt.toLowerCase().includes(needle) ||
          (s.tags?.some((t) => t.toLowerCase().includes(needle)) ?? false)
        )
      })
  }, [rows, query, tagFilter, statusFilter, statuses])

  function patch(index: number, data: Partial<Scenario>) {
    edit({ scenarios: rows.map((row, i) => (i === index ? { ...row, ...data } : row)) })
  }
  function move(from: number, to: number) {
    if (from === to || from < 0 || to < 0 || to >= rows.length) return
    const next = [...rows]
    next.splice(to, 0, ...next.splice(from, 1))
    edit({ scenarios: next })
  }
  function add(row?: Scenario) {
    const next = row
      ? {
          ...row,
          id: crypto.randomUUID(),
          name: (row.name + ' (copie)').slice(0, 140),
          graders: row.graders.map((g) => ({ ...g, config: { ...g.config } })),
          ...(row.tags?.length ? { tags: [...row.tags] } : {}),
        }
      : newScenario()
    edit({ scenarios: [...rows, next] })
    setAllExpanded(false)
    setOpen(next.id)
    if (filtering) {
      setQuery('')
      setTagFilter('')
      setStatusFilter('all')
    }
    requestAnimationFrame(() => document.getElementById('title-' + next.id)?.focus())
  }
  function toggle(id: string) {
    if (allExpanded) {
      setAllExpanded(false)
      setOpen('')
    } else {
      setOpen(open === id ? '' : id)
    }
  }

  return (
    <div className="editor">
      <div className="row section-head">
        <h2>Scénarios de test</h2>
        <div className="row end actions">
          {rows.length > 1 && (
            <button
              className="btn"
              title={allExpanded ? 'Tout replier' : 'Tout développer'}
              onClick={() => {
                if (allExpanded) {
                  setAllExpanded(false)
                  setOpen('')
                } else {
                  setAllExpanded(true)
                }
              }}
            >
              <ChevronsUpDown />
              {allExpanded ? 'Replier' : 'Déplier'}
            </button>
          )}
          <button className="btn violet" disabled={rows.length >= 100} onClick={() => generate()}>
            <Sparkles />
            Générer
          </button>
          <button className="btn" disabled={rows.length >= 100} onClick={() => add()}>
            <Plus />
            Ajouter
          </button>
        </div>
      </div>

      <section className={'card shared-rules' + (sharedOpen ? ' expanded' : '')}>
        <button
          type="button"
          className="row shared-head"
          aria-expanded={sharedOpen}
          onClick={() => setSharedOpen(!sharedOpen)}
        >
          <ShieldCheck className="purple" />
          <strong>Règles globales</strong>
          <small className="truncate">
            {shared.length
              ? shared.length +
                ' règle' +
                (shared.length > 1 ? 's' : '') +
                ' appliquée' +
                (shared.length > 1 ? 's' : '') +
                ' à chaque scénario'
              : 'Appliquer un grader à toute la suite'}
          </small>
          <span className="end">{sharedOpen ? <ChevronDown /> : <ChevronRight />}</span>
        </button>
        {sharedOpen && (
          <div className="shared-body">
            <GraderList
              graders={shared}
              source={book.source}
              template={false}
              allowEmpty
              heading="Graders partagés"
              labelPrefix="Règle globale "
              change={(graders) => edit({ graders: graders.length ? graders : undefined })}
            />
            {!shared.length && (
              <p className="hint">
                Utile pour vérifier la langue, un budget de jetons ou l’absence de mot interdit sur tous les
                scénarios sans répétition.
              </p>
            )}
          </div>
        )}
      </section>

      {showToolbar && (
        <div className="filter-bar stack compact">
          <div className="row wrap">
            <div className="search-box grow">
              <Search />
              <input
                aria-label="Filtrer les scénarios"
                placeholder="Filtrer par titre, message ou tag…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <button type="button" className="icon" aria-label="Effacer le filtre" onClick={() => setQuery('')}>
                  <X />
                </button>
              )}
            </div>
            {(hasStatuses || disabledCount > 0) && (
              <div className="chips row wrap" role="group" aria-label="Filtrer par statut">
                {(
                  [
                    ['all', 'Tous'],
                    ...(hasStatuses ? ([['passed', 'Réussis'], ['failed', 'Échecs']] as const) : []),
                    ...(disabledCount > 0 ? ([['disabled', `Désactivés (${disabledCount})`]] as const) : []),
                  ] as const
                ).map(([key, text]) => (
                  <button
                    key={key}
                    type="button"
                    className={'chip' + (statusFilter === key ? ' active' : '')}
                    onClick={() => setStatusFilter(key)}
                  >
                    {text}
                  </button>
                ))}
              </div>
            )}
            {runMany && failedIds.length > 0 && !filtering && (
              <button
                type="button"
                className="btn"
                onClick={() => runMany(failedIds, 'Relance des échecs')}
              >
                <Play />
                Relancer les échecs ({failedIds.length})
              </button>
            )}
            {runMany && filtering && visible.length > 0 && (
              <button
                type="button"
                className="btn"
                onClick={() =>
                  runMany(
                    visible.map((v) => v.s.id),
                    tagFilter ? 'Tag : ' + tagFilter : 'Sélection filtrée',
                  )
                }
              >
                <Play />
                Exécuter le filtre ({visible.length})
              </button>
            )}
          </div>
          {allTags.length > 0 && (
            <div className="chips row wrap" role="group" aria-label="Filtrer par tag">
              <Tag className="tag-icon" />
              <button
                type="button"
                className={'chip' + (!tagFilter ? ' active' : '')}
                onClick={() => setTagFilter('')}
              >
                Tous les tags
              </button>
              {allTags.map((t) => (
                <button
                  key={t}
                  type="button"
                  className={'chip' + (tagFilter === t ? ' active' : '')}
                  onClick={() => setTagFilter(tagFilter === t ? '' : t)}
                >
                  {t}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {rows.length === 0 && <p>Ajoutez une question ou générez des scénarios à partir d’un objectif.</p>}
      {rows.length > 0 && visible.length === 0 && (
        <div className="card empty compact">
          <p>Aucun scénario ne correspond au filtre actif.</p>
          <button
            className="btn"
            onClick={() => {
              setQuery('')
              setTagFilter('')
              setStatusFilter('all')
            }}
          >
            Réinitialiser les filtres
          </button>
        </div>
      )}
      {visible.map(({ s, i }) => {
        const expanded = allExpanded || open === s.id
        const enabled = isEnabled(s)
        const last = statuses?.[s.id]
        return (
          <article
            className={
              'card case' +
              (expanded ? ' expanded' : '') +
              (!enabled ? ' muted-case' : '') +
              (dragging >= 0 && over === i ? ' drop' : '')
            }
            key={s.id}
            onDragOver={(e) => {
              if (dragging >= 0) {
                e.preventDefault()
                setOver(i)
              }
            }}
            onDrop={(e) => {
              e.preventDefault()
              move(dragging, i)
              setOver(-1)
              setDragging(-1)
            }}
          >
            <div className="row case-head">
              {!filtering && (
                <span
                  className="grip"
                  title="Glisser pour déplacer"
                  draggable
                  onDragStart={(e) => {
                    setDragging(i)
                    e.dataTransfer.setData('text/plain', s.id)
                  }}
                  onDragEnd={() => {
                    setDragging(-1)
                    setOver(-1)
                  }}
                >
                  <GripVertical />
                </span>
              )}
              <button
                className="row case-trigger"
                onClick={() => toggle(s.id)}
                aria-expanded={expanded}
                aria-label={(expanded ? 'Replier ' : 'Ouvrir ') + (s.name || 'le scénario')}
              >
                <span className="case-num">{String(i + 1).padStart(2, '0')}</span>
                {!expanded && <strong className="truncate">{s.name || 'Sans titre'}</strong>}
              </button>
              {expanded && (
                <input
                  className="case-name"
                  id={'title-' + s.id}
                  maxLength={140}
                  aria-label="Titre du scénario"
                  placeholder="Titre du scénario"
                  value={s.name}
                  onChange={(e) => patch(i, { name: e.target.value })}
                />
              )}
              {!expanded && (
                <div className="row case-badges">
                  {!enabled && <span className="pill">Désactivé</span>}
                  {s.tags?.slice(0, 2).map((t) => (
                    <span className="pill tag hide-sm" key={t}>
                      {t}
                    </span>
                  ))}
                  {s.tags && s.tags.length > 2 && (
                    <span className="pill tag hide-sm">+{s.tags.length - 2}</span>
                  )}
                  <small className="rule-note truncate">
                    {s.graders.length === 1
                      ? definitions[s.graders[0].type].title
                      : s.graders.length + ' graders'}
                  </small>
                </div>
              )}
              {last && enabled && (
                <button
                  type="button"
                  className={'icon status-dot ' + last}
                  title={
                    last === 'passed'
                      ? 'Dernier résultat : réussi'
                      : last === 'failed'
                        ? 'Dernier résultat : échec'
                        : 'Dernier résultat : erreur'
                  }
                  aria-label={
                    last === 'passed'
                      ? 'Dernier résultat réussi'
                      : last === 'failed'
                        ? 'Dernier résultat en échec'
                        : 'Dernier résultat en erreur'
                  }
                  onClick={() => jumpToResult?.()}
                >
                  {last === 'passed' ? (
                    <CheckCircle2 />
                  ) : last === 'failed' ? (
                    <XCircle />
                  ) : (
                    <CircleAlert />
                  )}
                </button>
              )}
              <Menu label={'Options du scénario ' + (i + 1)}>
                <button onClick={() => run(s.id)}>
                  <Play />
                  Exécuter ce scénario
                </button>
                <button onClick={() => patch(i, { enabled: enabled ? false : undefined })}>
                  {enabled ? <EyeOff /> : <Eye />}
                  {enabled ? 'Désactiver' : 'Réactiver'}
                </button>
                <button disabled={rows.length >= 100} onClick={() => add(s)}>
                  <Copy />
                  Dupliquer
                </button>
                <button disabled={!i} onClick={() => move(i, i - 1)}>
                  <ArrowUp />
                  Monter
                </button>
                <button disabled={i === rows.length - 1} onClick={() => move(i, i + 1)}>
                  <ArrowDown />
                  Descendre
                </button>
                <button className="danger" onClick={() => setRemove(s)}>
                  <Trash2 />
                  Supprimer
                </button>
              </Menu>
              <button
                className="icon"
                onClick={() => toggle(s.id)}
                aria-label={expanded ? 'Replier' : 'Développer'}
                aria-expanded={expanded}
              >
                {expanded ? <ChevronDown /> : <ChevronRight />}
              </button>
            </div>
            {expanded && (
              <div className="case-body">
                {!enabled && (
                  <p className="hint warning">
                    Ce scénario est désactivé : il sera ignoré lors d’une exécution complète, mais peut encore être
                    lancé seul.
                  </p>
                )}
                <label>
                  <span className="field-label">
                    <MessageSquareText className="blue" />
                    Message utilisateur
                  </span>
                  <textarea
                    maxLength={16000}
                    rows={2}
                    value={s.prompt}
                    placeholder="Quelle question poser à l’agent ?"
                    onChange={(e) => patch(i, { prompt: e.target.value })}
                  />
                </label>
                <TagEditor tags={s.tags} change={(tags) => patch(i, { tags })} />
                <GraderList
                  graders={s.graders}
                  source={book.source}
                  change={(graders) => patch(i, { graders })}
                  suggest={generate}
                />
              </div>
            )}
          </article>
        )
      })}
      {remove && (
        <Dialog title="Supprimer ce scénario ?" close={() => setRemove(undefined)}>
          <p>
            « {remove.name || 'Sans titre'} » sera retiré du playbook. Les résultats passés resteront
            disponibles.
          </p>
          <footer>
            <button className="btn" onClick={() => setRemove(undefined)}>
              Annuler
            </button>
            <button
              className="btn destructive"
              onClick={() => {
                const scenarios = rows.filter((s) => s.id !== remove.id)
                edit({ scenarios })
                if (open === remove.id) setOpen(scenarios[0]?.id ?? '')
                setRemove(undefined)
              }}
            >
              Supprimer
            </button>
          </footer>
        </Dialog>
      )}
    </div>
  )
}

export function Generator({
  book,
  info,
  close,
  insert,
  reference,
  index,
}: {
  book: Book
  info: Info
  close: () => void
  insert: (rows: Scenario[]) => void
  reference?: Scenario
  index?: number
}) {
  const selected = index === undefined ? undefined : reference?.graders[index]
  const [graders, setGraders] = useState(
    selected ? [selected] : (reference?.graders ?? [newGrader('prompt')]),
  )
  const [model, setModel] = useState(book.judges.find(Boolean) || book.model)
  const [goal, setGoal] = useState('')
  const [keep, setKeep] = useState(false)
  const [count, setCount] = useState(1)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<Scenario[]>([])
  const [checked, setChecked] = useState<string[]>([])
  const catalog = info.catalogs[book.provider]
  const message = selected ? reference?.prompt : undefined
  async function generate() {
    setLoading(true)
    setError('')
    try {
      const instructions = book.source ? (await readAgentInfo(book.source)).agent : book.instructions
      const result = await request<Scenario[]>('generate', 'POST', {
        model,
        goal,
        count,
        instructions,
        graders,
        message,
        keep,
        description: book.description,
        provider: book.provider,
      })
      setPreview(result)
      setChecked(result.map((s) => s.id))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }
  return (
    <Dialog
      title={selected ? 'Aide IA · ' + definitions[selected.type].title : 'Générer des scénarios'}
      close={close}
    >
      {preview.length ? (
        <div className="stack">
          {selected ? (
            <>
              <div>
                <strong>Message utilisateur</strong>
                <p>{message}</p>
              </div>
              <div className="rule">
                <strong>Proposition modifiable</strong>
                <GraderFields
                  grader={preview[0].graders[0]}
                  change={(value) => setPreview([{ ...preview[0], graders: [value] }])}
                />
              </div>
              <p>Seuls les réglages de ce grader seront remplacés.</p>
            </>
          ) : (
            preview.map((s) => (
              <label className="preview" key={s.id}>
                <input
                  type="checkbox"
                  checked={checked.includes(s.id)}
                  onChange={(e) =>
                    setChecked(e.target.checked ? [...checked, s.id] : checked.filter((id) => id !== s.id))
                  }
                />
                <span>
                  <span className="row wrap">
                    {s.name}
                    {s.tags?.map((t) => (
                      <span className="pill tag" key={t}>
                        {t}
                      </span>
                    ))}
                  </span>
                  <p>{s.prompt}</p>
                  <Criteria graders={s.graders} />
                </span>
              </label>
            ))
          )}
          {!selected && reference && !reference.name && !reference.prompt && (
            <p>La première proposition cochée complétera le scénario vide.</p>
          )}
          <footer>
            <button className="btn" onClick={() => setPreview([])}>
              Retour
            </button>
            <button
              className="btn primary"
              disabled={!checked.length || (!!selected && !!graderProblem(preview[0].graders[0]))}
              onClick={() => insert(preview.filter((s) => checked.includes(s.id)))}
            >
              {selected ? 'Appliquer la proposition' : 'Ajouter la sélection (' + checked.length + ')'}
            </button>
          </footer>
        </div>
      ) : (
        <div className="stack">
          {selected && (
            <>
              <div>
                <strong>Message utilisateur</strong>
                <p>{message}</p>
              </div>
              {Object.keys(selected.config).length > 0 && (
                <details>
                  <summary>Réglages actuels</summary>
                  <Criteria graders={[selected]} />
                </details>
              )}
            </>
          )}
          <fieldset className="stack generation-fields" disabled={loading}>
            <label>
              {selected ? 'Précisions pour l’IA (facultatif)' : 'Comportement à tester'}
              <textarea
                autoFocus
                maxLength={4000}
                rows={3}
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                placeholder={
                  selected
                    ? 'Ex. Accepter les reformulations et vérifier le délai annoncé…'
                    : 'Ex. Vérifier les cas limites du délai de retour…'
                }
              />
            </label>
            {!selected && <GraderList graders={graders} change={setGraders} />}
            {!selected && graders.some((g) => Object.values(g.config).some((v) => v.trim())) && (
              <label className="row keep-settings">
                <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
                Conserver les conditions déjà remplies pour chaque scénario
              </label>
            )}
            <div className="row split">
              <div>
                <div className="field-label">Modèle de génération</div>
                <ModelPicker label="Modèle de génération" value={model} catalog={catalog} choose={setModel} />
              </div>
              {!selected && (
                <label>
                  Scénarios
                  <select value={count} onChange={(e) => setCount(Number(e.target.value))}>
                    {Array.from({ length: Math.min(10, 100 - book.scenarios.length) }, (_, i) => (
                      <option key={i}>{i + 1}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </fieldset>
          <p>
            Le SDK local enverra les consignes, la description, {selected ? 'le message' : 'l’objectif'} et
            les réglages à {book.provider === 'ollama' ? 'Ollama sur cette machine' : 'GitHub Copilot'}.{' '}
            {selected
              ? 'Vous pourrez modifier la proposition avant de l’appliquer.'
              : 'Vous choisirez les scénarios à ajouter.'}
          </p>
          {error && (
            <p role="alert" className="danger">
              {error}
            </p>
          )}
          <footer>
            <button className="btn" onClick={close}>
              Fermer
            </button>
            <button
              disabled={loading || (!selected && !goal.trim()) || !model}
              className="btn primary"
              onClick={generate}
            >
              <Sparkles />
              {loading ? 'Génération…' : selected ? 'Proposer des conditions' : 'Générer les scénarios'}
            </button>
          </footer>
        </div>
      )}
    </Dialog>
  )
}

export function PlaybookGenerator({
  info,
  agents,
  close,
  create,
}: {
  info: Info
  agents: AgentState
  close: () => void
  create: (draft: {
    name: string
    description: string
    source: string | null
    instructions: string
    provider: Provider
    model: string
    graders: GeneratedPlaybook['graders']
    scenarios: Scenario[]
  }) => Promise<void>
}) {
  const [source, setSource] = useState<string | null>(agents.data?.linked ?? null)
  const [instructions, setInstructions] = useState('')
  const [goal, setGoal] = useState('')
  const [count, setCount] = useState(5)
  const [provider, setProvider] = useState<Provider>('copilot')
  const [model, setModel] = useState('auto')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<GeneratedPlaybook>()
  const [checked, setChecked] = useState<string[]>([])
  const [keepShared, setKeepShared] = useState(true)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const catalog = info.catalogs[provider]

  function switchProvider(next: Provider) {
    setProvider(next)
    setModel(info.catalogs[next].models[0]?.id ?? (next === 'copilot' ? 'auto' : ''))
  }

  async function run() {
    setLoading(true)
    setError('')
    try {
      let text = instructions
      let hasTools = false
      if (source) {
        const res = await readAgentInfo(source)
        text = res.agent
        hasTools = Array.isArray(res.tools) && res.tools.length > 0
      }
      if (!text.trim()) throw new Error('Choisissez un fichier agent ou saisissez des instructions.')
      const generated = await request<GeneratedPlaybook>('generate-playbook', 'POST', {
        provider,
        model,
        instructions: text,
        goal,
        count,
        hasTools,
      })
      setDraft(generated)
      setName(generated.name)
      setDescription(generated.description)
      setChecked(generated.scenarios.map((s) => s.id))
      setKeepShared(generated.graders.length > 0)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }

  async function confirm() {
    if (!draft) return
    setSaving(true)
    setError('')
    try {
      const scenarios = draft.scenarios.filter((s) => checked.includes(s.id))
      await create({
        name: name.trim() || draft.name,
        description: description.trim(),
        source,
        instructions: source ? '' : instructions,
        provider,
        model,
        graders: keepShared ? draft.graders : [],
        scenarios,
      })
      close()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog title="Générer un playbook complet" close={close} wide>
      {draft ? (
        <div className="stack">
          <div className="row split">
            <label className="grow">
              Nom du playbook
              <input maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="grow">
              Description
              <input maxLength={240} value={description} onChange={(e) => setDescription(e.target.value)} />
            </label>
          </div>
          {draft.graders.length > 0 && (
            <label className="preview">
              <input type="checkbox" checked={keepShared} onChange={(e) => setKeepShared(e.target.checked)} />
              <span>
                Inclure {draft.graders.length} règle{draft.graders.length > 1 ? 's' : ''} globale
                {draft.graders.length > 1 ? 's' : ''}
                <Criteria graders={draft.graders} />
              </span>
            </label>
          )}
          <div className="check-list">
            {draft.scenarios.map((s) => (
              <label className="preview" key={s.id}>
                <input
                  type="checkbox"
                  checked={checked.includes(s.id)}
                  onChange={(e) =>
                    setChecked(e.target.checked ? [...checked, s.id] : checked.filter((id) => id !== s.id))
                  }
                />
                <span>
                  <span className="row wrap">
                    {s.name}
                    {s.tags?.map((t) => (
                      <span className="pill tag" key={t}>
                        {t}
                      </span>
                    ))}
                  </span>
                  <p>{s.prompt}</p>
                  <Criteria graders={s.graders} />
                </span>
              </label>
            ))}
          </div>
          {error && (
            <p role="alert" className="danger">
              {error}
            </p>
          )}
          <footer>
            <button className="btn" onClick={() => setDraft(undefined)} disabled={saving}>
              Retour
            </button>
            <button
              className="btn primary"
              disabled={saving || !checked.length || !name.trim()}
              onClick={() => void confirm()}
            >
              <Sparkles />
              Créer le playbook ({checked.length} scénario{checked.length > 1 ? 's' : ''})
            </button>
          </footer>
        </div>
      ) : (
        <div className="stack">
          <fieldset className="stack generation-fields" disabled={loading}>
            <AgentPicker catalog={agents} source={source} choose={setSource} />
            {!source && (
              <label>
                Instructions de l’agent
                <textarea
                  rows={5}
                  maxLength={64000}
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  placeholder="Collez ici les consignes ou le prompt système de votre agent…"
                />
              </label>
            )}
            <label>
              Priorités d’évaluation (facultatif)
              <textarea
                rows={2}
                maxLength={4000}
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                placeholder="Ex. Insister sur les refus, la précision des chiffres et le format JSON…"
              />
            </label>
            <div className="row split">
              <label>
                Fournisseur
                <div className="native">
                  <Copilot />
                  <select
                    aria-label="Fournisseur de génération"
                    value={provider}
                    onChange={(e) => switchProvider(e.target.value as Provider)}
                  >
                    <option value="copilot">GitHub Copilot</option>
                    <option value="ollama">Ollama local</option>
                  </select>
                  <ChevronDown />
                </div>
              </label>
              <div>
                <div className="field-label">Modèle</div>
                <ModelPicker label="Modèle du générateur" catalog={catalog} value={model} choose={setModel} />
              </div>
              <label style={{ maxWidth: 110 }}>
                Scénarios
                <select value={count} onChange={(e) => setCount(Number(e.target.value))}>
                  {[3, 4, 5, 6, 8, 10].map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </label>
            </div>
          </fieldset>
          <p>
            Le SDK Copilot local analysera l’agent pour proposer un titre, des règles globales facultatives et un
            jeu équilibré de scénarios (nominal, limite, sécurité) avec leurs graders et tags.
          </p>
          {error && (
            <p role="alert" className="danger">
              {error}
            </p>
          )}
          <footer>
            <button className="btn" onClick={close}>
              Annuler
            </button>
            <button
              className="btn primary"
              disabled={loading || !model || (!source && !instructions.trim())}
              onClick={() => void run()}
            >
              <Sparkles />
              {loading ? 'Génération du playbook…' : 'Générer le brouillon'}
            </button>
          </footer>
        </div>
      )}
    </Dialog>
  )
}
