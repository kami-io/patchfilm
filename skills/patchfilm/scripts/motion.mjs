// Each key is [percentage of film, opacity, x, y]. Use identical numbers
// for the inline editor, standalone CSS, and sampled raster frames.
export const stops = [0, 0.3, 0.7, 1]
const tracks = {
  pf0: [[0, 1], [27, 1], [30.5, 0, 0, -13], [100, 0]],
  pf1: [[0, 0], [29, 0, 0, 13], [32, 1], [67, 1], [70.5, 0, 0, -13], [100, 0]],
  pf2: [[0, 0], [69, 0, 0, 13], [72, 1], [100, 1]],
  pfMark: [[0, 1], [32, 1], [40, .36], [46, 1], [54, .42], [64, 1], [100, 1]],
  pfDelete: [[0, 1], [29, .36, -12], [35, 1], [100, 1]],
  pfInsert: [[0, 1], [29, .15, 20], [35, .15, 20], [40, 1], [100, 1]],
  pfBirds: [[0, 0, -105, 13], [12, 1, -80, 5], [38, 1, -21, -6], [60, 1, 21, -1],
    [88, 1, 82, -23], [100, 0, 105, -25]],
  pfTide: [[0, 1], [25, 1, 12, 7], [50, 1, 0, -3], [75, 1, -14, -8], [100, 1]],
}

function pose(track, at) {
  const pos = at * 100
  const to = track.findIndex(([time]) => time >= pos)
  const [a, opacity, x = 0, y = 0] = track[Math.max(0, to - 1)]
  if (to <= 0) return [opacity, x, y]
  const [b, next, dx = 0, dy = 0] = track[to]
  const t = (pos - a) / (b - a)
  return [opacity + (next - opacity) * t, x + (dx - x) * t, y + (dy - y) * t]
}

export function sceneVisible(index, at) {
  return pose(tracks['pf' + index], at)[0] > 0
}

const nodes = new WeakMap()

export function paintAt(svg, t) {
  if (!nodes.has(svg)) {
    const groups = Object.entries(tracks).map(([name, track]) => [track, svg.querySelectorAll('.' + name)])
    nodes.set(svg, { groups, bar: svg.querySelector('[data-playhead]') })
  }
  const { groups, bar } = nodes.get(svg)
  for (const [track, elements] of groups) {
    if (!elements.length) continue
    const [opacity, x, y] = pose(track, t)
    for (const layer of elements) {
      layer.setAttribute('opacity', String(opacity))
      layer.setAttribute('transform', `translate(${x} ${y})`)
    }
  }
  bar.setAttribute('transform', `translate(64 670) scale(${t} 1)`)
}

export function sample(markup, at) {
  // Attribute values from the user's text are XML-escaped before this point.
  return markup.replace(/class="(pf\w+)"/g, (attr, name) => {
    const [opacity, x, y] = pose(tracks[name], at)
    return `${attr} opacity="${opacity}" transform="translate(${x} ${y})"`
  })
}

export function animation(seconds) {
  const rules = Object.entries(tracks).map(([name, track]) => {
    const points = track.map(([t, opacity, x = 0, y = 0]) =>
      `${t}%{opacity:${opacity};transform:translate(${x}px,${y}px)}`).join('')
    return `@keyframes ${name}{${points}} .${name}{animation:${name} ${seconds}s linear infinite}`
  })
  // Without a CSS animation engine (or with reduced motion), show the diff.
  return `<style>@media (prefers-reduced-motion:no-preference){
${rules.join('\n')}
@keyframes pfTime{from{transform:translate(64px,670px) scaleX(0)}to{transform:translate(64px,670px) scaleX(1)}}
.pfTime{animation:pfTime ${seconds}s linear infinite}
}</style>`
}
