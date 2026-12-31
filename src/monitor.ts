import { z } from 'zod'
import { analyze, CATEGORIES, type Analysis, type Classifier } from './classify.ts'
import { diff } from './diff.ts'
import { extract, type Block } from './extract.ts'

export const pageSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/, 'usa minúsculas, números y guiones'),
  name: z.string(),
  url: z.url({ protocol: /^https?$/ }),
  why: z.string(),
  watch: z.array(z.enum(CATEGORIES)).min(1),
})
export type Page = z.infer<typeof pageSchema>
export const configSchema = z.array(pageSchema).min(1).refine((p) => new Set(p.map((x) => x.id)).size === p.length, 'hay un id repetido')

export type Result = { page: Page; blocks: Block[] | null; status: 'primera' | 'revisada' | 'dudosa' | 'error'; message: string | null; analysis: Analysis | null }

export async function check(page: Page, html: () => Promise<string>, saved: Block[] | null, classifier?: Classifier): Promise<Result> {
  const fail = (status: 'dudosa' | 'error', message: string): Result => ({ page, blocks: null, status, message, analysis: null })
  let blocks: Block[]
  try {
    blocks = extract(await html())
  } catch (error) {
    return fail('error', (error as Error).message)
  }
  // Una página de error o de acceso no debe leerse como «borraron todo» ni reemplazar la copia buena.
  if (!blocks.length || (saved && blocks.length < saved.length * 0.3)) return fail('dudosa', `Se leyeron ${blocks.length} bloques; antes, ${saved?.length ?? 0}`)
  if (!saved) return { page, blocks, status: 'primera', message: null, analysis: null }
  return { page, blocks, status: 'revisada', message: null, analysis: await analyze(diff(saved, blocks), page, classifier) }
}

/** Texto del aviso, o null si no hay nada que contar. */
export function digest(results: Result[]): string | null {
  const parts = results.flatMap((r) => {
    if (r.status === 'error' || r.status === 'dudosa') return [`${r.page.name}: no se pudo revisar. ${r.message}\n${r.page.url}`]
    const alerts = r.analysis?.findings.filter((f) => f.relevant) ?? []
    if (!alerts.length) return []
    const lines = alerts.map((f) => `- [${f.category}] ${f.summary}${f.review ? ` (revisar: ${f.review})` : ''}\n  «${f.quote}»`)
    return [[r.page.name, ...lines, r.page.url, ...(r.analysis!.note ? [r.analysis!.note] : [])].join('\n')]
  })
  return parts.length ? parts.join('\n\n') : null
}
