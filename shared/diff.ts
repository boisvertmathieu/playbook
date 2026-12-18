export interface DiffLine {
  type: 'same' | 'add' | 'del'
  text: string
  oldLine?: number
  newLine?: number
}

export type DiffChunk = DiffLine | { type: 'skip'; count: number }

export interface WordPart {
  type: 'same' | 'add' | 'del'
  text: string
}

const MAX_CELLS = 250_000

function lcsDiff<T>(a: T[], b: T[]): { type: 'same' | 'add' | 'del'; value: T }[] {
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length - 1
  let endB = b.length - 1
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--
    endB--
  }
  const midA = a.slice(start, endA + 1)
  const midB = b.slice(start, endB + 1)
  const result: { type: 'same' | 'add' | 'del'; value: T }[] = []
  for (let i = 0; i < start; i++) result.push({ type: 'same', value: a[i] })

  if (midA.length === 0) {
    for (const value of midB) result.push({ type: 'add', value })
  } else if (midB.length === 0) {
    for (const value of midA) result.push({ type: 'del', value })
  } else if (midA.length * midB.length > MAX_CELLS) {
    // Keep UI responsive for very large inputs by showing a plain block replacement for the differing core.
    for (const value of midA) result.push({ type: 'del', value })
    for (const value of midB) result.push({ type: 'add', value })
  } else {
    const m = midA.length
    const n = midB.length
    const dp = new Uint32Array((m + 1) * (n + 1))
    const stride = n + 1
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i * stride + j] =
          midA[i] === midB[j]
            ? dp[(i + 1) * stride + (j + 1)] + 1
            : Math.max(dp[(i + 1) * stride + j], dp[i * stride + (j + 1)])
      }
    }
    let i = 0
    let j = 0
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        result.push({ type: 'same', value: midA[i] })
        i++
        j++
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        result.push({ type: 'del', value: midA[i] })
        i++
      } else {
        result.push({ type: 'add', value: midB[j] })
        j++
      }
    }
    while (i < m) result.push({ type: 'del', value: midA[i++] })
    while (j < n) result.push({ type: 'add', value: midB[j++] })
  }

  for (let i = endA + 1; i < a.length; i++) result.push({ type: 'same', value: a[i] })
  return result
}

function splitLines(text: string): string[] {
  if (!text) return []
  return text.replace(/\r\n/g, '\n').split('\n')
}

export function diffLines(before: string, after: string): DiffLine[] {
  const ops = lcsDiff(splitLines(before), splitLines(after))
  let oldLine = 1
  let newLine = 1
  return ops.map(({ type, value }) => {
    if (type === 'same') return { type, text: value, oldLine: oldLine++, newLine: newLine++ }
    if (type === 'del') return { type, text: value, oldLine: oldLine++ }
    return { type, text: value, newLine: newLine++ }
  })
}

export function collapseDiff(lines: DiffLine[], context = 3): DiffChunk[] {
  const keep = new Uint8Array(lines.length)
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].type === 'same') continue
    const from = Math.max(0, i - context)
    const to = Math.min(lines.length - 1, i + context)
    for (let k = from; k <= to; k++) keep[k] = 1
  }
  const chunks: DiffChunk[] = []
  let skipped = 0
  for (let i = 0; i < lines.length; i++) {
    if (keep[i]) {
      if (skipped > 0) {
        chunks.push({ type: 'skip', count: skipped })
        skipped = 0
      }
      chunks.push(lines[i])
    } else {
      skipped++
    }
  }
  if (skipped > 0) chunks.push({ type: 'skip', count: skipped })
  return chunks
}

export function diffStats(lines: DiffLine[]) {
  let added = 0
  let removed = 0
  for (const line of lines) {
    if (line.type === 'add') added++
    else if (line.type === 'del') removed++
  }
  return { added, removed }
}

export function diffWords(before: string, after: string): WordPart[] {
  const tokenize = (s: string) => s.split(/(\s+)/).filter((part) => part.length > 0)
  const ops = lcsDiff(tokenize(before), tokenize(after))
  const merged: WordPart[] = []
  for (const { type, value } of ops) {
    const prev = merged.at(-1)
    if (prev && prev.type === type) prev.text += value
    else merged.push({ type, text: value })
  }
  return merged
}
