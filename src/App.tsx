import { useEffect, useRef, useState } from 'react'
import { byRules, isNoise, verify, type Finding } from './classify.ts'
import { diff, pieces, type Change, type Piece } from './diff.ts'
import { extract } from './extract.ts'
import { samples, type Sample } from './samples.ts'

type Report = { sample: Sample; blocks: number; findings: Finding[]; noise: Change[] }

function review(sample: Sample, after: string): Report {
  const now = extract(after)
  const changes = diff(extract(sample.before), now)
  const real = changes.filter((c) => !isNoise(c))
  return { sample, blocks: now.length, noise: changes.filter(isNoise), findings: verify(real, real.map((c) => byRules(c, sample)), sample, 'reglas') }
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

const fromUrl = () => samples.find((s) => s.id === new URLSearchParams(location.search).get('pagina')) ?? samples[0]!

export function App() {
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [picked, setPicked] = useState(fromUrl)
  const title = useRef<HTMLHeadingElement>(null)
  const editor = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const sync = () => setPicked(fromUrl())
    addEventListener('popstate', sync)
    return () => removeEventListener('popstate', sync)
  }, [])
  const pick = (sample: Sample) => {
    if (sample !== picked) history.pushState(null, '', sample === samples[0] ? location.pathname : `?pagina=${sample.id}`)
    setPicked(sample)
    // En pantallas angostas el informe queda debajo de la lista.
    if (matchMedia('(max-width: 900px)').matches) title.current?.scrollIntoView()
  }

  const reports = samples.map((s) => review(s, edits[s.id] ?? s.after))
  const current = reports.find((r) => r.sample === picked)!
  const alerts = reports.reduce((t, r) => t + r.findings.filter((f) => f.relevant).length, 0)
  const total = reports.reduce((t, r) => t + r.findings.length + r.noise.length, 0)
  const relevant = current.findings.filter((f) => f.relevant)
  const quiet = current.findings.filter((f) => !f.relevant)

  return (
    <>
      <header className="top wrap">
        <h1>Monitor web con IA</h1>
        <p>Compara cada página con su versión anterior y avisa solo de los cambios que importan, con la cita que los respalda. En esta demo clasifican reglas; el programa completo usa Claude.</p>
      </header>
      <main className="wrap">
        <div className="board">
          <nav aria-label="Páginas vigiladas">
            <h2>
              {count(alerts, 'aviso', 'avisos')} <span>de {count(total, 'cambio', 'cambios')} en {samples.length} páginas</span>
            </h2>
            <ul>
              {reports.map((r) => {
                const n = r.findings.filter((f) => f.relevant).length
                return (
                  <li key={r.sample.id}>
                    <button type="button" aria-pressed={r === current} onClick={() => pick(r.sample)}>
                      <b>{r.sample.name}</b>
                      <small>{n ? count(n, 'aviso', 'avisos') : 'Sin avisos'}</small>
                    </button>
                  </li>
                )
              })}
            </ul>
          </nav>

          <section className="report" aria-labelledby="page-title">
            <h2 id="page-title" ref={title}>{picked.name}</h2>
            <p className="why">
              {picked.why}. Se vigila: {picked.watch.join(', ')}.
            </p>
            <div>
              {relevant.length === 0 && (
                <p className="empty">
                  {current.findings.length + current.noise.length === 0
                    ? 'La página es igual a la versión anterior.'
                    : 'Hubo cambios, pero ninguno en lo que se vigila.'}
                </p>
              )}
              <ul className="alerts">
                {relevant.map((f) => (
                  <Alert key={f.id} finding={f} />
                ))}
              </ul>
            </div>
            {quiet.length + current.noise.length > 0 && (
              <details>
                <summary>{count(quiet.length + current.noise.length, 'cambio descartado', 'cambios descartados')}</summary>
                <ul>
                  {quiet.map((f) => (
                    <li key={f.id}>
                      <q>{f.change.after ?? f.change.before}</q> No toca lo que se vigila.
                    </li>
                  ))}
                  {current.noise.map((c) => (
                    <li key={c.id}>
                      <q>{c.after ?? c.before}</q> Es un contador o una fecha de actualización.
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        </div>

        <section className="edit" aria-labelledby="edit-title">
          <div>
            <h2 id="edit-title">Cambia la página</h2>
            <p>
              Este es el código de la versión de hoy. Edita un precio, una fecha o un párrafo: el resultado se recalcula arriba. Se
              leyeron {current.blocks} bloques de texto.
            </p>
            <p>
              Nada sale del navegador. El programa completo se corre en la línea de comandos y comprueba cada respuesta de Claude contra
              el texto de la página.
            </p>
            {picked.id in edits && (
              <button type="button" className="ghost" onClick={() => {
                  setEdits(({ [picked.id]: _, ...rest }) => rest)
                  editor.current?.focus()
                }}>
                Restaurar la página
              </button>
            )}
          </div>
          <label>
            <span className="result" id="edit-result" role="status">
              <b>{relevant.length ? count(relevant.length, 'aviso', 'avisos') : 'Sin avisos'}</b>
              {relevant.map((f) => ` · ${f.summary}`).join('')}
            </span>
            <span>Versión de hoy</span>
            <textarea
              spellCheck={false}
              ref={editor}
              aria-describedby="edit-result"
              rows={16}
              value={edits[picked.id] ?? picked.after}
              onChange={(e) => setEdits({ ...edits, [picked.id]: e.target.value })}
            />
          </label>
        </section>
      </main>
      <footer className="wrap foot">
        Páginas ficticias. Demo de <a href="https://gonzalezulises.github.io/">Ulises González</a> ·{' '}
        <a href="https://github.com/gonzalezulises/monitor-web-agente">Código en GitHub</a>
      </footer>
    </>
  )
}

function Alert({ finding: { category, summary, review, change } }: { finding: Finding }) {
  const { before, after } = change
  const [old, fresh] = before !== null && after !== null ? pieces(before, after) : [before, after].map((t) => (t === null ? null : [{ text: t, changed: false }]))
  return (
    <li>
      <span className="tag">{category}</span>
      <h3>{summary}</h3>
      {review && <p className="flag">Para revisar: {review.toLowerCase()}.</p>}
      <dl>
        <Side label="Antes" list={old} empty="No estaba en la página" />
        <Side label="Hoy" list={fresh} empty="Ya no está en la página" />
      </dl>
    </li>
  )
}

function Side({ label, list, empty }: { label: string; list: Piece[] | null | undefined; empty: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{list ? list.map((p, i) => (p.changed ? <mark key={i}>{p.text} </mark> : `${p.text} `)) : <i>{empty}</i>}</dd>
    </div>
  )
}
