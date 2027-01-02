import test from 'node:test'
import assert from 'node:assert/strict'
import { compose } from '../skills/patchfilm/scripts/render.mjs'
import { prepare, themes, stages, listHunks } from '../skills/patchfilm/scripts/story.mjs'
import { fit } from '../skills/patchfilm/scripts/text.mjs'
import { examples } from '../app/examples.mjs'

const change = '@@ -4 +5 @@\n-old\n+new'
const two = '--- a/file.js\n+++ b/file.js\n' + change + '\n@@ -11 +12 @@\n-a\n+b'

function block(n, m) {
  return [`@@ -1,${n} +1,${m} @@`, ...Array.from({ length: n }, (_, i) => '-source' + i),
    ...Array.from({ length: m }, (_, i) => '+target' + i)].join('\n')
}

test('every example round-trips through the editable format without drift', () => {
  for (const example of Object.values(examples)) {
    const film = compose(example)
    const saved = JSON.parse(JSON.stringify(film.document))
    assert.deepEqual(compose(saved).document, saved)
    assert.equal(compose(saved).svg(), film.svg())
    assert.deepEqual(film.warnings, [])
  }
  const withBlankLine = { patch: change, repro: 'call()\r\n\r\n' }
  const normalized = prepare(withBlankLine)
  assert.equal(normalized.example.length, 2)
  assert.deepEqual(prepare(normalized.document), normalized)
})

test('the demo has a reproducible before and after', () => {
  const formatOld = (count, fallback = '—') => String(count || fallback)
  const formatNew = (count, fallback = '—') => String(count ?? fallback)
  assert.equal(examples.zero.before, JSON.stringify(formatOld(0)))
  assert.equal(examples.zero.after, JSON.stringify(formatNew(0)))
  for (const value of [3, null, undefined]) assert.equal(formatOld(value), formatNew(value))
})

test('static scenes contain only their own code and observed output', () => {
  const film = compose({ patch: change, before: 'failed', after: 'passed' })
  const before = film.svg('before')
  const after = film.svg('after')
  assert.match(before, />old</)
  assert.match(before, />failed</)
  assert.doesNotMatch(before, />new<|passed|<style/)
  assert.match(after, />new</)
  assert.match(after, />passed</)
  assert.doesNotMatch(after, />old<|failed|<style/)
  assert.equal(after, film.svg(0.85))
  assert.match(film.svg(1), /03  \/  AFTER/)
  assert.doesNotMatch(film.svg(1), /BEFORE/)
  assert.throws(() => film.svg('missing'))
  assert.throws(() => film.svg(-1))
})

test('a shared reproduction appears around the edit, only in the outer scenes', () => {
  const film = compose(examples.lit)
  for (const stage of ['before', 'after']) {
    const frame = film.svg(stage)
    assert.match(frame, /button\.js/)
    assert.match(frame, /lit\/static-html\.js/)
    assert.doesNotMatch(frame, /getStaticTagName/)
  }
  assert.match(film.svg('patch'), /getStaticTagName/)
  assert.doesNotMatch(film.svg('patch'), /button\.js/)
  assert.match(film.svg('patch'), /2 errors → 0 errors/)
})

test('all themes have self-contained movies with a static diff fallback', () => {
  for (const theme of themes) {
    const film = compose({ ...examples.zero, theme, duration: 7 })
    const svg = film.svg()
    assert.match(svg, /prefers-reduced-motion:no-preference/)
    assert.match(svg, /class="pf1" opacity="1"/)
    assert.match(svg, /animation:pf1 7s/)
    assert.equal(svg.match(/data-layer=/g).length, 3)
    for (const stage of stages) {
      const frame = film.svg(stage)
      assert.equal(frame.match(/data-layer=/g).length, 1)
      assert.doesNotMatch(frame, /@keyframes/)
    }
    assert.doesNotMatch(svg, /<script|<foreignObject|<image|href=|NaN|undefined|Infinity/)
  }
})

test('never invent results or use coordinates as output', () => {
  const bare = compose({ patch: two }).svg()
  assert.match(bare, /Hunk 1 of 2/)
  assert.doesNotMatch(bare, />Output<|→|valid count|formatCount/)
  const single = compose({ patch: two, before: 'failed' })
  assert.match(single.svg('patch'), /Before · failed/)
  assert.doesNotMatch(single.svg('after'), /failed|Output/)
  assert.match(compose({ patch: change, after: 'ready' }).svg('patch'), /After · ready/)
})

