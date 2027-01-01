import { prepare, stages } from './story.mjs'
import { palettes, landscape } from './themes.mjs'
import { applyViewWarnings, layout, visible } from './layout.mjs'
import { formatMarkdown } from './markdown.mjs'
import { xml } from './text.mjs'
import { sample, animation, sceneVisible } from './motion.mjs'

export function compose(input) {
  const model = prepare(input)
  const view = visible(model)
  applyViewWarnings(model.warnings, view)
  const p = palettes[model.document.theme]
  const { theme, duration } = model.document
  const description = [view.filename.text, 'Code change', model.maxStart > 1 ? 'excerpt' : ''].filter(Boolean).join(' · ')
  const track = `<path d="M64 672H1216" stroke="${p.ink}" stroke-opacity=".22" stroke-width="4"/>`
  const ticks = `<path d="M409.6 668V676M870.4 668V676" stroke="${p.bg}" stroke-width="6"/>`
  let rendered = null

  function svg(frame = 'animated') {
    const animated = frame === 'animated'
    const editor = frame === 'editor'
    const stage = stages.indexOf(frame)
    if (!animated && !editor && stage === -1 &&
        !(typeof frame === 'number' && frame >= 0 && frame <= 1)) {
      throw new Error('Expected an animated film, a named scene or a fraction of the timeline.')
    }
    if (!rendered) {
      const { heading, scenes } = layout(model, p, view)
      rendered = { base: landscape(theme) + heading, scenes }
    }
    const at = typeof frame === 'number' ? frame : stage < 0 ? 0.5 : [0.14, 0.5, 0.85][stage]
    const layers = rendered.scenes.map((scene, i) => {
      if (!editor && !animated && !sceneVisible(i, at)) return ''
      return `<g data-layer="${i}" class="pf${i}">${scene}</g>`
    }).join('\n')
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720" role="img" aria-labelledby="pfTitle pfDesc">
<title id="pfTitle">${xml(view.title.text)}</title>
<desc id="pfDesc">${xml(description)}</desc>
${animated ? animation(duration) : ''}
${sample(rendered.base + layers, at)}
${track}
<rect data-playhead="" class="pfTime" transform="translate(64 670) scale(${at} 1)" width="1152" height="4" fill="${p.ink}"/>
${ticks}
</svg>\n`.replace(/^[ \t]+\n/gm, '')
  }

  function markdown() {
    return formatMarkdown(model, view)
  }

  return { ...model, svg, markdown }
}
