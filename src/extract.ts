import { Parser } from 'htmlparser2'

/** Un párrafo, celda o elemento de lista, con el título bajo el que aparece. */
export type Block = { section: string; text: string }

const SKIP = new Set(['script', 'style', 'noscript', 'template', 'svg', 'nav', 'footer', 'head', 'iframe', 'select', 'textarea'])
const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'cite', 'code', 'em', 'i', 'kbd', 'mark', 'q', 's', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'wbr'])
const hidden = (a: Record<string, string>) =>
  'hidden' in a || a['aria-hidden'] === 'true' || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(a.style ?? '')

/** Lee lo que vería una persona: sin menús, pies, scripts ni texto oculto. */
export function extract(html: string): Block[] {
  const blocks: Block[] = []
  let section = ''
  let buffer = ''
  let skipping = 0
  let row = 0
  const flush = (heading = false) => {
    const text = buffer.replace(/\s+/g, ' ').replace(/( · )+$/, '').trim()
    buffer = ''
    if (!text) return
    if (heading) section = text
    blocks.push({ section, text })
  }
  const parser = new Parser({
    onopentag(name, attributes) {
      if (skipping || SKIP.has(name) || hidden(attributes)) return void skipping++
      if (INLINE.has(name)) return
      if (name === 'br' || row) buffer += ' '
      else flush()
      if (name === 'tr') row++
    },
    ontext(text) {
      if (!skipping) buffer += text
    },
    onclosetag(name) {
      if (skipping) return void skipping--
      if (INLINE.has(name) || name === 'br') return
      if (name === 'tr') row--
      if (row) buffer = name === 'td' || name === 'th' ? `${buffer.trimEnd()} · ` : `${buffer} `
      else flush(/^h[1-6]$/.test(name))
    },
  })
  parser.end(html)
  flush()
  return blocks
}