test('long summaries preserve a recognizable part of each result', () => {
  const film = compose({ patch: change, command: 'check', before: 'FAIL ' + 'x'.repeat(100),
    after: 'PASS ' + 'y'.repeat(100) })
  assert.match(film.svg('patch'), /FAIL x+… → PASS y+…/)
  assert.ok(film.warnings.some(w => w.includes('ellipsis')))
  const longFirst = compose({ patch: change, before: 'expected 42, received an error in process', after: 'ok' })
  assert.match(longFirst.svg('patch'), /… → ok/)
})

test('one-based hunk selection isolates the other files from SVG output', () => {
  const patch = '--- a/unused\n+++ b/unused\n@@ -1 +1 @@\n-otherA\n+otherB\n' + two
  const film = compose({ patch, hunk: 2 })
  assert.equal(film.choices.length, 3)
  assert.deepEqual(film.rows.map(row => [row.old, row.new]), [[4, null], [null, 5]])
  assert.match(film.svg(), /Hunk 2 of 3/)
  assert.doesNotMatch(film.svg(), /unused|otherA|otherB/)
  assert.equal(film.document.patch, patch)
})

test('list works on context-only hunks and never embeds newlines from filenames', () => {
  const patch = '--- "a/a\\nb"\n+++ "b/a\\nb"\n@@ -1 +1 @@\n context\n' + change
  assert.equal(listHunks(patch).length, 2)
  assert.doesNotMatch(listHunks(patch)[0].file, /[\t\n\r]/)
  assert.equal(prepare({ patch }).document.hunk, 2)
})

test('the default excerpt straddles both halves of a large replacement', () => {
  for (const [minus, plus] of [[8, 2], [12, 1], [1, 200], [4, 5], [29, 82]]) {
    const film = compose({ patch: block(minus, plus) })
    assert.equal(film.rows.length, 8)
    assert.ok(film.rows.some(row => row.kind === 'del'))
    assert.ok(film.rows.some(row => row.kind === 'add'))
    assert.match(film.svg(), /Rows /)
    assert.doesNotMatch(film.svg(), /Lines removed here|Lines added here/)
  }
  const first = compose({ patch: block(8, 8), start: 1 })
  assert.match(first.svg('after'), /No new lines in this excerpt/)
  assert.match(compose({ patch: block(8, 8), start: 9 }).svg('before'), /No old lines in this excerpt/)
})

test('display-only escaping preserves the raw diff for project export', () => {
  const patch = '@@ -1 +1 @@\n-<old/>\n+</text><em>&'
  const film = compose({ patch, title: '<title> & "quotes"', before: '\u0001first', after: 'a\u202eb' })
  assert.equal(film.document.patch, patch)
  assert.match(film.svg(), /&lt;\/text&gt;&lt;em&gt;&amp;/)
  assert.doesNotMatch(film.svg(), /<em>|\u0001|\u202e/)
  assert.ok(film.warnings.length > 0)
})

test('tabs and trailing spaces are visible when the displayed lines would coincide', () => {
  const patch = '@@ -1 +1 @@\n-\tcheck\n+  check  '
  const film = compose({ patch })
  assert.match(film.svg(), /→/)
  assert.match(film.svg(), /··/)
  assert.equal(film.document.patch, patch)
})

test('fit measures wide characters, keeps combining marks and never splits an emoji', () => {
  assert.deepEqual(fit('漢字a', 4), { text: '漢…', cells: 3, clipped: true })
  assert.equal(fit('ae\u0301bc', 3).text, 'ae\u0301…')
  assert.equal(fit('A👩‍💻X', 3).text, 'A…')
  assert.equal(fit('￥1️⃣', 4).cells, 4)
  assert.equal(fit('folder/README.md', 10, true).text, '…README.md')
})

test('invalid input fails explicitly, without silently falling back to the demo', () => {
  for (const input of [{}, { duration: 2 }, { duration: 31 }, { duration: 4.2 }, { hunk: 0 },
    { theme: 'unknown' }, { hunk: 2 }, { start: 9 }, { start: 0 }, { repro: 'x\n'.repeat(9) },
    { title: 'x'.repeat(101) }, { version: 2 }, { before: 1 }, { command: [] }]) {
    assert.throws(() => compose(Object.keys(input).length ? { patch: change, ...input } : input))
  }
})

