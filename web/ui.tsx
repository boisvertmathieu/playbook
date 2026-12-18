import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  X,
  Ellipsis,
  ChevronDown,
  Check,
  Search,
  Plus,
  SlidersHorizontal,
  Bot,
  Scale,
  RefreshCw,
  RotateCw,
  Timer,
  Zap,
} from 'lucide-react'
import { evaluationPlan, type Book, type Catalog, type Info, type Provider } from '../shared/types.js'
import type { Edit } from './api.js'

export const FormError = createContext('')

export function Dialog({
  title,
  children,
  close,
  wide = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const error = useContext(FormError)
  useEffect(() => {
    const element = ref.current!
    element.showModal()
    return () => element.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={wide ? 'wide' : ''}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="dialog-in">
        <div className="row dialog-head">
          <h2>{title}</h2>
          <button className="icon" onClick={close} aria-label="Fermer">
            <X />
          </button>
        </div>
        {error && (
          <p className="form-error danger" role="alert">
            {error}
          </p>
        )}
        {children}
      </div>
    </dialog>
  )
}

export function usePopup() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', key)
    }
  }, [open])
  return { ref, open, setOpen }
}
export function Menu({ label, children }: { label: string; children: ReactNode }) {
  const { open, setOpen, ref } = usePopup()
  return (
    <div className="popup" ref={ref}>
      <button className="icon" aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Ellipsis />
      </button>
      {open && (
        <div className="options" onClick={() => setOpen(false)}>
          {children}
        </div>
      )}
    </div>
  )
}
export function Copilot() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="19"
      height="19"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden
    >
      <path d="M3 10C3 6 5 3 12 3s9 3 9 7v7c-5 5-13 5-18 0Z" />
      <path d="M3 11c-2 0-2 2-2 3s0 3 2 3m18-6c2 0 2 2 2 3s0 3-2 3M9 14v2m6-2v2" />
      <path d="M4 6c0 5 1 6 5 5 2-.5 3-5 3-6s-6-2-8 1Zm16 0c0 5-1 6-5 5-2-.5-3-5-3-6s6-2 8 1Z" />
    </svg>
  )
}

export function ModelPicker({
  label,
  catalog,
  value,
  choose,
  exclude = [],
}: {
  label: string
  catalog: Catalog
  value: string
  choose: (s: string) => void
  exclude?: string[]
}) {
  const [query, setQuery] = useState('')
  const { open, setOpen, ref } = usePopup()
  const selected = catalog.models.find((m) => m.id === value)
  const options = catalog.models.filter(
    (m) => !exclude.includes(m.id) && (m.id + ' ' + m.name).toLowerCase().includes(query.toLowerCase()),
  )
  const custom = query.trim()
  const valid =
    !!custom &&
    /^[a-zA-Z0-9][a-zA-Z0-9.:_/+-]{0,199}$/.test(custom) &&
    !exclude.includes(custom) &&
    !options.some((m) => m.id === custom)
  function pick(id: string) {
    choose(id)
    setOpen(false)
    setQuery('')
  }
  return (
    <div className="popup model" ref={ref}>
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        className="select"
        onClick={() => {
          setQuery('')
          setOpen(!open)
        }}
      >
        <span className="truncate">{selected?.name || value || 'Choisir un modèle'}</span>
        <ChevronDown />
      </button>
      {open && (
        <div className="options">
          <div className="search">
            <Search />
            <input
              autoFocus
              aria-label="Chercher un modèle"
              placeholder="Rechercher ou saisir un ID"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  if (valid) pick(custom)
                  else if (options.length) pick(options[0].id)
                }
              }}
            />
          </div>
          {options.map((m) => (
            <button type="button" title={m.id} key={m.id} onClick={() => pick(m.id)}>
              <span>
                {m.name}
                {(m.name.toLowerCase() !== m.id.toLowerCase() || m.vendor) && (
                  <small>
                    {[m.name.toLowerCase() !== m.id.toLowerCase() ? m.id : '', m.vendor ?? '']
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                )}
              </span>
              <span className="row model-badges">
                {typeof m.multiplier === 'number' && (
                  <span className="pill">{m.multiplier === 0 ? '0×' : m.multiplier + '×'}</span>
                )}
                {value === m.id && <Check />}
              </span>
            </button>
          ))}
          {valid ? (
            <button type="button" onClick={() => pick(custom)}>
              <Plus />
              Utiliser « {custom} »
            </button>
          ) : (
            options.length === 0 && <small>Saisissez un identifiant de modèle unique.</small>
          )}
        </div>
      )}
    </div>
  )
}

