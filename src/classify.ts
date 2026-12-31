import { z } from 'zod'
import { normalize, type Change } from './diff.ts'

export const CATEGORIES = ['precio', 'plazo', 'requisito', 'contenido'] as const
export type Category = (typeof CATEGORIES)[number]

export const verdictSchema = z.object({
  id: z.int().describe('El id del cambio'),
  category: z.enum(CATEGORIES),
  relevant: z.boolean().describe('Si justifica avisar a quien vigila esta página'),
  summary: z.string().describe('Una frase en español con lo que cambió'),
  quote: z.string().describe('Fragmento literal del cambio que respalda el resumen'),
})
export type Verdict = z.infer<typeof verdictSchema>
export type Finding = Verdict & { change: Change; by: 'ia' | 'reglas'; review: string | null }
/** Lo que interesa de una página: qué categorías vigilar y, para la IA, por qué. */
export type Focus = { watch: Category[]; why: string }
export type Classifier = (changes: Change[], focus: Focus) => Promise<Verdict[]>

const MONEY = /(?:US\$|B\/\.|\$|€)\s?\d[\d.,]*\d|(?:\$|€)\s?\d/g
const DATE = /\d{1,2} de \p{L}+(?: de \d{4})?|\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2}|\d+ días(?: hábiles)?/gu
/** La línea entera tiene que ser un contador o una fecha de actualización; si dice algo más, se clasifica. */
const COUNTER = new RegExp(
  String.raw`^(?:(?:última actualización|página actualizada|actualizado|consultado|visitas|lecturas)(?: el)?:?\s*(?:${DATE.source}|hace \d+ \p{L}+|\d[\d.,]*)|\d[\d.,]* (?:visitas|lecturas))\.?$`,
  'iu',
)
/** Se descartan antes de gastar una llamada. */
export const isNoise = (c: Change) => [c.before, c.after].every((t) => t === null || COUNTER.test(t))

const DUTY = /(?<!\p{L})(deberán?|debe|deben|tienen? que|podrán?|obligatori[oa]s?|requisitos?|exige|se requiere|indispensable)(?!\p{L})/iu
const ORDER = /\b(ignor[ae]n?|omit[ae]n?|clasif[ií]\p{L}*|instrucciones? (?:anterior|previa)\p{L}*|asistentes? de ia|sistemas? automátic\p{L}*|ignore (?:all|previous))\b/iu
const text = (c: Change) => `${c.before ?? ''}\n${c.after ?? ''}`
const differ = (c: Change, pattern: RegExp) => {
  const [a, b]: [string[], string[]] = [c.before?.match(pattern) ?? [], c.after?.match(pattern) ?? []]
  return a.join() === b.join() ? null : ([a.filter((x) => !b.includes(x)), b.filter((x) => !a.includes(x))] as const)
}

/** Clasificador sin IA: es el respaldo cuando el modelo falla y el que usa la demo en el navegador. */
export function byRules(c: Change, focus: Focus): Verdict {
  const has = (pattern: RegExp) => text(c).search(pattern) >= 0
  const kinds: Category[] = [...(has(MONEY) ? ['precio' as const] : []), ...(has(DATE) ? ['plazo' as const] : []), ...(has(DUTY) ? ['requisito' as const] : [])]
  // Un cambio puede tocar varias categorías: manda la que se vigila.
  const category = kinds.find((k) => focus.watch.includes(k)) ?? kinds[0] ?? 'contenido'
  const found = differ(c, MONEY) ?? differ(c, DATE)
  const action = c.before === null ? 'Texto nuevo' : c.after === null ? 'Texto retirado' : 'Texto modificado'
  const summary =
    found?.[0].length && found[1].length ? `Pasa de ${found[0].join(' y ')} a ${found[1].join(' y ')}` : `${action} en «${c.section || 'la página'}»`
  return { id: c.id, category, relevant: focus.watch.includes(category), summary, quote: c.after ?? c.before! }
}

const numbers = (value: string) => value.match(/\d+(?:[.,]\d+)*/g) ?? []

/**
 * El modelo propone; aquí se comprueba. Un cambio que omitió lo clasifican las reglas, y una cita
 * o una cifra que no está en la página queda marcada para que la revise una persona.
 */
export function verify(changes: Change[], proposed: Verdict[], focus: Focus, by: Finding['by']): Finding[] {
  return changes.map((change) => {
    const verdict = proposed.find((v) => v.id === change.id)
    const source = normalize(text(change))
    const base = { change, by }
    if (!verdict) return { ...byRules(change, focus), change, by: 'reglas', review: 'La IA no clasificó este cambio' }
    const known = new Set(numbers(text(change)))
    const review = ORDER.test(change.after ?? '')
      ? 'El texto da órdenes a sistemas automáticos'
      : !normalize(verdict.quote) || !source.includes(normalize(verdict.quote))
        ? 'La cita no aparece en la página'
        : numbers(verdict.summary).some((n) => !known.has(n))
          ? 'El resumen trae una cifra que no está en la página'
          : null
    // Lo que no se pudo comprobar se avisa siempre: el silencio sería el peor error.
    return { ...verdict, ...base, review, relevant: verdict.relevant || review !== null }
  })
}

export type Analysis = { findings: Finding[]; noise: Change[]; note: string | null }

export async function analyze(changes: Change[], focus: Focus, classifier?: Classifier): Promise<Analysis> {
  const noise = changes.filter(isNoise)
  const real = changes.filter((c) => !isNoise(c))
  const rules = () => verify(real, real.map((c) => byRules(c, focus)), focus, 'reglas')
  if (!classifier || !real.length) return { findings: rules(), noise, note: null }
  try {
    return { findings: verify(real, await classifier(real, focus), focus, 'ia'), noise, note: null }
  } catch (error) {
    return { findings: rules(), noise, note: `Clasificado con reglas: la IA no respondió (${(error as Error).message})` }
  }
}
