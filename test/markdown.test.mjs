import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compose } from '../skills/patchfilm/scripts/render.mjs'
import { renderMarkdown } from '../skills/patchfilm/scripts/markdown.mjs'
import { examples } from '../app/examples.mjs'
import { exportPanel } from '../app/export.mjs'

const cli = fileURLToPath(new URL('../skills/patchfilm/scripts/patchfilm.mjs', import.meta.url))
const markdownSource = fileURLToPath(new URL('../skills/patchfilm/scripts/markdown.mjs', import.meta.url))

function runCli(args, input = '') {
  const res = spawnSync(process.execPath, [cli, ...args], { input, encoding: 'utf8', timeout: 10000 })
  assert.ifError(res.error)
  return res
}

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'patchfilm-md-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function fakeDom(t) {
  const downloads = []
  const blobs = new Map()
  let seq = 0
  class El {
    constructor(tag) {
      Object.assign(this, {
        tagName: tag.toUpperCase(),
        children: [],
        innerHTML: '',
        textContent: '',
        download: '',
        href: '',
        onclick: null,
      })
    }
    append(...ns) { this.children.push(...ns) }
    insertBefore(n, ref) {
      const i = this.children.indexOf(ref)
      i < 0 ? this.children.push(n) : this.children.splice(i, 0, n)
    }
    replaceChildren(...ns) { this.children = [...ns] }
    click() { if (this.tagName === 'A') downloads.push({ name: this.download, href: this.href }) }
    remove() {}
  }
  const prev = [globalThis.document, URL.createObjectURL, URL.revokeObjectURL, globalThis.setTimeout]
  Object.assign(globalThis, { document: { body: new El('body'), createElement: tag => new El(tag) }, setTimeout: () => 0 })
  URL.createObjectURL = blob => { const id = `blob:md-${++seq}`; blobs.set(id, blob); return id }
  URL.revokeObjectURL = () => {}
  t.after(() => { [globalThis.document, URL.createObjectURL, URL.revokeObjectURL, globalThis.setTimeout] = prev })
  return { downloads, blobs, panel: new El('div') }
}

function decodeXml(s) {
  return s
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&')
}

function svgPatchLines(film) {
  return Array.from(
    film.svg('patch').matchAll(/<text x="202"[^>]*>(.*?)<\/text>/g),
    match => decodeXml(match[1].replace(/<tspan[^>]*> \[no EOL\]<\/tspan>$/, '').replace(/<[^>]*>/g, '')),
  )
}

// Parse CommonMark fenced code blocks and inline code spans to verify structure
// and prove that user-controlled text never leaks into raw prose/HTML/GFM.
function parseTranscript(md) {
  const lines = md.split('\n')
  const blocks = []
  const headings = []
  const proseLines = []
  const codeSpans = []
  let i = 0
  while (i < lines.length) {
    const open = lines[i].match(/^(`{3,})([a-z]*)$/)
    if (open) {
      const fence = open[1]
      const lang = open[2]
      const body = []
      i++
      let closed = false
      while (i < lines.length) {
        if (lines[i] === fence) {
          closed = true
          i++
          break
        }
        // Any line with up to 3 leading spaces and >= fence.length backticks only would close in CommonMark.
        assert.equal(new RegExp(`^ {0,3}\`{${fence.length},}[ \\t]*$`).test(lines[i]), false, `premature fence close on: ${lines[i]}`)
        body.push(lines[i])
        i++
      }
      assert.equal(closed, true, 'fenced block must close cleanly')
      blocks.push({ fence, lang, body })
      continue
    }
    const line = lines[i]
    if (/^#{1,6} /.test(line)) headings.push(line)
    // Strip properly matched CommonMark code spans on this line.
    let outside = ''
    let j = 0
    while (j < line.length) {
      if (line[j] !== '`') {
        outside += line[j++]
        continue
      }
      let len = 0
      while (line[j + len] === '`') len++
      let k = j + len
      let found = -1
      while (k < line.length) {
        if (line[k] !== '`') {
          k++
          continue
        }
        let closeLen = 0
        while (line[k + closeLen] === '`') closeLen++
        if (closeLen === len) {
          found = k
          break
        }
        k += closeLen
      }
      assert.notEqual(found, -1, `unclosed code span on line: ${line}`)
      let content = line.slice(j + len, found)
      if (content.length >= 2 && content.startsWith(' ') && content.endsWith(' ') && /[^ ]/.test(content)) {
        content = content.slice(1, -1)
      }
      codeSpans.push(content)
      outside += '<CODE>'
      j = found + len
    }
    proseLines.push(outside)
    i++
  }
  return { blocks, headings, prose: proseLines.join('\n'), codeSpans }
}