test('a change to the final newline remains visible in the affected scene', () => {
  const film = compose({ patch: '@@ -1 +1 @@\n-same\n\\ No newline at end of file\n+same' })
  assert.match(film.svg('before'), /\[no EOL\]/)
  assert.doesNotMatch(film.svg('after'), /\[no EOL\]/)
  assert.ok(film.warnings.some(w => w.includes('final newline')))
})

test('automatic titles follow the hunk across imports, saves and reloads', () => {
  const patch = '--- a/draft.txt\n+++ b/draft.txt\n' + change + '\n' + two
  const first = compose({ version: 1, patch })
  assert.equal(first.document.title, '')
  assert.match(first.svg(), /Update draft\.txt/)
  const second = compose({ ...JSON.parse(JSON.stringify(first.document)), hunk: 2 })
  assert.equal(second.displayTitle, 'Update file.js')
  assert.doesNotMatch(second.svg(), /draft/)
  assert.equal(compose({ ...second.document, title: 'Custom' }).displayTitle, 'Custom')
})

test('context-only hunks keep their numbers but cannot be selected in the editor', () => {
  const patch = '@@ -1 +1 @@\n same\n' + change
  assert.deepEqual(prepare({ patch }).choices.map(c => c.selectable), [false, true])
  assert.throws(() => prepare({ patch, hunk: 1, start: 1 }), /addition or deletion/)
})

test('line fitting reserves space for the end marker before choosing the font', () => {
  const patch = '@@ -1 +1 @@\n-const result = computeValue(input, options, old)\n\\ No newline at end of file\n+const result = computeValue(input, options, new)'
  const film = compose({ patch })
  assert.match(film.svg('patch'), /old/)
  assert.match(film.svg('patch'), /new/)
  assert.doesNotMatch(film.svg('patch'), /…/)
})

test('removing an example removes its filename from the saved project', () => {
  const withExample = { patch: change, repro: 'use(0)', reproFile: 'input.txt' }
  const doc = compose(withExample).document
  assert.equal(doc.reproFile, 'input.txt')
  for (const repro of ['', ' \t\n']) {
    const saved = compose({ ...doc, repro }).document
    assert.equal(saved.reproFile, '')
    assert.doesNotMatch(JSON.stringify(saved), /input\.txt/)
    assert.doesNotMatch(compose({ ...saved, repro: 'use(1)' }).svg('before'), /input\.txt/)
  }
})

test('a late replacement uses the same window and emphasis in all three scenes', () => {
  const prefix = 'prefix_'.repeat(16)
  const patch = `@@ -1 +1 @@\n-  ${prefix}false\n+  ${prefix}true`
  const film = compose({ patch })
  const lines = stage => Array.from(film.svg(stage).matchAll(/<text x="202"[^>]*>(.*?)<\/text>/g),
    match => match[1].replace(/<[^>]*>/g, ''))
  const [before, after] = lines('patch')
  assert.match(before, /^….*false$/)
  assert.equal(after, before.slice(0, -5) + 'true')
  assert.deepEqual(lines('before'), [before])
  assert.deepEqual(lines('after'), [after])
  const marks = Array.from(film.svg('patch').matchAll(/class="pfMark"[^>]* x="([^"]+)"/g), m => Number(m[1]))
  const x = 200 + before.indexOf('false') * 18 * 0.605
  assert.deepEqual(marks, [x, x])
  assert.ok(film.warnings.some(w => w.includes('ellipsis')))
  assert.equal(film.document.patch, patch)
})

function sceneLines(film, stage = 'patch') {
  return Array.from(film.svg(stage).matchAll(/<text x="202"[^>]*>(.*?)<\/text>/g),
    match => match[1].replace(/<[^>]*>/g, ''))
}

