import { parsePatch, extractHunkPatch } from './patch.mjs'

export const themes = ['ember', 'lagoon', 'paper', 'mono']
export const stages = ['before', 'patch', 'after']
export const MAX_ROWS = 8
export const WARNINGS = {
  emptyExample: 'Empty example ignored. Showing the code in the outer scenes.',
  noNewline: 'The end marker indicates a missing final newline.',
  whitespace: 'Arrows indicate tabs and dots indicate trailing spaces in this edit.',
  replacement: 'Some characters could not be displayed safely and appear as \uFFFD.',
}

// The demo is a normal, editable document. No example text is inherited on import.
export const demo = {
  version: 1,
  title: 'Zero is a valid count',
  patch: [
    '--- a/src/counter.js',
    '+++ b/src/counter.js',
    '@@ -12,4 +12,4 @@',
    ' export function formatCount(count, fallback = "—") {',
    '-  const value = count || fallback',
    '+  const value = count ?? fallback',
    '   return String(value)',
    ' }',
  ].join('\n'),
  command: 'formatCount(0)',
  before: '"—"',
  after: '"0"',
  theme: 'ember',
  duration: 9,
}

const viewerControls = /[\u0000-\u0008\u000a-\u001f\ufeff\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu

function clean(s) {
  return s.toWellFormed().replace(viewerControls, '�').replace(/[\ufffe\uffff]/gu, '�')
    .replace(/\t/g, '  ')
}

// Only tabs and ASCII spaces get visible markers. Leave text such as NBSP intact.
function trimMarkerSpace(text) {
  let end = text.length
  while (end && (text[end - 1] === ' ' || text[end - 1] === '\t')) end--
  return text.slice(0, end)
}

function field(value, name, limit) {
  if (value === undefined) return ''
  if (typeof value !== 'string') throw new TypeError(`${name} must be text.`)
  if (value.length > limit) throw new RangeError(`${name} is limited to ${limit} characters.`)
  return clean(value.replace(/\r\n?|\n/g, ' ')).trim()
}

function integer(value, name, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be a whole number from ${min} to ${max}.`)
  }
  return value
}

// Keep the patch value unmodified while numbering rows. A leading tab changes
// how the excerpt is displayed, never what the user gets back in the editor.
function numberedRows(hunk) {
  let left = hunk.oldStart
  let right = hunk.newStart
  return hunk.lines.map(({ kind, text, noNewline }) => ({
    kind,
    text: clean(text),
    original: text,
    noNewline,
    old: kind === 'add' ? null : left++,
    new: kind === 'del' ? null : right++,
  }))
}

function chooseWindow(rows) {
  const change = rows.findIndex(row => row.kind !== 'ctx')
  let boundary = change
  while (rows[boundary]?.kind === 'del') boundary++
  let end = boundary
  while (rows[end]?.kind === 'add') end++
  const max = rows.length - MAX_ROWS
  // For a large replacement, show both sides of the first edit.
  if (end - change > MAX_ROWS && boundary > change && end > boundary) {
    return Math.min(max, Math.max(change, boundary - Math.floor(MAX_ROWS / 2)))
  }
  const pad = end - change < MAX_ROWS ? 1 : 0
  return Math.max(0, Math.min(change - pad, max))
}

function hasChanges(hunk) {
  return hunk.lines.some(row => row.kind !== 'ctx')
}

function choicesFor(hunks) {
  return hunks.map(h => ({ file: clean(h.file || 'patch'), old: h.oldStart, new: h.newStart }))
}

export function listHunks(patch) {
  return choicesFor(parsePatch(patch))
}

export function focusDocument(input) {
  const model = prepare(input)
  const { patch, trimmed } = extractHunkPatch(model.document.patch, model.document.hunk)
  return { document: { ...model.document, patch, hunk: 1 }, trimmed }
}

export function prepare(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Open a PatchFilm document or paste a unified diff.')
  }
  if (input.version !== undefined && input.version !== 1) {
    throw new Error('This editor supports version 1 of the PatchFilm format.')
  }
  const { patch, theme = 'ember', duration = 9 } = input
  if (typeof patch !== 'string' || !patch.trim()) throw new Error('Paste a unified diff to begin.')
  if (!themes.includes(theme)) throw new Error(`Choose a theme: ${themes.join(', ')}.`)
  integer(duration, 'Duration in seconds', 3, 30)
  const hunks = parsePatch(patch)
  const first = hunks.findIndex(hasChanges)
  const hunk = integer(input.hunk ?? Math.max(1, first + 1), 'Hunk', 1, hunks.length)
  const selected = hunks[hunk - 1]
  if (!hasChanges(selected)) throw new Error('Choose a hunk with an addition or deletion.')
  const rows = numberedRows(selected)
  const maxStart = Math.max(1, rows.length - MAX_ROWS + 1)
  const start = integer(input.start ?? chooseWindow(rows) + 1, 'First row', 1, maxStart)
  const offset = start - 1
  const visible = rows.slice(offset, offset + MAX_ROWS)
  const beforeKind = offset > 0 ? rows[offset - 1].kind : null
  const afterKind = offset + visible.length < rows.length ? rows[offset + visible.length].kind : null
  const file = clean(selected.file || 'patch')
  const basename = file.split(/[\\/]/).pop() || 'patch'
  // Keep the derived name out of the editable document. A later selection
  // must not carry a different file's name into a preview or download.
  const title = field(input.title, 'Title', 100)
  const displayTitle = title || `Update ${basename.slice(0, 75).toWellFormed()}`
  const command = field(input.command, 'Command', 160)
  const before = field(input.before, 'Before output', 160)
  const after = field(input.after, 'After output', 160)
  const raw = input.repro ?? ''
  if (typeof raw !== 'string' || raw.length > 4096) {
    throw new Error('The example is limited to 4,096 characters.')
  }
  const repro = raw.replace(/\r\n?/g, '\n')
  const example = repro.trim() ? repro.replace(/\n$/, '').split('\n').map((line, i) => ({
    kind: 'ctx', text: clean(line), old: i + 1, new: i + 1,
  })) : []
  if (example.length > MAX_ROWS) throw new Error(`The example can contain up to ${MAX_ROWS} lines.`)
  const reproFile = example.length ? field(input.reproFile, 'Example name', 120) : ''
  const warnings = []
  if (repro && !example.length) warnings.push(WARNINGS.emptyExample)
  if (rows.length > visible.length) {
    warnings.push(`Excerpt shows rows ${start}–${start + visible.length - 1} of ${rows.length}.`)
  }
  if (visible.every(row => row.kind === 'ctx')) warnings.push('This excerpt contains only context.')
  if (visible.some(row => row.noNewline)) {
    warnings.push(WARNINGS.noNewline)
  }
  // Make a tab or a trailing-space change legible when it would otherwise
  // collapse to the same visible code on both sides.
  const edits = visible.filter(row => row.kind !== 'ctx').map(row => {
    const prefix = trimMarkerSpace(row.original)
    const suffix = row.original.slice(prefix.length).replaceAll(' ', '·')
    return {
      row,
      content: trimMarkerSpace(row.text),
      marked: clean((prefix + suffix).replaceAll('\t', '→ ')),
    }
  })
  for (const { row, content, marked } of edits) {
    if (marked === row.text) continue
    if (!edits.some(other => other.row.kind !== row.kind &&
      other.content === content && other.marked !== marked)) continue
    row.unmarked = row.text
    row.text = marked
  }
  if (visible.some(row => row.unmarked !== undefined)) {
    warnings.push(WARNINGS.whitespace)
  }
  if (visible.some(row => row.text.includes('�')) || [file, title, command, before, after, example.length ? reproFile : '', ...example.map(row => row.text)].some(s => s.includes('�'))) {
    warnings.push(WARNINGS.replacement)
  }
  return {
    document: { version: 1, patch, title, command, before, after, theme, duration, hunk, start, repro, reproFile },
    example,
    displayTitle,
    choices: choicesFor(hunks).map((choice, i) => ({ ...choice, selectable: hasChanges(hunks[i]) })),
    file,
    start,
    maxStart,
    length: rows.length,
    rows: visible,
    beforeKind,
    afterKind,
    warnings,
  }
}
