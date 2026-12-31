import { prepare, stages } from './story.mjs'
import { palettes, landscape } from './themes.mjs'
import { layout } from './layout.mjs'
import { xml, fit } from './text.mjs'
import { sample, animation, sceneVisible } from './motion.mjs'

export function compose(input) {
  const model = prepare(input)
  const p = palettes[model.document.theme]
  const { heading, scenes } = layout(model, p)
  const { theme, duration } = model.document
  const description = [fit(model.file, 54, true).text, 'Code change', model.maxStart > 1 ? 'excerpt' : ''].filter(Boolean).join(' · ')
  const base = landscape(theme) + heading
  const track = `<path d="M64 672H1216" stroke="${p.ink}" stroke-opacity=".22" stroke-width="4"/>`
  const ticks = `<path d="M409.6 668V676M870.4 668V676" stroke="${p.bg}" stroke-width="6"/>`

  function svg(frame = 'animated') {
    const animated = frame === 'animated'
    const editor = frame === 'editor'
    const stage = stages.indexOf(frame)
    if (!animated && !editor && stage === -1 &&
        !(typeof frame === 'number' && frame >= 0 && frame <= 1)) {
      throw new Error('Expected an animated film, a named scene or a fraction of the timeline.')
    }
    const at = typeof frame === 'number' ? frame : stage < 0 ? 0.5 : [0.14, 0.5, 0.85][stage]
    const layers = scenes.map((scene, i) => {
      if (!editor && !animated && !sceneVisible(i, at)) return ''
      return `<g data-layer="${i}" class="pf${i}">${scene}</g>`
    }).join('\n')
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720" role="img" aria-labelledby="pfTitle pfDesc">
<title id="pfTitle">${xml(fit(model.displayTitle, 39).text)}</title>
<desc id="pfDesc">${xml(description)}</desc>
${animated ? animation(duration) : ''}
${sample(base + layers, at)}
${track}
<rect data-playhead="" class="pfTime" transform="translate(64 670) scale(${at} 1)" width="1152" height="4" fill="${p.ink}"/>
${ticks}
</svg>\n`.replace(/^[ \t]+\n/gm, '')
  }

  return { ...model, svg }
}