const allowedHeadings = new Set([
  '### Patch excerpt',
  '### Verification',
  '### Example',
  '### Notes',
])

test('built-in examples render clean Markdown matching compose().markdown() with static headings', () => {
  for (const [name, example] of Object.entries(examples)) {
    const film = compose(example)
    const md = renderMarkdown(example)
    assert.equal(md, film.markdown(), name)
    assert.equal(md.endsWith('\n'), true, name)
    const parsed = parseTranscript(md)
    for (const h of parsed.headings) assert.equal(allowedHeadings.has(h), true, `${name}: ${h}`)
    assert.equal(parsed.blocks[0].lang, 'diff', name)
    assert.equal(md.includes('### Notes'), false, `${name} should have no warnings/notes`)
    assert.doesNotMatch(parsed.prose, /\b(?:PASS|FAIL|passed|failed)\b/i)
  }

  const zero = renderMarkdown(examples.zero)
  assert.match(zero, /- \*\*Title\*\* `Zero is a valid count`/)
  assert.match(zero, /- \*\*File\*\* `src\/counter\.js`/)
  assert.match(zero, /- \*\*Scope\*\* Lines 12–15 · 1 removed, 1 added/)
  assert.match(zero, /- \*\*Check\*\* `formatCount\(0\)`/)
  assert.match(zero, /- \*\*Before\*\* `"—"`/)
  assert.match(zero, /- \*\*After\*\* `"0"`/)

  // Lit example has a shared example and no deletions, so old line 72 is not shown in the film or Markdown.
  const lit = renderMarkdown(examples.lit)
  assert.match(lit, /### Example\n\n- \*\*Name\*\* `button\.js`/)
  assert.match(lit, /New lines 73–77 · 0 removed, 3 added/)
  assert.equal(lit.includes('72'), false)
  assert.deepEqual(parseTranscript(lit).headings, ['### Patch excerpt', '### Verification', '### Example'])
  assert.equal(parseTranscript(lit).blocks.length, 2)
})

test('uses only visible film data: shared horizontal clipping, whitespace markers, no-EOL and zero hidden leakage', () => {
  const prefix = 'secret_prefix_' + 'p'.repeat(110)
  const hiddenHunkDiff = [
    'commit 8f3b21c4a9d7e6f51234567890abcdef12345678',
    'Author: Private <p@corp.invalid>',
    '',
    '    INTERNAL-999',
    '',
    'diff --git a/sec.png b/sec.png',
    'Binary files /dev/null and b/sec.png differ',
    'diff --git a/other.js b/other.js',
    '--- a/other.js',
    '+++ b/other.js',
    '@@ -1 +1 @@',
    '-OTHER_SECRET_A',
    '+OTHER_SECRET_B',
    'diff --git a/old-private.js b/internal/very/deep/secret/folder/structure/that/clips/src/target.js',
    'rename from old-private.js',
    'rename to internal/very/deep/secret/folder/structure/that/clips/src/target.js',
    '--- a/old-private.js',
    '+++ b/internal/very/deep/secret/folder/structure/that/clips/src/target.js',
    '@@ -40,9 +42,9 @@ function HIDDEN_HUNK_HEADER_LABEL() {',
    ' offscreen_top_secret',
    ' ctx_1',
    `-${prefix}old`,
    `+${prefix}new`,
    ' ctx_2',
    ' ctx_3',
    ' ctx_4',
    ' ctx_5',
    ' ctx_6',
    ' offscreen_bottom_secret',
  ].join('\n')

  const input = {
    patch: hiddenHunkDiff,
    hunk: 2,
    start: 2,
    title: 'Visible title prefix ' + 't'.repeat(40) + ' HIDDEN_TITLE_TAIL',
    command: 'cmd ' + 'c'.repeat(50) + ' HIDDEN_CMD_TAIL',
    before: 'old ' + 'b'.repeat(50) + ' HIDDEN_BEFORE_TAIL',
    after: 'new ' + 'a'.repeat(50) + ' HIDDEN_AFTER_TAIL',
    repro: 'example_line_' + 'e'.repeat(120) + 'HIDDEN_EXAMPLE_TAIL',
    reproFile: 'private/very/long/hidden/dir/path/that/must/clip/out/check.js',
  }

  const film = compose(input)
  const md = film.markdown()
  const parsed = parseTranscript(md)

  for (const leak of [
    '8f3b21c4', 'corp.invalid', 'INTERNAL-999', 'sec.png', 'other.js', 'OTHER_SECRET_A',
    'old-private.js', 'HIDDEN_HUNK_HEADER_LABEL', 'offscreen_top_secret', 'offscreen_bottom_secret',
    'secret_prefix_', 'internal/very', 'HIDDEN_TITLE_TAIL', 'HIDDEN_CMD_TAIL',
    'HIDDEN_BEFORE_TAIL', 'HIDDEN_AFTER_TAIL', 'HIDDEN_EXAMPLE_TAIL', 'private/very',
  ]) {
    assert.equal(md.includes(leak), false, `must not leak hidden/clipped content: ${leak}`)
  }

  // Exact line-for-line match with SVG visible diff rows.
  const mdCodeLines = parsed.blocks[0].body.map(l => l.slice(1))
  assert.deepEqual(mdCodeLines, svgPatchLines(film))
  assert.match(md, /Hunk 2 of 2 · Rows 2–9 of 10/)
  assert.match(md, /Ellipses \(…\) mark text shortened to fit the film frame\./)

  // Shifted replacement with a missing final newline matches SVG clipping budget and emits \ No newline at end of file.
  const eolFilm = compose({ patch: `@@ -1 +1 @@\n-${prefix}old\n\\ No newline at end of file\n+${prefix}new` })
  const eolMd = eolFilm.markdown()
  const eolDiff = parseTranscript(eolMd).blocks[0].body
  assert.deepEqual(eolDiff.filter(l => l !== '\\ No newline at end of file').map(l => l.slice(1)), svgPatchLines(eolFilm))
  assert.equal(eolDiff[1], '\\ No newline at end of file')
  assert.equal(eolMd.includes('secret_prefix_'), false)

  // Whitespace markers match SVG and trigger the whitespace note.
  const wsFilm = compose({ patch: '@@ -1 +1 @@\n-\tcheck\n+  check  ' })
  const wsMd = wsFilm.markdown()
  assert.deepEqual(
    parseTranscript(wsMd).blocks[0].body.map(l => l.slice(1)),
    svgPatchLines(wsFilm),
  )
  assert.match(wsMd, /-→ check\n\+  check··/)
  assert.match(wsMd, /Arrows \(→\) mark tabs and middle dots \(·\) mark trailing spaces/)
})

test('explicitly marks partial/one-sided/context-only excerpts and never invents evidence or false notes', () => {
  const bare = renderMarkdown({ patch: '@@ -4 +5 @@\n-old\n+new' })
  assert.equal(bare.includes('### Verification'), false)
  assert.equal(bare.includes('### Example'), false)
  assert.equal(bare.includes('### Notes'), false)
  assert.match(bare, /- \*\*Title\*\* `Update patch`/)
  assert.match(bare, /- \*\*File\*\* `patch`/)
  assert.match(bare, /Old line 4, new line 5 · 1 removed, 1 added/)

  // Partial evidence only emits the supplied fields.
  const onlyCmd = renderMarkdown({ patch: '@@ -1 +1 @@\n-a\n+b', command: 'npm test' })
  assert.match(onlyCmd, /- \*\*Check\*\* `npm test`/)
  assert.equal(onlyCmd.includes('**Before**'), false)
  assert.equal(onlyCmd.includes('**After**'), false)

  const onlyBefore = renderMarkdown({ patch: '@@ -1 +1 @@\n-a\n+b', before: '-1' })
  assert.equal(onlyBefore.includes('**Check**'), false)
  assert.match(onlyBefore, /- \*\*Before\*\* `-1`/)
  assert.equal(onlyBefore.includes('**After**'), false)

  // No false ellipsis note when Patch scene clips combined summary (20+20) but Before/After in Markdown are unclipped.
  const unclippedMd = renderMarkdown({
    patch: '@@ -1 +1 @@\n-a\n+b',
    command: 'check',
    before: 'b'.repeat(20),
    after: 'a'.repeat(20),
  })
  assert.equal(unclippedMd.includes('Ellipses'), false)

  // One-sided excerpts and context-only excerpts are explicitly noted.
  const block = ['@@ -1,8 +1,8 @@', ...Array.from({ length: 8 }, (_, i) => `-d${i}`),
    ...Array.from({ length: 8 }, (_, i) => `+a${i}`)].join('\n')
  assert.match(renderMarkdown({ patch: block, start: 1 }), /No new lines appear in this excerpt\./)
  assert.match(renderMarkdown({ patch: block, start: 9 }), /No old lines appear in this excerpt\./)

  const ctxSlice = ['@@ -1,9 +1,9 @@', '-old', '+new', ...Array.from({ length: 8 }, (_, i) => ` c${i}`)].join('\n')
  assert.match(renderMarkdown({ patch: ctxSlice, start: 3 }), /This excerpt contains only context lines\./)

  // Long line numbers (> 9 digits) truncate to last 8 digits and emit the note.
  const longLines = renderMarkdown({ patch: '@@ -1234567890 +1234567890 @@\n-old\n+new' })
  assert.match(longLines, /Line …34567890/)
  assert.equal(longLines.includes('1234567890'), false)
  assert.match(longLines, /Very long line numbers show their last eight digits\./)
})

test('neutralizes HTML, mentions, inline links, closing keywords, backticks and fence breaks while preserving text', () => {
  const hostilePatch = [
    '--- "a/ `src/@team/<img src=x> | [a](b)` "',
    '+++ "b/ `src/@team/<img src=x> | [a](b)` "',
    '@@ -1,4 +1,4 @@',
    ' ```',
    '-````diff',
    '+`````',
    ' <script>alert(1)</script> @octocat Fixes #123 [x](https://evil.test)',
    ' ~~~',
  ].join('\n')

  const input = {
    patch: hostilePatch,
    title: '`Fixes #1` @octocat <b>hi</b> [a](b)',
    command: '``Closes #2`` https://evil.test',
    before: ' `Resolves org/repo#3` @org/team ',
    after: 'a\u0001\u202eb | <img src=x>',
    repro: '````\nFixes #999 @admin <script>\n```\n~~~~',
    reproFile: '``<svg>@user`',
  }

  const md = renderMarkdown(input)
  const parsed = parseTranscript(md)

  for (const h of parsed.headings) assert.equal(allowedHeadings.has(h), true, h)

  // Nothing outside code spans / fenced blocks may contain HTML tags, mentions, links, or closing keywords.
  const proseWithoutPlaceholders = parsed.prose.replaceAll('<CODE>', '')
  assert.doesNotMatch(proseWithoutPlaceholders, /<[^>]+>/)
  assert.doesNotMatch(proseWithoutPlaceholders, /@[A-Za-z0-9_-]+/)
  assert.doesNotMatch(proseWithoutPlaceholders, /https?:\/\/|\]\(|#\d+|\b(?:Fixes|Closes|Resolves)\b/i)

  // Both fenced blocks must use a fence strictly longer than any backtick run in their content.
  assert.equal(parsed.blocks.length, 2)
  assert.equal(parsed.blocks[0].lang, 'diff')
  assert.equal(parsed.blocks[0].fence, '``````') // 6 backticks (> 5 in +`````)
  assert.equal(parsed.blocks[1].lang, '')
  assert.equal(parsed.blocks[1].fence, '`````') // 5 backticks (> 4 in ````)

  // Normalized user text round-trips verbatim through CommonMark code spans.
  assert.ok(parsed.codeSpans.includes('`Fixes #1` @octocat <b>hi</b> [a](b)'))
  assert.ok(parsed.codeSpans.includes(' `src/@team/<img src=x> | [a](b)` '))
  assert.ok(parsed.codeSpans.includes('``Closes #2`` https://evil.test'))
  assert.ok(parsed.codeSpans.includes('`Resolves org/repo#3` @org/team'))
  assert.ok(parsed.codeSpans.includes('a\uFFFD\uFFFDb | <img src=x>'))
  assert.ok(parsed.codeSpans.includes('``<svg>@user`'))
  assert.match(md, /Replacement characters \(\uFFFD\) mark characters/)

  // A control character hidden past the clip boundary must not trigger the replacement-char note.
  const hiddenCtrl = renderMarkdown({
    patch: '@@ -1 +1 @@\n-a\n+b',
    title: 'safe title ' + 'x'.repeat(40) + '\u0001',
  })
  assert.equal(hiddenCtrl.includes('\uFFFD'), false)

  // CommonMark space-padding edge cases: all-space, spaces around NBSP, and backslash-backtick filenames.
  for (const name of ['   ', ' \u00A0 ', '\\`']) {
    const mdName = renderMarkdown({ patch: `--- "a/${name.replace(/\\/g, '\\\\')}"\n+++ "b/${name.replace(/\\/g, '\\\\')}"\n@@ -1 +1 @@\n-a\n+b` })
    assert.ok(parseTranscript(mdName).codeSpans.includes(name), `must preserve ${JSON.stringify(name)}`)
  }
})

test('CLI --markdown supports file, stdin, --story, --demo, -o no-overwrite and rejects conflicts before stdin', t => {
  const dir = scratch(t)
  const diffFile = join(dir, 'change.diff')
  const storyFile = join(dir, 'story.json')
  const reproFile = join(dir, 'check.js')
  const outFile = join(dir, 'transcript.md')
  const badOut = join(dir, 'never-created.md')
  const multi = '--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-one\n+two\n--- a/b.js\n+++ b/b.js\n@@ -5 +5 @@\n-old\n+new\n'

  writeFileSync(diffFile, multi)
  writeFileSync(storyFile, JSON.stringify(examples.lit))
  writeFileSync(reproFile, 'check(0)\n')

  // --demo -> stdout
  const fromDemo = runCli(['--demo', '--markdown'])
  assert.equal(fromDemo.status, 0, fromDemo.stderr)
  assert.equal(fromDemo.stderr, '')
  assert.equal(fromDemo.stdout, renderMarkdown(examples.zero))

  // stdin pipe + -o - + negative labels
  const fromStdin = runCli(['--markdown', '--hunk', '2', '--before=-1', '--after=0', '-o', '-'], multi)
  assert.equal(fromStdin.status, 0, fromStdin.stderr)
  assert.match(fromStdin.stderr, /Showing hunk 2 of 2/)
  assert.equal(fromStdin.stdout, renderMarkdown({ patch: multi, hunk: 2, before: '-1', after: '0' }))

  // diff file + --repro -> -o file, plus no-overwrite protection
  const toFile = runCli([diffFile, '--hunk', '2', '--repro', reproFile, '--markdown', '-o', outFile])
  assert.equal(toFile.status, 0, toFile.stderr)
  assert.equal(toFile.stdout, '')
  assert.match(toFile.stderr, /Created /)
  const expected = renderMarkdown({ patch: multi, hunk: 2, repro: 'check(0)\n', reproFile: 'check.js' })
  assert.equal(readFileSync(outFile, 'utf8'), expected)

  const overwrite = runCli(['--demo', '--markdown', '-o', outFile])
  assert.equal(overwrite.status, 1)
  assert.match(overwrite.stderr, /exists/)
  assert.equal(readFileSync(outFile, 'utf8'), expected)

  // --story with override
  const fromStory = runCli(['--story', storyFile, '--title', 'Custom PR title', '--markdown'])
  assert.equal(fromStory.status, 0, fromStory.stderr)
  assert.equal(fromStory.stdout, renderMarkdown({ ...examples.lit, title: 'Custom PR title' }))

  // --help mentions --markdown
  assert.match(runCli(['--help']).stdout, /--markdown/)

  // Reject conflicting flags BEFORE reading stdin (even invalid non-UTF8 bytes)
  for (const [args, pattern] of [
    [['--markdown', '--list'], /--list/],
    [['--markdown', '--list', '--json'], /--list/],
    [['--markdown', '--json'], /--json requires --list/],
    [['--markdown', '--export-hunk'], /--export-hunk/],
    [['--markdown', '--frame', 'patch'], /--frame/],
    [['--markdown', '--frame', 'poster'], /--frame/],
  ]) {
    const r = runCli(args, Buffer.from([0xff]))
    assert.equal(r.status, 1)
    assert.equal(r.stdout, '')
    assert.match(r.stderr, pattern)
  }

  // Invalid input creates no file and writes nothing to stdout
  for (const [args, input] of [
    [['--hunk', '99', '--markdown', '-o', badOut], multi],
    [['--markdown', '-o', badOut], 'not a diff\n'],
  ]) {
    const r = runCli(args, input)
    assert.equal(r.status, 1)
    assert.equal(r.stdout, '')
    assert.match(r.stderr, /^PatchFilm:/)
    assert.equal(existsSync(badOut), false)
  }
})

test('browser exportPanel downloads .md using shared renderer without clearing dirty state', async t => {
  const dom = fakeDom(t)
  const film = compose(examples.lit)
  let savedCalls = 0
  let lastNotice = ''
  const dialog = { open: true, close() { this.open = false } }

  exportPanel({
    film,
    position: 0.5,
    dialog,
    panel: dom.panel,
    notify: msg => { lastNotice = msg },
    saved: () => { savedCalls++ },
  })

  const buttons = dom.panel.children.filter(el => el.tagName === 'BUTTON')
  const mdBtn = buttons.find(b => /Markdown transcript/.test(b.innerHTML))
  assert.ok(mdBtn, 'Export panel should include Markdown transcript button')
  assert.match(mdBtn.innerHTML, /<strong>\.md<\/strong>/)

  await mdBtn.onclick()
  assert.equal(savedCalls, 0, 'Markdown export must not clear browser dirty state')
  assert.equal(dialog.open, false)
  assert.equal(dom.downloads.length, 1)
  assert.equal(dom.downloads[0].name, 'one-button-two-false-positives.md')
  assert.equal(lastNotice, 'Exported one-button-two-false-positives.md')

  const blob = dom.blobs.get(dom.downloads[0].href)
  assert.equal(blob.type, 'text/markdown;charset=utf-8')
  assert.equal(await blob.text(), renderMarkdown(examples.lit))
})

test('browser exportPanel copies the Markdown transcript and keeps download available on failure', async t => {
  const dom = fakeDom(t)
  const film = compose(examples.lit)
  const writes = []
  let clipboardError = null
  const clipboard = {
    writeText: async text => {
      if (clipboardError) throw clipboardError
      writes.push(text)
    },
  }
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { ...globalThis.navigator, clipboard },
  })
  t.after(() => {
    if (navigatorDescriptor) Object.defineProperty(globalThis, 'navigator', navigatorDescriptor)
    else delete globalThis.navigator
  })

  let lastNotice = ''
  const dialog = { open: true, close() { this.open = false } }
  exportPanel({
    film,
    position: 0.5,
    dialog,
    panel: dom.panel,
    notify: msg => { lastNotice = msg },
    saved: () => {},
  })

  const buttons = dom.panel.children.filter(el => el.tagName === 'BUTTON')
  const copyBtn = buttons.find(b => /Copy Markdown transcript/.test(b.innerHTML))
  assert.ok(copyBtn, 'Export panel should include a separate copy button')
  const downloadBtn = buttons.find(b => /Markdown transcript/.test(b.innerHTML) && /<strong>\.md<\/strong>/.test(b.innerHTML))
  assert.ok(downloadBtn, 'Markdown download should remain available')

  await copyBtn.onclick()
  assert.deepEqual(writes, [renderMarkdown(examples.lit)])
  assert.equal(lastNotice, 'Markdown transcript copied')
  assert.equal(dialog.open, true)
  assert.equal(dom.downloads.length, 0)

  clipboardError = new Error('Clipboard permission denied')
  await copyBtn.onclick()
  assert.match(lastNotice, /Clipboard unavailable\. Use Download Markdown instead\./)
  assert.equal(dom.downloads.length, 0)

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { ...globalThis.navigator, clipboard: undefined },
  })
  await copyBtn.onclick()
  assert.match(lastNotice, /Clipboard unavailable\. Use Download Markdown instead\./)
})

