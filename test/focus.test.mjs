import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parsePatch, extractHunkPatch } from '../skills/patchfilm/scripts/patch.mjs'
import { focusDocument } from '../skills/patchfilm/scripts/story.mjs'
import { compose } from '../skills/patchfilm/scripts/render.mjs'
import { examples } from '../app/examples.mjs'
import { exportPanel } from '../app/export.mjs'

const cli = fileURLToPath(new URL('../skills/patchfilm/scripts/patchfilm.mjs', import.meta.url))
const runCli = (args, input = '') => {
  const res = spawnSync(process.execPath, [cli, ...args], { input, encoding: 'utf8', timeout: 10000 })
  assert.ifError(res.error)
  return res
}

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'patchfilm-focus-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function fakeDom(t) {
  const downloads = [], blobs = new Map()
  let seq = 0
  class El {
    constructor(tag) { Object.assign(this, { tagName: tag.toUpperCase(), children: [], innerHTML: '', textContent: '', download: '', href: '', onclick: null }) }
    append(...ns) { this.children.push(...ns) }
    insertBefore(n, ref) { const i = this.children.indexOf(ref); i < 0 ? this.children.push(n) : this.children.splice(i, 0, n) }
    replaceChildren(...ns) { this.children = [...ns] }
    click() { if (this.tagName === 'A') downloads.push({ name: this.download, href: this.href }) }
    remove() {}
  }
  const prev = [globalThis.document, URL.createObjectURL, URL.revokeObjectURL, globalThis.setTimeout]
  Object.assign(globalThis, { document: { body: new El('body'), createElement: tag => new El(tag) }, setTimeout: () => 0 })
  URL.createObjectURL = blob => { const id = `blob:t-${++seq}`; blobs.set(id, blob); return id }
  URL.revokeObjectURL = () => {}
  t.after(() => { [globalThis.document, URL.createObjectURL, URL.revokeObjectURL, globalThis.setTimeout] = prev })
  return { downloads, blobs, panel: new El('div') }
}

const multiDiff = [
  'commit 8f3b21c4a9d7e6f51234567890abcdef12345678', 'Author: Private <p@corp.invalid>', '', '    INTERNAL-999', '',
  'diff --git a/sec.png b/sec.png', 'Binary files /dev/null and b/sec.png differ',
  'diff --git a/old.md b/new.md', 'rename from old.md', 'rename to new.md',
  'diff --git a/src/secret.js b/src/secret.js', '--- a/src/secret.js', '+++ b/src/secret.js', '@@ -1 +1 @@', '-SECRET_A', '+SECRET_B',
  'diff --git a/src/old-priv.js b/src/target.js', 'rename from src/old-priv.js', 'rename to src/target.js', 'index 111..222 100644',
  '--- a/src/old-priv.js', '+++ b/src/target.js',
  '@@ -1 +1 @@', '-ignoredBefore', '+ignoredBefore2',
  '@@ -40,9 +42,9 @@ export function keepZero(n) {',
  ' const a = 1', ' const b = 2', ' const c = 3', ' const d = 4', '-const v = n || "—"', '+const v = n ?? "—"', ' const e = 5', ' const f = 6', ' const g = 7', ' return v',
  'diff --git a/src/later.js b/src/later.js', '--- a/src/later.js', '+++ b/src/later.js', '@@ -5 +5 @@', '-tailA', '+tailB', '-- ', '2.47.1',
].join('\n')