test('adjacent late replacements keep their text and marks aligned across scenes', () => {
  const first = '  const a = registry.projects.currentWorkspace.notifications.email.delivery.schedule.configure('
  const second = '  const b = registry.projects.currentWorkspace.notifications.sms.delivery.schedule.configure('
  const patch = ['@@ -1,2 +1,2 @@', '-' + first + 'false)', '-' + second + 'false)',
    '+' + first + 'true)', '+' + second + 'true)'].join('\n')
  const film = compose({ patch })
  const lines = sceneLines(film)
  assert.match(lines[0], /^….*email\.delivery\.schedule\.configure\(false\)$/)
  assert.match(lines[1], /^….*sms\.delivery\.schedule\.configure\(false\)$/)
  assert.deepEqual(lines.slice(2), lines.slice(0, 2).map(line => line.replace('false', 'true')))
  assert.deepEqual(sceneLines(film, 'before'), lines.slice(0, 2))
  assert.deepEqual(sceneLines(film, 'after'), lines.slice(2))
  const marks = Array.from(film.svg('patch').matchAll(/class="pfMark"[^>]* x="([^"]+)"/g), m => Number(m[1]))
  assert.deepEqual(marks, lines.map(line => 200 + line.search(/false|true/) * 18 * 0.605))
  assert.equal(film.document.patch, patch)
  assert.ok(film.warnings.some(w => w.includes('ellipsis')))
})

test('multi-row pans respect grapheme boundaries, clipping and the end marker', () => {
  const a = 'a' + '👩‍💻e\u0301'.repeat(40)
  const b = 'b'.repeat(80)
  const patch = ['@@ -1,2 +1,2 @@', '-' + a + '🔥', '-' + b + 'old', '\\ No newline at end of file',
    '+' + a + '💧', '+' + b + 'new'].join('\n')
  const lines = sceneLines(compose({ patch }))
  assert.match(lines[0], /^…(?:👩‍💻e\u0301)+🔥$/u)
  assert.equal(lines[2], lines[0].replace('🔥', '💧'))
  assert.match(lines[1], /^…b+old \[no EOL\]$/)
  assert.match(lines[3], /^…b+new$/)

  const visible = 'a'.repeat(85)
  const hidden = 'b'.repeat(86)
  const edge = ['@@ -1,2 +1,2 @@', '-' + visible + 'e\u0301tail', '-' + hidden + 'e\u0301tail',
    '+' + visible + 'etail', '+' + hidden + 'etail'].join('\n')
  const mixed = sceneLines(compose({ patch: edge }))
  assert.equal(mixed[0], visible + 'e\u0301…')
  assert.equal(mixed[2], visible + 'e…')
  assert.match(mixed[1], /^…b+e\u0301tail$/)
  assert.match(mixed[3], /^…b+etail$/)

  // Even one cluster can exceed the renderer's sample. Skip it whole.
  const long = 'x'.repeat(100) + 'e' + '\u0301'.repeat(1300)
  const huge = ['@@ -1,2 +1,2 @@', '-' + long + 'old', '-one', '+' + long + 'new', '+two'].join('\n')
  assert.deepEqual(sceneLines(compose({ patch: huge })), ['…old', 'one', '…new', 'two'])
})

test('multi-row pans require clear positional pairs and a complete block', () => {
  const a = 'a'.repeat(100)
  const b = 'b'.repeat(100)
  const rows = ['-' + a + 'old', '-' + b + 'old', '+' + a + 'new', '+' + b + 'new']
  const context = Array(4).fill(' ctx')
  for (const [header, body, start] of [
    ['@@ -1,2 +1,2 @@', ['-' + a + 'oldA', '-' + a + 'oldB', '+' + a + 'newB', '+' + a + 'newA'], 1],
    ['@@ -1,2 +1,2 @@', ['-' + a + 'same', '-' + a + 'same', '+' + a + 'first', '+' + a + 'second'], 1],
    ['@@ -1,2 +1,3 @@', [...rows, '+extra'], 1],
    ['@@ -1,7 +1,6 @@', ['-out', ...rows, ...context], 2],
    ['@@ -1,6 +1,7 @@', [...context, ...rows, '+out'], 1],
  ]) {
    const film = compose({ patch: [header, ...body].join('\n'), start })
    assert.equal(sceneLines(film).some(line => line.startsWith('…')), false)
    assert.doesNotMatch(film.svg('patch'), /class="pfMark"/)
  }
  const patch = ['@@ -1,7 +1,7 @@', ' hidden', ...rows, ...context].join('\n')
  assert.match(sceneLines(compose({ patch, start: 2 }))[0], /^…a+old$/)
})