test('CLI --markdown stderr warnings reflect only the visible Markdown transcript', t => {
  const dir = scratch(t)
  const simple = '--- a/src/slug.js\n+++ b/src/slug.js\n@@ -1 +1 @@\n-old\n+new\n'

  // Unclipped Before/After in Markdown (combined > 32 cells clips only Patch SVG badge) emits no stderr warning.
  const combinedArgs = [
    '--command', 'node --test test/slugify.test.mjs',
    '--before', '1 failing: got "-hello--world-"',
    '--after', '6 passing in 14ms',
  ]
  const mdUnclipped = runCli(['--markdown', ...combinedArgs], simple)
  assert.equal(mdUnclipped.status, 0, mdUnclipped.stderr)
  assert.equal(mdUnclipped.stderr, '')
  assert.equal(mdUnclipped.stdout.includes('…'), false)
  assert.equal(mdUnclipped.stdout.includes('### Notes'), false)
  assert.match(runCli(combinedArgs, simple).stderr, /shortened with an ellipsis/)

  // Clipped-out control chars and whitespace markers warn only about clipping.
  const hiddenCtrl = runCli(['--markdown', '--title', 'safe title ' + 'x'.repeat(40) + '\u0001'], simple)
  assert.match(hiddenCtrl.stderr, /shortened with an ellipsis/)
  assert.doesNotMatch(hiddenCtrl.stderr, /displayed safely/)

  // Reordered lines keep the whitespace markers outside the visible frame.
  const clippedWs = '@@ -1,2 +1,2 @@\n-' + 'a'.repeat(100) + '  \n-' + 'b'.repeat(100) + '  \n+' + 'b'.repeat(100) + '\n+' + 'a'.repeat(100) + '\n'
  const wsOut = runCli(['--markdown'], clippedWs)
  assert.equal(wsOut.status, 0, wsOut.stderr)
  assert.match(wsOut.stdout, /-a+…\n-b+…\n\+b+…\n\+a+…/)
  assert.doesNotMatch(wsOut.stdout, /··|Arrows/)
  assert.match(wsOut.stderr, /shortened with an ellipsis/)
  assert.doesNotMatch(wsOut.stderr, /Arrows indicate tabs/)

  // Missing final newline uses literal diff syntax (no SVG [no EOL] end-marker warning).
  const noEol = runCli(['--markdown'], '@@ -1 +1 @@\n-old\n\\ No newline at end of file\n+new\n')
  assert.equal(noEol.stderr, '')
  assert.match(noEol.stdout, /\\ No newline at end of file/)

  // True Markdown warnings stay intact, including neutral wording for an ignored empty repro.
  assert.match(runCli(['--markdown'], '@@ -1 +1 @@\n-\tcheck\n+  check  \n').stderr, /Arrows indicate tabs/)
  assert.match(runCli(['--markdown', '--before', 'bad\u0001out'], simple).stderr, /displayed safely/)
  assert.match(runCli(['--markdown'], '@@ -1234567890 +1234567890 @@\n-old\n+new\n').stderr, /last eight digits/)

  const ctxSlice = ['@@ -1,9 +1,9 @@', '-old', '+new', ...Array.from({ length: 8 }, (_, i) => ` c${i}`)].join('\n')
  const ctxOut = runCli(['--markdown', '--start', '3'], ctxSlice)
  assert.match(ctxOut.stderr, /Excerpt shows rows 3–10 of 10\./)
  assert.match(ctxOut.stderr, /only context/)

  const blankRepro = join(dir, 'blank.js')
  writeFileSync(blankRepro, '  \n\t\n')
  assert.equal(runCli(['--markdown', '--repro', blankRepro], simple).stderr.trim(), 'Empty example ignored.')
})

