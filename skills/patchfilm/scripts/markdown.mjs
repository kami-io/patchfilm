import { prepare, WARNINGS } from './story.mjs'
import { formatLineNumber, VIEW_WARNINGS, visible } from './layout.mjs'

function longestRun(text, char) {
  let max = 0
  let current = 0
  for (let i = 0; i < text.length; i++) {
    if (text[i] === char) {
      current++
      if (current > max) max = current
    } else {
      current = 0
    }
  }
  return max
}

// Wrap every user-provided inline field in a CommonMark code span so user text
// stays verbatim and cannot become HTML, mentions, links or closing keywords.
function codeSpan(text) {
  const safe = String(text).replace(/\r\n?|\n/g, ' ')
  const fence = '`'.repeat(longestRun(safe, '`') + 1)
  const pad = safe.startsWith('`') || safe.endsWith('`') ||
    (safe.startsWith(' ') && safe.endsWith(' ') && /[^ ]/.test(safe))
  return pad ? `${fence} ${safe} ${fence}` : `${fence}${safe}${fence}`
}

function fencedBlock(lang, lines) {
  const body = lines.join('\n')
  const fence = '`'.repeat(Math.max(3, longestRun(body, '`') + 1))
  return `${fence}${lang}\n${body}\n${fence}`
}

function numRange(nums) {
  if (!nums.length) return null
  const first = Math.min(...nums)
  const last = Math.max(...nums)
  return {
    first,
    last,
    single: first === last,
    label: first === last ? formatLineNumber(first) : `${formatLineNumber(first)}–${formatLineNumber(last)}`,
  }
}

function describeLines(oldRange, newRange) {
  if (oldRange && newRange) {
    if (oldRange.first === newRange.first && oldRange.last === newRange.last) {
      return `${oldRange.single ? 'Line' : 'Lines'} ${oldRange.label}`
    }
    return `${oldRange.single ? 'Old line' : 'Old lines'} ${oldRange.label}, ${newRange.single ? 'new line' : 'new lines'} ${newRange.label}`
  }
  if (oldRange) return `${oldRange.single ? 'Old line' : 'Old lines'} ${oldRange.label}`
  if (newRange) return `${newRange.single ? 'New line' : 'New lines'} ${newRange.label}`
  return ''
}

export function buildMarkdown(model, view = visible(model)) {
  const { document: doc } = model
  const shownOld = []
  const shownNew = []
  for (const { stage, isExample, items } of view.scenes) {
    if (isExample) continue
    for (const item of items) {
      if (stage === 0 || item.kind === 'del') shownOld.push(item.old)
      else shownNew.push(item.new)
    }
  }
  const oldRange = numRange(shownOld)
  const newRange = numRange(shownNew)
  const scope = [
    view.context,
    view.range,
    describeLines(oldRange, newRange),
    `${view.deletions} removed, ${view.additions} added`,
  ].filter(Boolean).join(' · ')

  const sections = [
    '### Patch excerpt',
    [
      `- **Title** ${codeSpan(view.title.text)}`,
      `- **File** ${codeSpan(view.filename.text)}`,
      `- **Scope** ${scope}`,
    ].join('\n'),
  ]

  const diffLines = []
  for (const row of view.rows) {
    const prefix = row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ' '
    diffLines.push(prefix + row.text)
    if (row.noNewline) diffLines.push('\\ No newline at end of file')
  }
  sections.push(fencedBlock('diff', diffLines))

  const command = doc.command ? view.results[1].left : null
  const before = doc.before ? view.results[0].right : null
  const after = doc.after ? view.results[2].right : null
  const evidence = []
  if (command) evidence.push(`- **Check** ${codeSpan(command.text)}`)
  if (before) evidence.push(`- **Before** ${codeSpan(before.text)}`)
  if (after) evidence.push(`- **After** ${codeSpan(after.text)}`)
  if (evidence.length) {
    sections.push('### Verification', evidence.join('\n'))
  }

  if (view.example.length) {
    sections.push('### Example')
    if (doc.reproFile && view.sampleName) {
      sections.push(`- **Name** ${codeSpan(view.sampleName.text)}`)
    }
    sections.push(fencedBlock('', view.example.map(row => row.text)))
  }

  const transcriptClipped = view.title.clipped ||
    view.filename.clipped ||
    Boolean(doc.reproFile && view.sampleName?.clipped) ||
    view.rows.some(row => row.clipped || row.panned) ||
    view.example.some(row => row.clipped) ||
    Boolean(command?.clipped) ||
    Boolean(before?.clipped) ||
    Boolean(after?.clipped)

  const visibleTexts = [
    view.title.text,
    view.filename.text,
    doc.reproFile && view.sampleName ? view.sampleName.text : '',
    command ? command.text : '',
    before ? before.text : '',
    after ? after.text : '',
    ...view.rows.map(row => row.text),
    ...view.example.map(row => row.text),
  ]

  const hasWhitespace = view.rows.some(row => row.hasWhitespaceMarker)
  const hasReplacement = visibleTexts.some(text => text.includes('\uFFFD'))

  const notes = []
  if (transcriptClipped) {
    notes.push('- Ellipses (…) mark text shortened to fit the film frame.')
  }
  if (view.rows.every(row => row.kind === 'ctx')) {
    notes.push('- This excerpt contains only context lines.')
  }
  if (model.maxStart > 1 && view.rows.every(row => row.old === null)) {
    notes.push('- No old lines appear in this excerpt.')
  }
  if (model.maxStart > 1 && view.rows.every(row => row.new === null)) {
    notes.push('- No new lines appear in this excerpt.')
  }
  if (hasWhitespace) {
    notes.push('- Arrows (→) mark tabs and middle dots (·) mark trailing spaces in this edit.')
  }
  if (hasReplacement) {
    notes.push('- Replacement characters (\uFFFD) mark characters that could not be displayed safely.')
  }
  if (view.longLineNumbers) {
    notes.push('- Very long line numbers show their last eight digits.')
  }
  if (notes.length) {
    sections.push('### Notes', notes.join('\n'))
  }

  const warnings = []
  for (const note of model.warnings) {
    if (note === WARNINGS.noNewline) continue
    if (note === WARNINGS.whitespace && !hasWhitespace) continue
    if (note === WARNINGS.replacement && !hasReplacement) continue
    if (note === VIEW_WARNINGS.clipped || note === VIEW_WARNINGS.longLineNumbers) continue
    warnings.push(note === WARNINGS.emptyExample ? 'Empty example ignored.' : note)
  }
  if (view.longLineNumbers) warnings.push(VIEW_WARNINGS.longLineNumbers)
  if (transcriptClipped) {
    warnings.push('Some text is shortened with an ellipsis. Check the transcript before sharing.')
  }

  return { body: sections.join('\n\n') + '\n', warnings }
}

export function formatMarkdown(model, view = visible(model)) {
  return buildMarkdown(model, view).body
}

export function renderMarkdown(input) {
  return buildMarkdown(prepare(input)).body
}
