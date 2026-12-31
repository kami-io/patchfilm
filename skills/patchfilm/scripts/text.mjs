// Fit terminal excerpts by display cells. Work on graphemes so the visible
// edge never cuts through a combining sequence or a family emoji.
const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' })
const doubleWidth = /[\p{Emoji_Presentation}\p{Regional_Indicator}\ufe0f\u20e3\uffe0-\uffe6\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff01-\uff60]/u
const width = cluster => doubleWidth.test(cluster) ? 2 : 1

export const xml = value => String(value)
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&apos;')

export function fit(text, limit, tail = false) {
  // Avoid feeding an entire minified source file through Intl.Segmenter.
  const cropped = text.length > 1024
  const part = !cropped ? text : tail ? text.slice(-1024) : text.slice(0, 1024)
  const list = Array.from(segmenter.segment(part.toWellFormed()), item => item.segment)
  if (tail) list.reverse()
  let cells = 0
  let size = 0
  for (const glyph of list) {
    if (cells + width(glyph) > limit) break
    cells += width(glyph)
    size++
  }
  const clipped = cropped || size < list.length
  if (clipped) {
    if (size && cells === limit) cells -= width(list[--size])
    cells++
  }
  const visible = list.slice(0, size)
  if (clipped) visible.push('…')
  return { text: (tail ? visible.reverse() : visible).join(''), clipped, cells }
}

// Only pan if the first difference would be beyond a shortened line.
// Keep about a third of the frame for context, walking backwards by whole
// graphemes. The differing code unit can itself be inside a grapheme.
export function replacementStart(a, b, leftLimit, rightLimit) {
  const limit = Math.min(leftLimit, rightLimit)
  if (a === b || (a.length < limit / 2 && b.length < limit / 2)) return 0
  let head = 0
  while (head < a.length && a[head] === b[head]) head++
  const hidden = (line, columns) => {
    const visible = fit(line, columns)
    return visible.clipped && head >= visible.text.length - 1
  }
  if (!hidden(a, leftLimit) && !hidden(b, rightLimit)) return 0

  const left = segmenter.segment(a)
  const right = segmenter.segment(b)
  let start = Math.min(left.containing(head)?.index ?? head, right.containing(head)?.index ?? head)
  let context = 0
  while (start && context < limit / 3) {
    const previous = left.containing(start - 1)
    start = previous.index
    context += width(previous.segment)
  }
  return start
}

// These are visual hints, not a language parser. Text never becomes markup.
const token = /\/\/.*|# .*$|"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|`(?:\\.|[^`\\])*`?|\b\d+(?:\.\d+)?\b|[A-Za-z_$][\w$]*/gu

export function highlight(line, palette) {
  let result = ''
  let last = 0
  for (const m of line.matchAll(token)) {
    const s = m[0]
    const color = s.startsWith('//') || s.startsWith('# ') ? palette.muted
      : /^['"`]/.test(s) ? palette.string
      : /^\d/.test(s) ? palette.number
      : /^(?:async|await|break|case|catch|class|const|continue|def|default|else|export|extends|false|for|from|func|function|if|import|in|interface|let|new|null|of|package|pub|return|static|struct|switch|throw|true|try|type|undefined|var|while|yield|None|True|False)$/.test(s) ? palette.keyword
      : line[m.index + s.length] === '(' ? palette.fn
      : null
    if (!color) continue
    result += xml(line.slice(last, m.index)) + '<tspan fill="' + color + '">' + xml(s) + '</tspan>'
    last = m.index + s.length
  }
  return result + xml(line.slice(last))
}
