import { useMemo } from 'react'
import { collapseDiff, diffLines, diffStats, diffWords } from '../shared/diff.js'

export function DiffView({
  before,
  after,
  context = 3,
  emptyLabel = 'Aucune différence.',
  showMeta = true,
}: {
  before: string
  after: string
  context?: number
  emptyLabel?: string
  showMeta?: boolean
}) {
  const { chunks, stats } = useMemo(() => {
    const lines = diffLines(before, after)
    return { chunks: collapseDiff(lines, context), stats: diffStats(lines) }
  }, [before, after, context])

  if (!stats.added && !stats.removed) {
    return <p className="hint">{emptyLabel}</p>
  }

  return (
    <div className="diff-wrap">
      {showMeta && (
        <div className="diff-meta row">
          <span className="diff-stat add">+{stats.added}</span>
          <span className="diff-stat del">−{stats.removed}</span>
          <small>
            {stats.added + stats.removed} ligne{stats.added + stats.removed > 1 ? 's' : ''} modifiée
            {stats.added + stats.removed > 1 ? 's' : ''}
          </small>
        </div>
      )}
      <div className="diff-code" role="region" aria-label="Différences ligne par ligne">
        {chunks.map((chunk, idx) =>
          chunk.type === 'skip' ? (
            <div className="diff-skip" key={'s-' + idx}>
              ⋯ {chunk.count} ligne{chunk.count > 1 ? 's' : ''} identique{chunk.count > 1 ? 's' : ''} ⋯
            </div>
          ) : (
            <div className={'diff-line ' + chunk.type} key={idx}>
              <span className="diff-ln">{chunk.oldLine ?? ''}</span>
              <span className="diff-ln">{chunk.newLine ?? ''}</span>
              <span className="diff-sign">{chunk.type === 'add' ? '+' : chunk.type === 'del' ? '−' : ' '}</span>
              <span className="diff-text">{chunk.text || ' '}</span>
            </div>
          ),
        )}
      </div>
    </div>
  )
}

export function WordDiff({ before, after }: { before: string; after: string }) {
  const parts = useMemo(() => diffWords(before, after), [before, after])
  if (before === after) return <p className="response">{after || 'Aucune réponse.'}</p>
  return (
    <p className="response word-diff">
      {parts.map((part, i) =>
        part.type === 'same' ? (
          <span key={i}>{part.text}</span>
        ) : part.type === 'add' ? (
          <ins key={i}>{part.text}</ins>
        ) : (
          <del key={i}>{part.text}</del>
        ),
      )}
    </p>
  )
}
