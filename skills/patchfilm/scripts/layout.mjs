import { fit, highlight, replacementStart, xml } from './text.mjs'

const mono = 'ui-monospace, SFMono-Regular, Menlo, Consolas, Liberation Mono, monospace'
const sans = 'Inter, Helvetica Neue, Arial, sans-serif'

function text(content, x, y, size, fill, options = '') {
  return `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" ${options}>${xml(content)}</text>`
}

function count(rows, kind) {
  return rows.filter(row => row.kind === kind).length
}

// Pair a replacement only when the removed and added blocks have the same
// size and neither end is clipped by the excerpt window. Never reorder rows.
function changes(rows, margin, columns, beforeKind, afterKind) {
  const starts = new Map()
  const spans = new Map()
  let i = 0
  while (i < rows.length) {
    if (rows[i].kind !== 'del') {
      i++
      continue
    }
    const start = i
    while (rows[i]?.kind === 'del') i++
    const middle = i
    while (rows[i]?.kind === 'add') i++
    if (i - middle !== middle - start) continue
    if ((start === 0 && beforeKind === 'del') || (i === rows.length && afterKind === 'add')) continue
    const block = rows.slice(start, i)
    for (let j = 0; j < i - middle; j++) {
      const left = rows[start + j]
      const right = rows[middle + j]
      const a = left.text
      const b = right.text
      const others = block.filter(row => row !== left && row !== right)
      const from = replacementStart(a.slice(margin), b.slice(margin),
        columns - (left.noNewline ? 9 : 0), columns - (right.noNewline ? 9 : 0),
        others.map(row => row.text.slice(margin)))
      if (from) {
        starts.set(left, from)
        starts.set(right, from)
      }
      if (a.length + b.length > 512 || /[^\u0020-\u007e]/u.test(a + b)) continue
      let head = 0
      let tail = 0
      const length = Math.min(a.length, b.length)
      while (head < length && a[head] === b[head]) head++
      while (head + tail < length && a.at(-1 - tail) === b.at(-1 - tail)) tail++
      for (const row of [left, right]) {
        const size = row.text.length - head - tail
        if (size > 0 && size < row.text.trim().length) spans.set(row, { head, size })
      }
    }
  }
  return { spans, starts }
}

export function formatLineNumber(n) {
  return String(n).length > 9 ? '…' + String(n).slice(-8) : String(n)
}

export const VIEW_WARNINGS = {
  longLineNumbers: 'Very long line numbers show their last eight digits.',
  clipped: 'Some text is shortened with an ellipsis. Check the preview before sharing.',
}

export function applyViewWarnings(warnings, view) {
  if (view.longLineNumbers && !warnings.includes(VIEW_WARNINGS.longLineNumbers)) {
    warnings.push(VIEW_WARNINGS.longLineNumbers)
  }
  if (view.clipped && !warnings.includes(VIEW_WARNINGS.clipped)) {
    warnings.push(VIEW_WARNINGS.clipped)
  }
}

