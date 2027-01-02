// Release build only. A single file keeps local patches usable with no server.
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { readFileSync, writeFileSync } from 'node:fs'

const text = path => readFileSync(path, 'utf8').replace(/\r\n?/g, '\n')
const data = (path, type) => `data:${type};base64,${readFileSync(path).toString('base64')}`
const sha = (bytes, format) => createHash('sha256').update(bytes).digest(format)

export function standalone(script) {
  const logo = data('app/mark.svg', 'image/svg+xml')
  const font = data('app/onest.woff2', 'font/woff2')
  const css = text('app/editor.css').replace('onest.woff2', font)
  if (!script.trim() || /<\/script/i.test(script) || /<\/style/i.test(css)) {
    throw new Error('Cannot inline the editor bundle')
  }
  const policy = [
    "default-src 'none'", `script-src 'sha256-${sha(script, 'base64')}'`,
    "style-src 'unsafe-inline'", 'font-src data:', 'img-src blob: data:',
    "connect-src 'none'", "base-uri 'none'", "form-action 'none'",
  ].join('; ')
  const notices = ['LICENSE', 'NOTICE.md', 'app/Onest-OFL.txt'].map(text).join('\n')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  const html = text('index.html')
    .replace(/^ +<meta property="og:.*\n/gm, '')
    .replace(/<meta http-equiv="Content-Security-Policy" [^>]+>/,
      `<meta http-equiv="Content-Security-Policy" content="${policy}">`)
    .replace('href="./"', 'href="#zero"')
    .replaceAll('app/mark.svg', logo)
    .replace(/<link rel="stylesheet" href="app\/editor\.css(?:\?v=[\d.]+)?">/, () => `<style>${css}</style>`)
    .replace(/<script type="module" src="app\/editor\.mjs(?:\?v=[\d.]+)?"><\/script>/,
      () => `<script type="module">${script}</script>`)
    .replace('Local processing · No uploads', 'Offline editor · No uploads')
    .replace('</body>', () => `<pre hidden id="licenses">${notices}</pre>\n</body>`)
  if (!html.includes(policy) || !html.includes(script) || !html.includes(font) ||
      !html.includes(logo) || !html.includes(notices) || /(?:href|src)="app\//.test(html)) {
    throw new Error('Offline editor is incomplete. Check the asset references in index.html.')
  }
  return html
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const html = standalone(text('dist/editor.js'))
  writeFileSync('dist/patchfilm.html', html)
  writeFileSync('dist/SHA256SUMS', `${sha(html, 'hex')}  patchfilm.html\n`)
  console.log(`Wrote dist/patchfilm.html (${Buffer.byteLength(html)} bytes)`)
}
