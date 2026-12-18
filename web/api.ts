import type { Book, Run, Saved, Info, QueuedRun } from '../shared/types.js'
import { useEffect, useState, useRef, useCallback } from 'react'

export async function request<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  const res = await fetch(
    '/api/' + path,
    data === undefined
      ? method === 'GET'
        ? {}
        : { method }
      : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) },
  )
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new Error(body.error || 'Le serveur local n’a pas pu traiter la demande.')
  }
  return res.json()
}

export type Notify = (message: string) => void
export type Edit = (changes: Partial<Book>) => void
type Initial = { books: Saved[]; active?: Run; queue?: QueuedRun[]; latest?: Record<string, Run> }

export function useWorkspace(notify: Notify) {
  const [info, setInfo] = useState<Info>()
  const [list, setList] = useState<Saved[]>([])
  const [book, setBook] = useState<Book>()
  const [active, setActive] = useState<Run>()
  const [queue, setQueue] = useState<QueuedRun[]>([])
  const [latest, setLatest] = useState<Record<string, Run>>({})
  const [status, setStatus] = useState('Enregistré')
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const draft = useRef<Book | undefined>(undefined)
  const saved = useRef<Saved | undefined>(undefined)
  const pending = useRef<Promise<void> | undefined>(undefined)
  const timer = useRef<number | undefined>(undefined)

  const select = useCallback((value?: Saved) => {
    draft.current = value?.book
    saved.current = value
    setBook(value?.book)
    setStatus('Enregistré')
  }, [])
  const refresh = useCallback(async () => {
    setRefreshing(true)
    try {
      setInfo(await request<Info>('info'))
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setRefreshing(false)
    }
  }, [notify])
  const syncBooks = useCallback(async () => {
    try {
      const data = await request<Initial>('books')
      setActive(data.active)
      setQueue(data.queue ?? [])
      setLatest(data.latest ?? {})
    } catch {}
  }, [])
  useEffect(() => {
    void refresh()
    request<Initial>('books')
      .then(({ books, active, queue, latest }) => {
        setList(books)
        select(books.find((b) => b.book.id === active?.bookId) ?? books[0])
        setActive(active)
        setQueue(queue ?? [])
        setLatest(latest ?? {})
        setLoaded(true)
      })
      .catch((e) => notify(e.message))
    const guard = (e: BeforeUnloadEvent) => {
      if (draft.current !== saved.current?.book) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [])

  // Serialize revisions even when the next edit arrives during a write.
  async function flush() {
    window.clearTimeout(timer.current)
    if (pending.current) await pending.current
    while (draft.current && draft.current !== saved.current?.book) {
      if (pending.current) {
        await pending.current
        continue
      }
      const value = draft.current
      pending.current = request<Saved>('books', 'PUT', {
        book: value,
        revision: saved.current?.revision ?? 0,
      })
        .then((result) => {
          saved.current = { ...result, book: value }
          setList((items) => items.map((item) => (item.book.id === value.id ? saved.current! : item)))
          if (draft.current === value) setStatus('Enregistré')
        })
        .catch((e) => {
          setStatus('Non enregistré')
          throw e
        })
        .finally(() => {
          pending.current = undefined
        })
      await pending.current
    }
    return saved.current
  }
  const edit: Edit = (changes) => {
    if (!draft.current) return
    draft.current = { ...draft.current, ...changes }
    setBook(draft.current)
    setStatus('Enregistrement…')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void flush().catch((e) => notify(e.message)), 450)
  }
  const perform = useCallback(
    async (action: () => Promise<void>) => {
      setBusy(true)
      try {
        await action()
      } catch (e) {
        notify((e as Error).message)
      } finally {
        setBusy(false)
      }
    },
    [notify],
  )
  async function create(value: Book) {
    await flush()
    const item = await request<Saved>('books', 'PUT', { book: value, revision: 0 })
    setList((items) => [item, ...items])
    select(item)
  }
  function adopt(item: Saved) {
    setList((items) => [item, ...items])
    select(item)
  }
  async function remove() {
    const item = await flush()
    if (!item) return
    await request('books/' + item.book.id, 'DELETE', { revision: item.revision })
    const next = list.filter((row) => row.book.id !== item.book.id)
    setList(next)
    select(next[0])
    setLatest((prev) => {
      const copy = { ...prev }
      delete copy[item.book.id]
      return copy
    })
  }
  return {
    info,
    list,
    book,
    active,
    setActive,
    queue,
    setQueue,
    latest,
    setLatest,
    syncBooks,
    status,
    busy,
    loaded,
    refreshing,
    refresh,
    flush,
    edit,
    perform,
    create,
    adopt,
    remove,
    select,
  }
}