// Compute the exact text, clipping and scene rows shown in the film so SVG and
// Markdown exports share the same visible data without leaking hidden content.
export function visible(model) {
  const { rows, file, document: doc, example, beforeKind, afterKind } = model
  // Tabs have already been expanded. Other spaces may be the edit itself.
  const indents = rows.map(row => row.text.search(/[^ ]/)).filter(n => n >= 0)
  const margin = indents.length ? Math.min(256, ...indents) : 0
  let clipped = false
  function excerpt(value, limit, tail) {
    const result = fit(value, limit, tail)
    clipped ||= result.clipped
    return result
  }

  const title = excerpt(model.displayTitle, 39)
  const filename = excerpt(file, 54, true)
  const sampleName = example.length ? excerpt(doc.reproFile || 'Example', 54, true) : null
  const lineWidths = rows.map(row =>
    fit(row.text.slice(margin), 86).cells + (row.noNewline ? 9 : 0))
  lineWidths.push(...example.map(row => fit(row.text, 86).cells))
  const maxWidth = Math.max(1, ...lineWidths)
  const font = Math.max(18, Math.min(29, Math.floor(1580 / maxWidth)))
  const columns = Math.floor(1580 / font)
  const { spans, starts } = changes(rows, margin, columns, beforeKind, afterKind)
  if (starts.size) clipped = true

  const diffRows = rows.map(row => {
    const raw = row.text.slice(margin)
    const start = starts.get(row) || 0
    const source = excerpt(start ? '…' + raw.slice(start) : raw, columns - (row.noNewline ? 9 : 0))
    // Both tab labels and trailing dots replace the same number of code units.
    // Compare just the displayed slice so literal arrows and dots stay literal.
    const from = margin + start
    const to = from + source.text.length - Number(start > 0) - Number(source.clipped)
    return {
      kind: row.kind,
      hasWhitespaceMarker: row.unmarked !== undefined && row.unmarked.slice(from, to) !== row.text.slice(from, to),
      old: row.old,
      new: row.new,
      noNewline: Boolean(row.noNewline),
      start,
      panned: Boolean(start),
      source,
      text: source.text,
      clipped: source.clipped,
      span: spans.get(row) || null,
    }
  })

  const exampleRows = example.map(row => {
    const source = excerpt(row.text, columns)
    return {
      kind: row.kind,
      old: row.old,
      new: row.new,
      noNewline: false,
      start: 0,
      panned: false,
      source,
      text: source.text,
      clipped: source.clipped,
      span: null,
    }
  })

  const { before, after, command } = doc
  const results = [0, 1, 2].map(stage => {
    const value = stage === 0 ? before : stage === 2 ? after : ''
    let caption = value
    if (stage === 1 && before && after) {
      // Preserve both outcomes, even when one log line is much longer.
      const a = fit(before, 32).cells
      const b = fit(after, 32).cells
      const left = Math.max(16, 32 - b)
      const right = Math.max(16, 32 - a)
      caption = `${excerpt(before, left).text} → ${excerpt(after, right).text}`
    } else if (stage === 1 && (before || after)) {
      caption = before ? `Before · ${before}` : `After · ${after}`
    }
    const label = command || (caption && stage !== 1 ? 'Output' : '')
    const left = excerpt(label, caption ? 36 : 74)
    const right = excerpt(caption, label ? 36 : 72)
    return { value, left, right, code: !!command }
  })

  const scenes = [0, 1, 2].map(stage => {
    const isExample = exampleRows.length > 0 && stage !== 1
    const items = isExample ? exampleRows : diffRows.filter(item => stage === 1 || item.kind !== (stage ? 'del' : 'add'))
    return { stage, isExample, items }
  })

  let longLineNumbers = false
  for (const { stage, items } of scenes) {
    for (const item of items) {
      const n = stage === 0 || item.kind === 'del' ? item.old : item.new
      if (String(n).length > 9) longLineNumbers = true
    }
  }

  const deletions = count(rows, 'del')
  const additions = count(rows, 'add')
  const range = model.maxStart > 1 ? `Rows ${model.start}–${model.start + rows.length - 1} of ${model.length}` : ''
  const context = model.choices.length > 1 ? `Hunk ${doc.hunk} of ${model.choices.length}` : ''
  const fallback = [context, range].filter(Boolean).join(' · ')

  return {
    title,
    filename,
    sampleName,
    margin,
    font,
    columns,
    rows: diffRows,
    example: exampleRows,
    results,
    scenes,
    deletions,
    additions,
    range,
    context,
    fallback,
    clipped,
    longLineNumbers,
  }
}

