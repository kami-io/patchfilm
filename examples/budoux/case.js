// Measure the actual output strings in index.html. Each sentence after the rule
// is a single text node containing one zero-width space between two phrases.
const slider = document.querySelector('#width-slider')
const output = document.querySelector('#width-output')
const presets = document.querySelectorAll('[data-width]')
const samples = ['before', 'after'].map(name => {
  const box = document.querySelector('#sample-' + name)
  const text = box.querySelector('hr').nextSibling
  const parent = text.parentElement
  document.querySelector('#' + name + '-word-break').textContent = getComputedStyle(parent).wordBreak
  document.querySelector('#' + name + '-parent').textContent = parent.localName
  return { text, chips: document.querySelector('#' + name + '-lines') }
})

// The two captures contain only BMP text. Range offsets match code units.
function renderedLines(text) {
  const range = document.createRange()
  const lines = []
  let lastTop = -Infinity
  for (let i = 0; i < text.length; i++) {
    if (text.data[i] === '\u200b') continue
    range.setStart(text, i)
    range.setEnd(text, i + 1)
    const { top, height } = range.getBoundingClientRect()
    // Small differences in glyph bounds can occur when the font falls back.
    if (top > lastTop + height / 2) {
      lines.push('')
      lastTop = top
    }
    lines[lines.length - 1] += text.data[i]
  }
  return lines
}

function measure() {
  for (const { text, chips } of samples) {
    const lines = renderedLines(text)
    if (lines.join('\n') === chips.dataset.lines) continue
    chips.dataset.lines = lines.join('\n')
    const split = lines.length > 1 && lines[0] !== text.data.split('\u200b')[0]
    chips.replaceChildren(...lines.map(line => {
      const chip = document.createElement('span')
      chip.className = split ? 'line-chip is-split' : 'line-chip'
      chip.textContent = line
      return chip
    }))
  }
}

function updateWidth() {
  const width = slider.valueAsNumber
  const percent = 100 * (width - Number(slider.min)) / (Number(slider.max) - Number(slider.min))
  const style = document.documentElement.style
  style.setProperty('--col-width', width + 'em')
  style.setProperty('--slider-pct', percent + '%')
  output.value = width + 'em'
  slider.setAttribute('aria-valuetext', output.value)
  for (const button of presets) {
    button.setAttribute('aria-pressed', String(Number(button.dataset.width) === width))
  }
  measure()
}

slider.addEventListener('input', updateWidth)
for (const button of presets) {
  button.addEventListener('click', () => {
    slider.value = button.dataset.width
    updateWidth()
  })
}
window.addEventListener('resize', measure)
document.fonts.ready.then(measure)
updateWidth()