test('long insertions and deletions keep the shared Unicode prefix intact', () => {
  const prefix = 'e\u0301👩‍💻'.repeat(90)
  const short = prefix + ')'
  const long = prefix + 'insert'.repeat(30) + ')'
  for (const [a, b] of [[short, long], [long, short]]) {
    const film = compose({ patch: `@@ -1 +1 @@\n-${a}\n+${b}` })
    for (const [stage, line] of [['before', a], ['after', b]]) {
      const text = film.svg(stage).match(/<text x="202"[^>]*>(.*?)<\/text>/)[1]
      assert.match(text, /^…(?:👩‍💻)?(?:e\u0301👩‍💻)+/)
      if (line === long) assert.match(text, /insert.*…$/)
      else assert.match(text, /👩‍💻\)$/)
      assert.ok(film.svg('patch').includes(text))
    }
  }
})

test('unmatched lines and edits already visible at the left edge stay left aligned', () => {
  const long = 'x'.repeat(120)
  for (const patch of [`@@ -0,0 +1 @@\n+${long}`, `@@ -1 +1 @@\n-old${long}\n+new${long}`]) {
    const svg = compose({ patch }).svg('patch')
    assert.match(svg, /x{70}…/)
    assert.doesNotMatch(svg, /…x/)
  }
})

test('a missing final newline leaves room for its marker in a shifted pair', () => {
  const prefix = 'x'.repeat(80)
  const film = compose({ patch: `@@ -1 +1 @@\n-${prefix}old\n\\ No newline at end of file\n+${prefix}new` })
  assert.match(film.svg('before'), /…x+old<tspan[^>]*> \[no EOL\]/)
  assert.match(film.svg('after'), /…x+new/)
  assert.doesNotMatch(film.svg('after'), /\[no EOL\]/)
})

test('clipped edit blocks at either window edge do not guess change pairs', () => {
  const prefix = 'p'.repeat(120)
  const rendered = (film, stage) => Array.from(film.svg(stage).matchAll(/<text x="202"[^>]*>(.*?)<\/text>/g),
    match => match[1].replace(/<[^>]*>/g, ''))
  const docKeys = ['version', 'patch', 'title', 'command', 'before', 'after', 'theme', 'duration', 'hunk', 'start', 'repro', 'reproFile']

  const cases = [
    // 2:1 clipped at top (first deletion hidden above row 2)
    { patch: `@@ -1,8 +1,7 @@\n-out\n-${prefix}old\n+${prefix}new` + '\n ctx'.repeat(6), start: 2 },
    // 1:2 clipped at bottom (second addition hidden below row 8)
    { patch: '@@ -1,7 +1,8 @@' + '\n ctx'.repeat(6) + `\n-${prefix}old\n+${prefix}new\n+end`, start: 1 },
    // Short-line clipped 2:1 and 1:2 must not invent inline marks either
    { patch: '@@ -1,8 +1,7 @@\n-out\n-const value = old\n+const value = new' + '\n ctx'.repeat(6), start: 2 },
    { patch: '@@ -1,7 +1,8 @@' + '\n ctx'.repeat(6) + '\n-const value = old\n+const value = new\n+end', start: 1 },
    // 5:5 centered by default (4 del + 4 add visible) must not pair shifted rows
    { patch: ['@@ -1,5 +1,5 @@', ...Array.from({ length: 5 }, (_, i) => `-item ${i} old`),
      ...Array.from({ length: 5 }, (_, i) => `+item ${i} new`)].join('\n') },
  ]
  for (const input of cases) {
    const film = compose(input)
    assert.deepEqual(Object.keys(film.document), docKeys)
    assert.equal(film.rows.length, 8)
    for (const stage of stages) {
      assert.equal(rendered(film, stage).some(line => line.startsWith('…')), false)
    }
    assert.doesNotMatch(film.svg('patch'), /class="pfMark"/)
  }

  // An unclipped pair in the same window as a clipped edit block still focuses normally.
  const mixed = compose({
    patch: `@@ -1,6 +1,7 @@\n-${prefix}alpha\n+${prefix}bravo` + '\n ctx'.repeat(4) + `\n-${prefix}old\n+${prefix}new\n+end`,
  })
  const lines = rendered(mixed, 'patch')
  assert.match(lines[0], /^….*alpha$/)
  assert.match(lines[1], /^….*bravo$/)
  assert.equal(lines[6].startsWith('…'), false)
  assert.equal(lines[7].startsWith('…'), false)
  assert.equal((mixed.svg('patch').match(/class="pfMark"/g) || []).length, 2)
})