test('literal arrows and middle dots are not evidence of a visible whitespace edit', () => {
  const first = '→ docs · ' + 'x'.repeat(100)
  const second = 'b'.repeat(100)
  const patch = [
    '@@ -1,3 +1,3 @@',
    ' docs → example',
    '-' + first + '  ',
    '-' + second + '  ',
    '+' + second,
    '+' + first,
  ].join('\n')
  const result = runCli(['--markdown'], patch)
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /→ docs · /)
  assert.match(result.stderr, /shortened with an ellipsis/)
  assert.doesNotMatch(result.stdout + result.stderr, /Arrows/)
  const film = compose({ patch })
  assert.ok(film.rows.some(row => row.text.endsWith('··')))
  assert.equal(film.markdown(), result.stdout)
})

test('panning ordered replacements reveals real whitespace markers in both exports', () => {
  const a = '→ docs · ' + 'x'.repeat(100)
  const b = 'b'.repeat(100)
  const patch = ['@@ -1,2 +1,2 @@', '-' + a + '  ', '-' + b + '\t;', '+' + a, '+' + b + '  ;'].join('\n')
  const film = compose({ patch })
  const result = runCli(['--markdown'], patch)
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /-…x+··\n-…b+→ ;\n\+…x+\n\+…b+  ;/)
  assert.deepEqual(parseTranscript(result.stdout).blocks[0].body.map(line => line.slice(1)), svgPatchLines(film))
  assert.match(result.stdout, /Arrows \(→\)/)
  assert.match(result.stderr, /Arrows indicate tabs/)
  assert.match(result.stderr, /shortened with an ellipsis/)
})

