import { paintAt, stops } from '../skills/patchfilm/scripts/motion.mjs'
import { icon } from './icons.mjs'

const $ = id => document.getElementById(id)
const motion = matchMedia('(prefers-reduced-motion: reduce)')

export function parseArt(film, frame) {
  // The only markup accepted here comes from the same pure SVG renderer as the CLI.
  const xml = new DOMParser().parseFromString(film.svg(frame), 'image/svg+xml')
  if (xml.documentElement.localName !== 'svg') throw new Error('The preview could not be drawn.')
  return document.importNode(xml.documentElement, true)
}

export function player() {
  const segments = Array.from(document.querySelectorAll('.scenes button'))
  const buttons = [$('play'), $('toggleScreen'), $('seek'), $('expand'), ...segments]
  let svg, duration, request
  let t = 0.45
  let loop = true
  let playing = false
  let previous = -1
  let lastTime = 0

  function seek(value) {
    t = Math.max(0, Math.min(1, value))
    if (!svg) return
    paintAt(svg, t)
    $('clock').textContent = (duration * t).toFixed(1)
    $('seek').value = Math.round(t * 1000)
    $('seek').style.setProperty('--t', `${100 * t}%`)
    const scene = t < stops[1] ? 0 : t < stops[2] ? 1 : 2
    if (previous !== scene) {
      segments.forEach((s, i) => s.setAttribute('aria-current', i === scene ? 'step' : 'false'))
      previous = scene
    }
    $('seek').setAttribute('aria-valuetext', `${segments[scene].textContent}, ${(duration * t).toFixed(1)} seconds`)
  }

  function tick(now) {
    const next = t + Math.max(0, now - lastTime) / (duration * 1000)
    lastTime = now
    if (next >= 1 && !loop) {
      pause()
      seek(1)
      return
    }
    seek(next % 1)
    request = requestAnimationFrame(tick)
  }

  function setPlay(state) {
    cancelAnimationFrame(request)
    playing = state && Boolean(svg)
    const label = playing ? 'Pause preview' : 'Play preview'
    $('play').setAttribute('aria-label', label)
    $('play').innerHTML = icon(playing ? 'pause' : 'play')
    $('toggleScreen').setAttribute('aria-label', label)
    if (playing) {
      if (t >= 1) seek(0)
      lastTime = performance.now()
      request = requestAnimationFrame(tick)
    }
  }

  const pause = () => setPlay(false)
  const toggle = () => setPlay(!playing)
  $('play').onclick = $('toggleScreen').onclick = toggle
  $('loop').onclick = () => {
    loop = !loop
    $('loop').setAttribute('aria-pressed', String(loop))
  }
  $('seek').oninput = () => { pause(); seek(Number($('seek').value) / 1000) }
  segments.forEach((button, i) => {
    button.setAttribute('aria-keyshortcuts', String(i + 1))
    button.onclick = () => { pause(); seek((stops[i] + stops[i + 1]) / 2) }
  })

  $('player').addEventListener('keydown', event => {
    if (!svg || $('modal').open || event.defaultPrevented || event.isComposing) return
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    if (event.target.isContentEditable || event.target.closest('input:not([type=range]), textarea, select')) return
    if (event.target === $('seek') && event.code === 'Space') {
      event.preventDefault()
      if (!event.repeat) toggle()
      return
    }
    if (event.repeat || !/^[123]$/.test(event.key)) return
    event.preventDefault()
    segments[Number(event.key) - 1].click()
  })

  function wide(value) {
    document.body.classList.toggle('wide', value)
    $('collapse').hidden = !value
    for (const selector of ['header', '.sidebar', '.options', '.mainstage .heading', 'footer']) {
      document.querySelector(selector).inert = value
    }
    if (value) $('collapse').focus()
    else $('expand').focus()
  }

  $('expand').onclick = () => wide(true)
  $('collapse').onclick = () => wide(false)
  document.addEventListener('keydown', event => {
    if ($('modal').open || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return
    if (event.key === 'Escape' && document.body.classList.contains('wide')) wide(false)
    if (event.code === 'Space' && !event.target.closest('input,textarea,select,button,a')) {
      event.preventDefault()
      toggle()
    }
  })
  motion.addEventListener('change', () => { if (motion.matches) pause() })
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause() })

  return {
    pause,
    get position() { return t },
    show(film, { autoplay = false, at = t } = {}) {
      pause()
      svg = film ? parseArt(film, 'editor') : null
      $('art').replaceChildren(...(svg ? [svg] : []))
      $('empty').hidden = Boolean(svg)
      buttons.forEach(button => { button.disabled = !svg })
      if (!svg) return
      duration = film.document.duration
      $('total').textContent = duration + 's'
      seek(at)
      if (autoplay && !motion.matches) setPlay(true)
    },
  }
}