test('focused pairs at either window edge stay panned when adjacent to context', () => {
  const prefix = 'p'.repeat(120)
  const rendered = (film, stage) => Array.from(film.svg(stage).matchAll(/<text x="202"[^>]*>(.*?)<\/text>/g),
    match => match[1].replace(/<[^>]*>/g, ''))
  const cases = [
    // Context hidden above row 2; rows 2-3 are a true 1:1 replacement.
    { patch: `@@ -1,8 +1,8 @@\n ctx0\n-${prefix}old\n+${prefix}new` + '\n ctx'.repeat(6), start: 2, pairAt: 0 },
    // Context hidden below row 8; rows 7-8 are a true 1:1 replacement.
    { patch: '@@ -1,8 +1,8 @@' + '\n ctx'.repeat(6) + `\n-${prefix}old\n+${prefix}new\n ctx9`, start: 1, pairAt: 6 },
  ]
  for (const { patch, start, pairAt } of cases) {
    const film = compose({ patch, start })
    const lines = rendered(film, 'patch')
    assert.match(lines[pairAt], /^….*old$/)
    assert.match(lines[pairAt + 1], /^….*new$/)
    assert.equal(rendered(film, 'before')[pairAt], lines[pairAt])
    assert.equal(rendered(film, 'after')[pairAt], lines[pairAt + 1])
    assert.equal((film.svg('patch').match(/class="pfMark"/g) || []).length, 2)
  }
})

test('shared indentation strips only ASCII spaces and preserves non-ASCII whitespace', () => {
  const rendered = (film, stage) => Array.from(film.svg(stage).matchAll(/<text x="202"[^>]*>(.*?)<\/text>/g),
    match => match[1].replace(/<[^>]*>/g, '').replaceAll('&quot;', '"'))

  // Full-width spaces (U+3000) after shared ASCII indent keep both characters and visual alignment.
  const indented = compose({
    patch: '@@ -10,4 +10,4 @@\n     def parse(text):\n       if not text:\n-  \u3000\u3000return ""\n+      return ""\n       return text.strip()',
  })
  assert.deepEqual(rendered(indented, 'patch'), [
    '  def parse(text):',
    '    if not text:',
    '\u3000\u3000return ""',
    '    return ""',
    '    return text.strip()',
  ])

  // Single-hunk full-width space and NBSP indentation fixes do not collapse to identical lines.
  for (const [lead, label] of [['\u3000\u3000', 'full-width'], ['\u00A0\u00A0', 'NBSP']]) {
    const film = compose({ patch: `@@ -1 +1 @@\n-${lead}return value\n+  return value` })
    assert.deepEqual(rendered(film, 'patch'), [`${lead}return value`, '  return value'], label)
  }

  // A hunk with only blank or ASCII-space lines does not fall back to margin 256.
  const blank = compose({ patch: '@@ -1 +1,2 @@\n \n+    ' })
  assert.deepEqual(rendered(blank, 'patch'), ['', '    '])
})

test('whitespace warning fires only when tab or trailing-space markers are actually shown', () => {
  for (const patch of [
    '@@ -1 +1 @@\n-const label = "café"\u00A0\n+const label = "café"',
    '@@ -1 +1 @@\n-const msg = "エラー"\u3000\n+const msg = "エラー"',
    '@@ -1 +1 @@\n-hello\u0001\n+hello\u0002',
    '@@ -1 +1 @@\n-\thello\u0001\n+\thello\u0002',
    '@@ -1 +1 @@\n-hello\u0001  \n+hello\u0002  ',
  ]) {
    const film = compose({ patch })
    assert.equal(film.warnings.some(w => w.includes('Arrows')), false, patch)
  }

  // An ASCII trailing space after a non-ASCII space still gets marked and warned.
  const trailingAscii = compose({ patch: '@@ -1 +1 @@\n-const msg = "エラー"\u3000 \n+const msg = "エラー"\u3000' })
  assert.match(trailingAscii.svg('patch'), /\u3000·/)
  assert.equal(trailingAscii.warnings.some(w => w.includes('Arrows')), true)
})