test('focuses a non-first hunk without leaking metadata/files and reopens in editor + CLI', t => {
  const orig = compose({
    patch: multiDiff, hunk: 3, start: 3, title: '', command: 'keepZero(0)',
    before: '"—"', after: '"0"', theme: 'lagoon', duration: 11, repro: 'keepZero(0)', reproFile: 'check.js',
  })
  const beforeJson = JSON.stringify(orig.document)
  const { document: focused, trimmed } = focusDocument(orig.document)
  assert.equal(trimmed, true)
  assert.equal(JSON.stringify(orig.document), beforeJson)
  assert.deepEqual({ ...focused, patch: '' }, { ...orig.document, patch: '', hunk: 1 })

  const text = JSON.stringify(focused)
  for (const leak of ['8f3b21c4', 'corp.invalid', 'INTERNAL-999', 'sec.png', 'old.md', 'secret.js', 'SECRET_A', 'old-priv.js', 'ignoredBefore', 'later.js', 'tailA', 'diff --git', '2.47.1']) {
    assert.equal(text.includes(leak), false, `must not retain ${leak}`)
  }
  assert.match(focused.patch, /^--- a\/src\/target\.js\n\+\+\+ b\/src\/target\.js\n@@ -40,9 \+42,9 @@ export function keepZero\(n\) \{/)
  assert.match(focused.patch, /const a = 1[\s\S]*return v/)

  const reopened = compose(JSON.parse(text))
  assert.deepEqual(reopened.document, focused)
  assert.deepEqual(reopened.rows, orig.rows)
  assert.equal(reopened.file, 'src/target.js')
  assert.equal(reopened.displayTitle, orig.displayTitle)
  assert.equal(reopened.svg('before'), orig.svg('before'))
  assert.equal(reopened.svg('after'), orig.svg('after'))
  assert.equal(reopened.svg('patch'), orig.svg('patch').replace('Hunk 3 of 4 · ', ''))
  assert.equal(focusDocument(reopened.document).trimmed, false)

  const story = join(scratch(t), 'focused.json')
  writeFileSync(story, JSON.stringify(focused, null, 2) + '\n')
  assert.equal(runCli(['--story', story]).stdout, reopened.svg())
  assert.deepEqual(JSON.parse(runCli(['--story', story, '--list', '--json']).stdout), [{ hunk: 1, file: 'src/target.js', old: 40, new: 42 }])
})

test('data-driven edge cases round-trip losslessly without leakage', () => {
  const skip = '--- a/skip.js\n+++ b/skip.js\n@@ -1 +1 @@\n-drop1\n\\ No newline at end of file\n+drop2\n'
  const cases = [
    ['created /dev/null', `${skip}--- /dev/null\n+++ b/src/new.js\n@@ -0,0 +1 @@\n+added`, 2, /^--- \/dev\/null\n\+\+\+ b\/src\/new\.js\n/],
    ['deleted /dev/null', `${skip}--- a/src/old.js\n+++ /dev/null\n@@ -1 +0,0 @@\n-gone\n\\ No newline at end of file`, 2, /^--- a\/src\/old\.js\n\+\+\+ \/dev\/null\n/],
    ['--no-prefix literal b/ new', `${skip}diff --git b/real.js b/real.js\n--- /dev/null\n+++ b/real.js\n@@ -0,0 +1 @@\n+x`, 2, /^--- \/dev\/null\n\+\+\+ b\/b\/real\.js\n/],
    ['--no-prefix literal a/ del', `${skip}diff --git a/real.js a/real.js\n--- a/real.js\n+++ /dev/null\n@@ -1 +0,0 @@\n-y`, 2, /^--- a\/a\/real\.js\n\+\+\+ \/dev\/null\n/],
    ['spaces & trailing space', `${skip}--- "a/my dir/file "\n+++ "b/my dir/file "\n@@ -2 +2 @@\n-a\n+b`, 2, /^--- "a\/my dir\/file "/],
    ['non-Latin & quoted escapes', `${skip}--- "a/\\346\\227\\245\\346\\234\\254\\350\\252\\236/\\"q\\"\\t\\n.py"\t2026-01-01\n+++ "b/\\346\\227\\245\\346\\234\\254\\350\\252\\236/\\"q\\"\\t\\n.py"\t2026-01-02\n@@ -3 +3 @@\n-x\n+y`, 2, /^--- "a\/日本語\/\\"q\\"\\t\\n\.py"\n/],
    ['CRLF, BOM & header-like code', `\uFEFF${skip}--- a/doc.md\r\n+++ b/doc.md\r\n@@ -1,6 +1,6 @@\r\n----\r\n+---\r\n--- a/fake.txt\r\n+++ b/fake.txt\r\n-@@ -1 +1 @@\r\n+@@ -2 +2 @@\r\n-diff --cc x\r\n+diff --git a/x b/x\r\n-\\ No newline at end of file\r\n+\\ No newline at end of file\r\n keep\r\n`, 2, /^--- a\/doc\.md\n/],
    ['pure add in existing file', `${skip}--- a/e.js\n+++ b/e.js\n@@ -5,0 +6,2 @@\n+a\n+b`, 2, /^--- a\/e\.js\n\+\+\+ b\/e\.js\n/],
    ['headerless + trailing unused header', '@@ -4 +5 @@ fn()\n-a\n+b\n--- a/trailing.js\n+++ b/trailing.js\n', 1, /^@@ -4 \+5 @@ fn\(\)\n/],
    ['plain rename drops old path', '--- src/old-secret.js\n+++ src/public.js\n@@ -1 +1 @@\n-a\n+b\n', 1, /^--- a\/src\/public\.js\n\+\+\+ b\/src\/public\.js\n/],
    ['single-hunk commit preamble keeps identical SVG', 'commit 1111111111111111111111111111111111111111\nAuthor: Dev <d@x>\n\ndiff --git a/s.js b/s.js\n--- a/s.js\t2026-01-01\n+++ b/s.js\t2026-01-02\n@@ -1 +1 @@\n-old\n+new', 1, /^--- a\/s\.js\n/, true],
  ]

  for (const [label, patch, hunk, pattern, sameSvg] of cases) {
    const origHunks = parsePatch(patch)
    const { patch: extracted, trimmed } = extractHunkPatch(patch, hunk)
    assert.equal(trimmed, true, label)
    assert.match(extracted, pattern, label)
    assert.equal(extracted.includes('\r') || extracted.includes('\uFEFF'), false, label)
    assert.doesNotMatch(extracted, /skip\.js|drop1|trailing\.js|old-secret/, label)
    assert.deepEqual(parsePatch(extracted), [origHunks[hunk - 1]], label)

    const origFilm = compose({ patch, hunk })
    const focused = focusDocument(origFilm.document)
    const reopened = compose(focused.document)
    assert.deepEqual(reopened.document, focused.document, label)
    assert.deepEqual(reopened.rows, origFilm.rows, label)
    assert.equal(reopened.file, origFilm.file, label)
    assert.equal(focusDocument(reopened.document).trimmed, false, label)
    if (sameSvg) assert.equal(reopened.svg(), origFilm.svg(), label)
  }

  // Trailing data CRs before LF survive extract/reparse with and without no-newline marker.
  for (const crPatch of [
    `${skip}--- a/cr.txt\n+++ b/cr.txt\n@@ -1 +1 @@\n-old\r\r\n+new\r\r\n\\ No newline at end of file`,
    `${skip}--- a/cr.txt\n+++ b/cr.txt\n@@ -1 +1 @@\n-old\r\r\n+new\r\r\n`,
  ]) {
    const origHunks = parsePatch(crPatch)
    const { patch: extracted, trimmed } = extractHunkPatch(crPatch, 2)
    assert.equal(trimmed, true)
    assert.deepEqual(parsePatch(extracted), [origHunks[1]])
  }
})

test('skips focused export on built-in/minimal diffs and rejects out-of-range hunks', () => {
  for (const ex of Object.values(examples)) {
    const doc = compose(ex).document
    assert.deepEqual(focusDocument(doc), { document: doc, trimmed: false })
  }
  assert.equal(extractHunkPatch('--- a/f.js\r\n+++ b/f.js\r\n@@ -1,1 +1,1 @@\r\n-a\r\n+b\r\n', 1).trimmed, false)
  assert.equal(extractHunkPatch('--- a/my file.js\t\n+++ b/my file.js\t\n@@ -1 +1 @@\n-a\n+b\n', 1).trimmed, false)
  for (const bad of [0, 2, 1.5]) assert.throws(() => extractHunkPatch('@@ -1 +1 @@\n-a\n+b', bad), RangeError)
})

test('exportPanel omits when unnecessary, keeps copy tight, and leaves full project unsaved', async t => {
  const dom = fakeDom(t)
  const open = (film, saved = () => {}) => {
    const dialog = { open: true, close() { this.open = false } }
    dom.panel.replaceChildren()
    exportPanel({ film, position: 0.5, dialog, panel: dom.panel, notify: () => {}, saved })
    return {
      dialog,
      buttons: dom.panel.children.filter(e => e.tagName === 'BUTTON'),
      notes: dom.panel.children.filter(e => e.tagName === 'P'),
    }
  }

  assert.equal(open(compose(examples.zero)).buttons.length, 6)

  const multi = '--- a/secret.js\n+++ b/secret.js\n@@ -1 +1 @@\n-s1\n+s2\n--- a/pub.js\n+++ b/pub.js\n@@ -10,9 +10,9 @@\n l1\n l2\n l3\n l4\n-old\n+new\n l6\n l7\n l8\n l9'
  const film = compose({ patch: multi, hunk: 2, start: 2, title: 'Fix pub', command: 'check()', before: 'bad', after: 'ok' })
  const fullJson = JSON.stringify(film.document, null, 2) + '\n'
  let saved = 0
  const ui = open(film, () => { saved++ })
  assert.equal(ui.buttons.length, 7)
  const fullBtn = ui.buttons.find(b => /Editable project/.test(b.innerHTML))
  const focusBtn = ui.buttons.find(b => /Selected hunk project/.test(b.innerHTML))
  assert.match(focusBtn.innerHTML, /file path.*full hunk.*offscreen.*evidence.*full project stays unsaved.*<strong>\.json<\/strong>/i)
  assert.deepEqual(ui.notes.map(n => n.textContent), ['Check for private paths, tokens and personal data before sharing.'])

  await focusBtn.onclick()
  assert.equal(saved, 0)
  assert.equal(ui.dialog.open, false)
  assert.equal(dom.downloads[0].name, 'fix-pub-hunk-2.json')
  const focusText = await dom.blobs.get(dom.downloads[0].href).text()
  assert.doesNotMatch(focusText, /secret\.js|s1|s2/)
  const reopened = compose(JSON.parse(focusText))
  assert.deepEqual(reopened.rows, film.rows)
  assert.equal(open(reopened).buttons.length, 6)

  dom.downloads.length = 0
  await fullBtn.onclick()
  assert.equal(saved, 1)
  assert.equal(dom.downloads[0].name, 'fix-pub.json')
  assert.equal(await dom.blobs.get(dom.downloads[0].href).text(), fullJson)

  const trimmed1 = compose({ patch: 'diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-x\n+y', title: 'Trimmed' })
  dom.downloads.length = 0
  await open(trimmed1, () => { saved++ }).buttons.find(b => /Selected hunk project/.test(b.innerHTML)).onclick()
  assert.equal(saved, 1)
  assert.equal(dom.downloads[0].name, 'trimmed-hunk.json')

  // Focused diff exceeding 1 MiB (e.g. short path renamed to ~550 KB path) shows a visible safe error without falling back.
  const longPath = 'secret-path-' + 'p'.repeat(550_000) + '.js'
  const overLimit = open(compose({ patch: `--- a/x\n+++ b/${longPath}\n@@ -1 +1 @@\n-a\n+b\n` }))
  assert.equal(overLimit.buttons.length, 6)
  assert.equal(overLimit.buttons.some(b => /Selected hunk/.test(b.innerHTML)), false)
  assert.equal(overLimit.notes.length, 2)
  assert.match(overLimit.notes[1].textContent, /1 MiB.*Editable project includes/i)
  assert.doesNotMatch(overLimit.notes[1].textContent, /secret-path|pppp/)
})

test('CLI --export-hunk writes focused v1 JSON to stdout or new -o file with overrides', t => {
  const dir = scratch(t)
  const diffFile = join(dir, 'multi.diff')
  const reproFile = join(dir, 'check.js')
  const storyFile = join(dir, 'full.json')
  const outFile = join(dir, 'hunk3.json')
  writeFileSync(diffFile, multiDiff)
  writeFileSync(reproFile, 'keepZero(0)\n')
  writeFileSync(storyFile, JSON.stringify({ version: 1, patch: multiDiff, hunk: 1, start: 1, title: 'Old title', theme: 'paper' }))

  // Diff file + overrides -> new -o file (ends with newline, reopens cleanly in CLI + compose)
  const toFile = runCli([diffFile, '--hunk', '3', '--start', '3', '--title', 'Keep zero', '--command', 'keepZero(0)', '--before=-1', '--after=0', '--theme', 'lagoon', '--duration', '7', '--repro', reproFile, '--export-hunk', '-o', outFile])
  assert.equal(toFile.status, 0, toFile.stderr)
  assert.equal(toFile.stdout, '')
  assert.match(toFile.stderr, /^Created /)
  const raw = readFileSync(outFile, 'utf8')
  assert.equal(raw.endsWith('\n'), true)
  const doc = JSON.parse(raw)
  assert.deepEqual({ ...doc, patch: '' }, { version: 1, patch: '', title: 'Keep zero', command: 'keepZero(0)', before: '-1', after: '0', theme: 'lagoon', duration: 7, hunk: 1, start: 3, repro: 'keepZero(0)\n', reproFile: 'check.js' })
  assert.doesNotMatch(raw, /secret\.js|old-priv\.js|later\.js|8f3b21c4/)
  assert.equal(runCli(['--story', outFile]).stdout, compose(doc).svg())

  // Existing file protection: refuses overwrite and keeps original bytes intact
  const overwrite = runCli(['--demo', '--export-hunk', '-o', outFile])
  assert.equal(overwrite.status, 1)
  assert.match(overwrite.stderr, /exists/)
  assert.equal(readFileSync(outFile, 'utf8'), raw)

  // Stdin pipe, --story with --hunk override (resets start), and existing example JSON -> stdout
  const fromStdin = runCli(['--hunk', '3', '--start', '3', '--export-hunk'], multiDiff)
  assert.equal(fromStdin.status, 0, fromStdin.stderr)
  assert.equal(fromStdin.stderr, '')
  assert.equal(fromStdin.stdout.endsWith('\n'), true)
  assert.equal(JSON.parse(fromStdin.stdout).start, 3)

  const fromStory = runCli(['--story', storyFile, '--hunk', '3', '--export-hunk'])
  assert.equal(fromStory.status, 0, fromStory.stderr)
  const storyDoc = JSON.parse(fromStory.stdout)
  assert.equal(storyDoc.hunk, 1)
  assert.equal(storyDoc.title, 'Old title')
  assert.equal(storyDoc.theme, 'paper')
  assert.deepEqual(compose(storyDoc).document, storyDoc)

  const litPath = fileURLToPath(new URL('../examples/lit.json', import.meta.url))
  const fromLit = runCli(['--story', litPath, '--export-hunk'])
  assert.equal(fromLit.status, 0, fromLit.stderr)
  assert.equal(fromLit.stdout, readFileSync(litPath, 'utf8'))
  assert.deepEqual(JSON.parse(runCli(['--demo', '--export-hunk']).stdout), compose(examples.zero).document)
})

test('CLI --export-hunk rejects invalid flag combos before reading stdin and writes nothing on error', t => {
  const dir = scratch(t)
  const badOut = join(dir, 'never-created.json')

  // Reject --list / --frame / --json combos BEFORE reading stdin (even invalid non-UTF8 / non-diff stdin)
  for (const [args, pattern] of [
    [['--export-hunk', '--list'], /--list/],
    [['--export-hunk', '--list', '--json'], /--list/],
    [['--export-hunk', '--frame', 'patch'], /--frame/],
    [['--export-hunk', '--json'], /--json requires --list/],
  ]) {
    const r = runCli(args, Buffer.from([0xff]))
    assert.equal(r.status, 1)
    assert.equal(r.stdout, '')
    assert.match(r.stderr, pattern)
  }

  // Invalid hunk or malformed input must not write stdout or create -o file
  for (const [args, input] of [
    [['--hunk', '99', '--export-hunk', '-o', badOut], multiDiff],
    [['--export-hunk', '-o', badOut], 'not a diff\n'],
  ]) {
    const r = runCli(args, input)
    assert.equal(r.status, 1)
    assert.equal(r.stdout, '')
    assert.match(r.stderr, /^PatchFilm:/)
    assert.equal(existsSync(badOut), false)
  }
})
