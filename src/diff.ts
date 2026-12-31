import type { Block } from './extract.ts'

export type Change = { id: number; section: string; before: string | null; after: string | null }

export const normalize = (text: string) => text.toLowerCase().replace(/[\s.,;:¡!¿?"'«»“”()]+/g, ' ').trim()
const words = (text: string) => normalize(text).split(' ')

function similarity(a: string, b: string): number {
  const left = new Set(words(a))
  const right = new Set(words(b))
  return (2 * [...left].filter((w) => right.has(w)).length) / (left.size + right.size)
}

/** Subsecuencia común más larga: pares de índices que no cambiaron. */
function common<T>(a: T[], b: T[]): [number, number][] {
  const width = b.length + 1
  const table = new Uint32Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      table[i * width + j] =
        a[i] === b[j] ? table[(i + 1) * width + j + 1]! + 1 : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!)
  const pairs: [number, number][] = []
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) pairs.push([i++, j++])
    else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) i++
    else j++
  }
  return pairs
}

export function diff(before: Block[], after: Block[]): Change[] {
  const a = before.map((b) => normalize(b.text))
  const b = after.map((x) => normalize(x.text))
  const changes: Omit<Change, 'id'>[] = []
  let i = 0
  let j = 0
  for (const [x, y] of [...common(a, b), [a.length, b.length] as const]) {
    // Un bloque que solo cambió de lugar no es una novedad.
    const removed = before.slice(i, x).filter((r) => !b.includes(normalize(r.text)))
    const added = after.slice(j, y).filter((r) => !a.includes(normalize(r.text)))
    for (const old of removed) {
      const best = added.map((n, at) => ({ at, score: similarity(old.text, n.text) })).sort((p, q) => q.score - p.score)[0]
      const match = best && best.score >= 0.5 ? added.splice(best.at, 1)[0]! : null
      changes.push({ section: (match ?? old).section, before: old.text, after: match?.text ?? null })
    }
    for (const fresh of added) changes.push({ section: fresh.section, before: null, after: fresh.text })
    i = x + 1
    j = y + 1
  }
  return changes.map((c, id) => ({ id, ...c }))
}

export type Piece = { text: string; changed: boolean }

/** Palabras que cambiaron dentro de un bloque editado, para resaltarlas. */
export function pieces(before: string, after: string): [Piece[], Piece[]] {
  const a = before.split(' ')
  const b = after.split(' ')
  const same = common(a, b)
  const mark = (list: string[], kept: Set<number>) =>
    list.reduce<Piece[]>((out, text, at) => {
      const changed = !kept.has(at)
      const last = out.at(-1)
      if (last?.changed === changed) last.text += ` ${text}`
      else out.push({ text, changed })
      return out
    }, [])
  return [mark(a, new Set(same.map((p) => p[0]))), mark(b, new Set(same.map((p) => p[1])))]
}
