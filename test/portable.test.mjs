import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { standalone } from '../scripts/portable.mjs'

test('the offline document contains its assets and license notices', () => {
  const html = standalone('console.log("demo")')
  assert.match(html, /data:font\/woff2;base64,d09GMg/)
  assert.match(html, /data:image\/svg\+xml;base64,/)
  assert.doesNotMatch(html, /<(?:link|script|img)\b[^>]+(?:href|src)="(?!data:)/i)
  assert.doesNotMatch(html, /@import|<meta property="og:/)
  assert.match(html, /Copyright \(c\) 2026 KAMI/)
  assert.match(html, /Copyright \(c\) 2018 James Garbutt/)
  assert.match(html, /SIL OPEN FONT LICENSE/)
})

test('the script hash covers exactly the bundled text, including replacement tokens', () => {
  const script = 'const format = "$& $1 $$"\n'
  const html = standalone(script)
  const hash = createHash('sha256').update(script).digest('base64')
  assert.ok(html.includes(`script-src 'sha256-${hash}'`))
  assert.ok(html.includes("connect-src 'none'"))
  assert.ok(html.includes(`<script type="module">${script}</script>`))
  assert.equal(standalone(script), html)
})

test('rejects empty scripts or embedded closing tags', () => {
  for (const source of ['', ' \n', 'const tag = "</ScRiPt>"']) {
    assert.throws(() => standalone(source), /Cannot inline/)
  }
})
