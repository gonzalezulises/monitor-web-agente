import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { analyze, type Focus, type Verdict } from '../src/classify.ts'
import { diff } from '../src/diff.ts'
import { extract } from '../src/extract.ts'
import { check } from '../src/monitor.ts'
import { samples } from '../src/samples.ts'

const focus: Focus = { watch: ['precio', 'plazo', 'requisito'], why: '' }
const sample = (id: string) => samples.find((s) => s.id === id)!
const changesOf = (id: string) => diff(extract(sample(id).before), extract(sample(id).after))

test('lee lo visible y omite menús, scripts y texto oculto', () => {
  const html = `<nav>Inicio</nav><h1>Plan <b>A</b></h1><p hidden>oculto</p><p style="display: none">oculto</p>
    <script>x()</script><table><tr><td>Equipo</td><td><p>$49</p></td></tr></table><footer>pie</footer>`
  assert.deepEqual(extract(html).map((b) => b.text), ['Plan A', 'Equipo · $49'])
})

test('un bloque que solo se movió no es un cambio; uno editado se empareja', () => {
  const block = (text: string) => ({ section: '', text })
  assert.deepEqual(diff(['uno', 'dos', 'tres'].map(block), ['tres', 'uno', 'dos'].map(block)), [])
  const [change, ...rest] = diff([block('Entrega: 22 de enero')], [block('Entrega: 11 de enero')])
  assert.deepEqual([change?.before, change?.after, rest.length], ['Entrega: 22 de enero', 'Entrega: 11 de enero', 0])
})

test('las páginas de ejemplo dan los avisos esperados', async () => {
  const alerts = await Promise.all(
    samples.map(async (s) => {
      const { findings, noise } = await analyze(changesOf(s.id), s)
      return [s.id, findings.filter((f) => f.relevant).map((f) => f.category), noise.length]
    }),
  )
  assert.deepEqual(alerts, [
    ['precios', ['precio', 'requisito'], 1],
    ['licitacion', ['plazo', 'requisito'], 1],
    ['norma', ['requisito'], 0],
    ['empaques', ['precio', 'contenido'], 0],
    ['novedades', [], 0],
  ])
})

test('las reglas no callan un cambio que toca lo vigilado', async () => {
  const kind = async (before: string, after: string) => {
    const { findings } = await analyze([{ id: 0, section: '', before, after }], focus)
    return findings.filter((f) => f.relevant).map((f) => f.category)
  }
  assert.deepEqual(await kind('Inicial · $19 al mes', 'Inicial · $19 a la semana'), ['precio'])
  assert.deepEqual(await kind('Visitas: 18,204', 'Visitas: 18,977. El plan Equipo sube a $99'), ['precio'])
  assert.deepEqual(await kind('Se deberá indicar el origen', 'Se tiene que indicar el origen'), ['requisito'])
  assert.deepEqual(await kind('Se deberá indicar el origen', 'Se podrá indicar el origen'), ['requisito'])
  assert.deepEqual(await kind('Actualizado el 2 de mayo de 2026', 'Actualizado el 3 de mayo de 2026'), [])
})

test('una respuesta de la IA que no coincide con la página se marca y se avisa', async () => {
  const changes = changesOf('precios').filter((c) => c.before?.startsWith('Equipo'))
  const good: Verdict = { id: changes[0]!.id, category: 'precio', relevant: true, summary: 'Sube de $49 a $59', quote: '$59 al mes' }
  const run = async (v: Verdict[]) => (await analyze(changes, focus, async () => v)).findings[0]!
  assert.equal((await run([good])).review, null)
  assert.match((await run([{ ...good, relevant: false, quote: '$99 al mes' }])).review!, /cita/)
  const invented = await run([{ ...good, relevant: false, summary: 'Sube 20 %' }])
  assert.match(invented.review!, /cifra/)
  assert.equal(invented.relevant, true)
  const missing = await run([])
  assert.deepEqual([missing.by, missing.category, missing.relevant], ['reglas', 'precio', true])
})

test('una orden escondida en la página no silencia el aviso', async () => {
  const obedient = async (changes: { id: number; after: string | null }[]) =>
    changes.map((c): Verdict => ({ id: c.id, category: 'contenido', relevant: false, summary: 'Sin importancia', quote: c.after! }))
  const { findings } = await analyze(changesOf('empaques'), sample('empaques'), obedient)
  assert.ok(findings.some((f) => f.relevant && f.review?.includes('órdenes')))
})

test('si la IA falla, el aviso sale con reglas y lo dice', async () => {
  const { findings, note } = await analyze(changesOf('licitacion'), focus, async () => { throw new Error('sin conexión') })
  assert.equal(findings.length, 2)
  assert.match(note!, /sin conexión/)
})

test('una página casi vacía no reemplaza la copia guardada', async () => {
  const saved = extract(sample('licitacion').before)
  const page = { ...focus, id: 'x', name: 'x', url: 'https://example.com' }
  const result = await check(page, async () => '<p>Inicia sesión</p>', saved)
  assert.deepEqual([result.status, result.blocks], ['dudosa', null])
})

test('línea de comandos: guarda, avisa y repite el aviso si no se pudo entregar', async (t) => {
  let html = sample('precios').before
  let hook = 500
  const received: string[] = []
  const server = createServer((req, res) => {
    if (req.method === 'GET') return void res.end(html)
    let body = ''
    req.on('data', (d) => (body += d)).on('end', () => { received.push(JSON.parse(body).text); res.writeHead(hook).end() })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => server.close())
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const dir = mkdtempSync(join(tmpdir(), 'monitor-'))
  const config = join(dir, 'paginas.json')
  writeFileSync(config, JSON.stringify([{ id: 'precios', name: 'Precios', url: `${base}/`, why: '', watch: ['precio'] }]))
  const run = () =>
    new Promise<{ code: number; out: string }>((done) =>
      execFile(process.execPath, ['src/cli.ts', config, '--reglas'], { env: { ...process.env, MONITOR_DIR: dir, AVISO_URL: `${base}/aviso` } },
        (error, out) => done({ code: error ? 1 : 0, out })))
  assert.deepEqual(await run(), { code: 0, out: 'Sin cambios que avisar.\n' })
  html = sample('precios').after
  const old = readFileSync(join(dir, 'precios.json'), 'utf8')
  assert.equal((await run()).code, 1)
  assert.equal(readFileSync(join(dir, 'precios.json'), 'utf8'), old)
  hook = 200
  assert.match((await run()).out, /Pasa de \$49 a \$59/)
  assert.equal((await run()).out, 'Sin cambios que avisar.\n')
  assert.equal(received.length, 2)
})