export function Configuration({
  book,
  edit,
  info,
  refresh,
  refreshing,
}: {
  book: Book
  edit: Edit
  info?: Info
  refresh: () => void
  refreshing: boolean
}) {
  const catalog = info?.catalogs[book.provider] ?? { models: [] }
  const [adding, setAdding] = useState(false)
  const judges = book.judges.length ? book.judges : ['']
  function provider(next: Provider) {
    const model = info?.catalogs[next].models[0]?.id ?? (next === 'copilot' ? 'auto' : '')
    edit({ provider: next, model, judges: [model] })
    setAdding(false)
  }
  return (
    <aside className="config card">
      <div className="row config-head">
        <SlidersHorizontal />
        <h2>Configuration</h2>
        <button
          className="icon end"
          title="Actualiser les modèles"
          aria-label="Actualiser les modèles"
          disabled={refreshing}
          onClick={refresh}
        >
          <RefreshCw className={refreshing ? 'spin' : ''} />
        </button>
      </div>
      <div className="config-body">
        <label>
          <span className="row">
            Session Copilot SDK
            {info && catalog.connected !== undefined && (
              <span className={'dot-label end ' + (catalog.connected ? 'ok' : 'off')}>
                <i />
                {catalog.connected
                  ? catalog.models.length + ' modèle' + (catalog.models.length > 1 ? 's' : '')
                  : 'Hors ligne'}
              </span>
            )}
          </span>
          <div className="native">
            <Copilot />
            <select
              aria-label="Fournisseur"
              value={book.provider}
              onChange={(e) => provider(e.target.value as Provider)}
            >
              <option value="copilot">GitHub Copilot</option>
              <option value="ollama">Ollama local</option>
            </select>
            <ChevronDown />
          </div>
        </label>
        {catalog.error && <p className="hint warning">{catalog.error}</p>}
        <div>
          <div className="field-label">
            <Bot />
            Modèle de l’agent
          </div>
          <ModelPicker
            label="Modèle de l’agent"
            catalog={catalog}
            value={book.model}
            choose={(model) => edit({ model })}
          />
        </div>
        {evaluationPlan(book).types.includes('prompt') ? (
          <div>
            <div className="field-label">
              <Scale />
              Modèle évaluateur
            </div>
            {judges.map((judge, i) => (
              <div className="row judge" key={i}>
                <ModelPicker
                  label={'Modèle évaluateur ' + (i + 1)}
                  catalog={catalog}
                  value={judge}
                  exclude={judges.filter((_, j) => i !== j)}
                  choose={(model) => edit({ judges: judges.map((v, j) => (i === j ? model : v)) })}
                />
                {judges.length > 1 && (
                  <button
                    className="icon"
                    aria-label="Retirer cet évaluateur"
                    onClick={() => edit({ judges: judges.filter((_, j) => i !== j) })}
                  >
                    <X />
                  </button>
                )}
              </div>
            ))}
            {adding ? (
              <div className="row judge">
                <ModelPicker
                  label="Évaluateur supplémentaire"
                  catalog={catalog}
                  value=""
                  exclude={judges}
                  choose={(m) => {
                    edit({ judges: [...judges, m] })
                    setAdding(false)
                  }}
                />
                <button className="icon" aria-label="Annuler l’ajout" onClick={() => setAdding(false)}>
                  <X />
                </button>
              </div>
            ) : (
              judges.length < 5 && (
                <button className="link" onClick={() => setAdding(true)}>
                  <Plus /> Ajouter un évaluateur
                </button>
              )
            )}
            <p className="grader-help">Uniquement pour les graders « Juge IA ».</p>
          </div>
        ) : (
          <p className="hint">
            Les graders choisis fonctionnent sans juge IA. Seul l’agent interroge le modèle.
          </p>
        )}
        <div className="divider" />
        <label className="row number">
          <RotateCw />
          Essais par scénario
          <select value={book.trials} onChange={(e) => edit({ trials: Number(e.target.value) })}>
            {Array.from({ length: 10 }, (_, i) => (
              <option key={i} value={i + 1}>
                {i + 1}
              </option>
            ))}
          </select>
        </label>
        <label className="row number">
          <Timer />
          Délai maximal
          <select value={book.timeout} onChange={(e) => edit({ timeout: Number(e.target.value) })}>
            {[30, 60, 120, 180, 300, 600, 1200, 1800].map((v) => (
              <option key={v} value={v}>
                {v} s
              </option>
            ))}
          </select>
        </label>
        <label className="row number">
          <Zap />
          Exécution parallèle
          <input
            type="checkbox"
            className="end"
            checked={!!book.parallel}
            onChange={(e) =>
              edit(e.target.checked ? { parallel: true, workers: book.workers ?? 3 } : { parallel: false })
            }
          />
        </label>
        {book.parallel && (
          <label className="row number">
            <span className="hint">Tâches simultanées</span>
            <select
              aria-label="Tâches simultanées"
              value={book.workers ?? 3}
              onChange={(e) => edit({ workers: Number(e.target.value) })}
            >
              {[2, 3, 4, 6, 8].map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </label>
        )}
        {book.provider === 'copilot' && (book.model === 'auto' || evaluationPlan(book).judges.includes('auto')) && (
          <p className="hint">
            Astuce : fixez un modèle précis plutôt que <code>Auto</code> pour des comparaisons reproductibles.
          </p>
        )}
      </div>
    </aside>
  )
}