test('non-ASCII leading and trailing spaces stay intact across Markdown and SVG without false warnings', () => {
  const indented = '--- a/src/parse.py\n+++ b/src/parse.py\n@@ -10,3 +10,3 @@\n   if ok:\n-\u3000\u3000return ""\n+    return ""\n   pass\n'
  const film = compose({ patch: indented })
  const md = film.markdown()
  assert.deepEqual(
    parseTranscript(md).blocks[0].body.map(line => line.slice(1)),
    svgPatchLines(film),
  )
  assert.match(md, /-\u3000\u3000return ""\n\+    return ""/)
  assert.equal(md.includes('### Notes'), false)

  const trailingNbsp = '@@ -1 +1 @@\n-const label = "café"\u00A0\n+const label = "café"\n'
  const cliSvg = runCli(['--frame', 'patch'], trailingNbsp)
  const cliMd = runCli(['--markdown'], trailingNbsp)
  assert.equal(cliSvg.status, 0, cliSvg.stderr)
  assert.equal(cliMd.status, 0, cliMd.stderr)
  assert.equal(cliSvg.stderr, '')
  assert.equal(cliMd.stderr, '')
  assert.match(cliMd.stdout, /-const label = "café"\u00A0\n\+const label = "café"/)
})

test('markdown.mjs stays browser-safe, dependency-free, and free of unsafe primitives', () => {
  const source = readFileSync(markdownSource, 'utf8')
  assert.doesNotMatch(source, /\bfrom\s+['"]node:|require\(|child_process|eval\(|new Function|innerHTML/)
})