// Keep the same font size and indentation as a line moves from frame to frame.
export function layout(model, p, view = visible(model)) {
  const { warnings } = model
  const { title, filename, sampleName, margin, font, columns, results, fallback } = view
  const titleSize = Math.min(60, Math.floor(1130 / Math.max(1, title.cells)))
  const stats = `−${view.deletions}   +${view.additions}`
  const heading = `<g font-family="${sans}">
    ${text(title.text, 65, 135, titleSize, p.ink, 'font-weight="700" letter-spacing="-1"')}
  </g>
  <rect x="64" y="182" width="1152" height="370" rx="20" fill="${p.bg}" opacity=".28"/>
  <rect x="64" y="174" width="1152" height="370" rx="20" fill="${p.panel}" stroke="${p.rim}" stroke-width="2"/>
  <path d="M65 241H1215" stroke="${p.rim}" stroke-width="1.5"/>
  <path d="M104 201l-7 7 7 7m20 -14 7 7 -7 7m-6 -19 -8 24" fill="none" stroke="${p.muted}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
`

  function codeRow(item, y, stage) {
    const { kind, noNewline, start, source, span } = item
    const edit = kind !== 'ctx'
    const color = edit ? p[kind] : p.muted
    const n = stage === 0 || kind === 'del' ? item.old : item.new
    const sign = kind === 'add' ? '+' : '−'
    const textY = Math.round(y + font * 0.34)
    const endMark = noNewline ? `<tspan fill="${p.muted}"> [no EOL]</tspan>` : ''
    const body = highlight(source.text, p) + endMark
    // Inline marks are ASCII-only. Account for the leading ellipsis.
    const offset = start ? margin + start - 1 : margin
    const mark = span && span.head >= offset && span.head + span.size - offset <= source.cells - Number(source.clipped)
      ? `<rect class="pfMark" x="${200 + (span.head - offset) * font * 0.605}" y="${y - 16}" width="${span.size * font * 0.605 + 4}" height="32" fill="${color}" fill-opacity=".29" rx="4"/>`
      : ''
    // Set an explicit advance for long lines to keep fallback fonts inside
    // the frame. Short lines use natural shaping for scripts such as Arabic.
    const spacing = (source.cells && /^[\x20-\x7e]+$/.test(source.text)) || source.cells > columns * 0.79
      ? ` textLength="${Math.round((source.cells + (noNewline ? 9 : 0)) * font * 0.605)}" lengthAdjust="spacingAndGlyphs"` : ''
    const lineLabel = formatLineNumber(n)
    const enter = stage === 1 && edit ? ` class="pf${kind === 'del' ? 'Delete' : 'Insert'}"` : ''
    return `<g${enter}>${edit ? `<rect x="66" y="${y - 17}" width="1148" height="34" fill="${p[kind + 'Bg']}"/>
      <rect x="65" y="${y - 17}" width="5" height="34" fill="${color}"/>
      ${text(sign, 167, y + 8, 24, color, 'font-weight="700"')}` : ''}
      ${mark}
      ${text(lineLabel, 148, y + 7, String(n).length > 5 ? 12 : 20, color, 'text-anchor="end"')}
      <text x="202" y="${textY}" fill="${p.text}" font-size="${font}" xml:space="preserve"${spacing}>${body}</text>
    </g>`
  }

  function result(stage) {
    const { value, left: leftText, right: rightText, code } = results[stage]
    const color = stage === 0 && value ? p.del : stage === 2 && value ? p.add : p.ink
    const icon = code ? `<path d="M72 596l10 10 -10 10m18 0h14" fill="none" stroke="${p.ink}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>` : ''
    return icon + text(leftText.text, code ? 122 : 67, 614, 23, p.ink) +
      text(rightText.text, 1214, 614, Math.min(30, Math.floor(820 / Math.max(1, rightText.cells))), color, 'text-anchor="end" font-weight="600"')
  }

  function scene({ stage, isExample, items }) {
    const name = ['BEFORE', 'PATCH', 'AFTER'][stage]
    const color = [p.del, p.ink, p.add][stage]
    const step = Math.min(45, Math.floor(278 / Math.max(1, items.length)))
    const first = 392 - (items.length - 1) * step / 2
    const empty = model.maxStart > 1
      ? (stage === 0 ? 'No old lines in this excerpt' : 'No new lines in this excerpt')
      : (stage === 0 ? 'Lines added here' : 'Lines removed here')
    const body = items.length
      ? items.map((item, i) => codeRow(item, first + i * step, stage)).join('\n')
      : text(empty, 640, 400, 25, p.muted, 'text-anchor="middle"')
    return `<g font-family="${mono}">
      <circle cx="76" cy="58" r="8" fill="${color}"/>
      ${text(`0${stage + 1}  /  ${name}`, 101, 65, 21, p.ink, 'font-weight="700" letter-spacing="3" xml:space="preserve"')}
      ${!isExample && fallback ? text(fallback, 342, 65, 20, p.ink) : ''}
      ${text(isExample ? sampleName.text : filename.text, 150, 216, 22, p.text, 'font-weight="600"')}
      ${text(isExample ? 'Example' : stats, 1178, 216, 22, p.muted, 'text-anchor="end" xml:space="preserve"')}
      ${body}
      ${result(stage)}
    </g>`
  }

  const scenes = view.scenes.map(scene)
  applyViewWarnings(warnings, view)
  return { heading: `<g font-family="${mono}">${heading}</g>`, scenes }
}
