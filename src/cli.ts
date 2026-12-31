/** Uso: node src/cli.ts paginas.json [--reglas]. Con AVISO_URL, además envía el aviso a ese webhook. */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { withClaude } from './claude.ts'
import { check, configSchema, digest, type Page } from './monitor.ts'

const [file, flag] = process.argv.slice(2)
if (!file) {
  console.error('Uso: node src/cli.ts paginas.json [--reglas]')
  process.exit(2)
}
const pages = configSchema.parse(JSON.parse(await readFile(file, 'utf8')))
const folder = process.env.MONITOR_DIR ?? '.monitor'
await mkdir(folder, { recursive: true })
const path = (page: Page) => join(folder, `${page.id}.json`)

async function download(url: string): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { 'user-agent': 'monitor-web-agente/1.0' } })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.text()
}
const saved = async (page: Page) => {
  try {
    return JSON.parse(await readFile(path(page), 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

const results = []
for (const page of pages) results.push(await check(page, () => download(page.url), await saved(page), flag === '--reglas' ? undefined : withClaude))

const message = digest(results)
console.log(message ?? 'Sin cambios que avisar.')
if (message && process.env.AVISO_URL) {
  const response = await fetch(process.env.AVISO_URL, {
    method: 'POST',
    signal: AbortSignal.timeout(20_000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: message }),
  })
  if (!response.ok) throw new Error(`El aviso no se entregó: HTTP ${response.status}`)
}
// Se guarda al final: si el aviso falla, la próxima corrida vuelve a encontrar los mismos cambios.
for (const { page, blocks } of results) {
  if (!blocks) continue
  await writeFile(`${path(page)}.tmp`, JSON.stringify(blocks))
  await rename(`${path(page)}.tmp`, path(page))
}
if (results.some((r) => r.status === 'error' || r.status === 'dudosa')) process.exitCode = 1
