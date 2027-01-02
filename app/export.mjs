import { createGif } from './gif.mjs'
import { icon } from './icons.mjs'
import { focusDocument } from '../skills/patchfilm/scripts/story.mjs'

const fileTypes = [
  ['svg', 'Animated SVG', 'Sharp at any size. Ideal for a GitHub README.', 'film'],
  ['gif', 'Animated GIF', '800 × 450 pixels for chats and issue trackers.', 'gallery'],
  ['png', 'Current frame', 'A still at the playhead, 1280 × 720 pixels.', 'picture'],
  ['md', 'Markdown transcript', 'The visible diff and results, ready to paste into a PR.', 'text'],
  ['json', 'Editable project', 'Includes the entire input diff and all fields.', 'file'],
]

function save(data, name) {
  const link = document.createElement('a')
  link.download = name
  link.href = URL.createObjectURL(data)
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}

async function draw(ctx, film, position) {
  const image = new Image()
  const blob = new Blob([film.svg(position)], { type: 'image/svg+xml;charset=utf-8' })
  const src = URL.createObjectURL(blob)
  try {
    image.src = src
    await image.decode()
    ctx.drawImage(image, 0, 0, ctx.canvas.width, ctx.canvas.height)
  } finally {
    URL.revokeObjectURL(src)
  }
}

async function raster(film, asGif, at, onProgress, signal) {
  const canvas = document.createElement('canvas')
  canvas.width = asGif ? 800 : 1280
  canvas.height = asGif ? 450 : 720
  const { width, height } = canvas
  const ctx = canvas.getContext('2d', { willReadFrequently: asGif, alpha: false })
  if (!ctx) throw new Error('Canvas unavailable. Choose the SVG export instead.')
  if (!asGif) {
    await draw(ctx, film, at)
    return new Promise((resolve, reject) => canvas.toBlob(blob =>
      blob ? resolve(blob) : reject(new Error('PNG export is unavailable.'))))
  }
  const encoder = createGif(width, height)
  const frames = Math.min(120, film.document.duration * 10)
  const delay = 1000 * film.document.duration / frames
  for (let i = 0; i < frames; i++) {
    signal.throwIfAborted()
    await draw(ctx, film, i / frames)
    encoder.addFrame(ctx.getImageData(0, 0, width, height).data, delay)
    onProgress((i + 1) / frames)
    if (i % 3 === 0) await new Promise(resolve => setTimeout(resolve, 0))
  }
  return new Blob([encoder.finish()], { type: 'image/gif' })
}

// Leave marks attached to their letters (e.g. the vowel in कि).
// A partial grapheme at the filename limit could change the word.
export function exportBasename(title) {
  const clean = title.normalize('NFKC').toLowerCase().normalize('NFC')
    .replace(/\p{Default_Ignorable_Code_Point}/gu, ' ')
  const words = clean.match(/[\p{Letter}\p{Number}][\p{Letter}\p{Number}\p{Mn}\p{Mc}]*/gu)
  const name = words?.join('-') || 'patchfilm'
  const limit = 54
  if (name.length <= limit) return name
  const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(name)
  return name.slice(0, graphemes.containing(limit).index).replace(/-$/, '') || 'patchfilm'
}

export function exportPanel({ film, position, dialog, panel, notify, saved }) {
  const basename = exportBasename(film.displayTitle)
  let focused = null
  let focusedUnavailable = false
  try {
    const candidate = focusDocument(film.document)
    if (candidate.trimmed) focused = candidate.document
  } catch {
    focusedUnavailable = true
  }
  const choices = focused
    ? [...fileTypes, ['focused-json', 'Selected hunk project', 'Keeps this file path, full hunk (including offscreen lines) and all evidence. Full project stays unsaved.', 'diff']]
    : fileTypes
  const instructions = document.createElement('p')
  instructions.textContent = 'Check for private paths, tokens and personal data before sharing.'
  panel.append(instructions)
  if (focusedUnavailable) {
    const note = document.createElement('p')
    note.textContent = 'Selected hunk project is unavailable because the single-hunk diff exceeds the 1 MiB limit. Editable project includes the entire input diff and all fields.'
    panel.append(note)
  }
  for (const [type, name, description, glyph] of choices) {
    const ext = type === 'focused-json' ? 'json' : type
    const button = document.createElement('button')
    button.className = 'choice'
    button.innerHTML = `${icon(glyph)}<span>${name}<small>${description}</small></span><strong>.${ext}</strong>`
    button.onclick = async () => {
      const file = type === 'focused-json'
        ? `${basename}-hunk${film.choices.length > 1 ? `-${film.document.hunk}` : ''}.json`
        : `${basename}.${type}`
      if (type === 'json' || type === 'focused-json' || type === 'svg' || type === 'md') {
        const payload = type === 'focused-json' ? focused : film.document
        const blob = type === 'svg'
          ? new Blob([film.svg()], { type: 'image/svg+xml;charset=utf-8' })
          : type === 'md'
            ? new Blob([film.markdown()], { type: 'text/markdown;charset=utf-8' })
            : new Blob([JSON.stringify(payload, null, 2) + '\n'], { type: 'application/json' })
        save(blob, file)
        if (type === 'json') saved()
        dialog.close()
        notify(`Exported ${file}`)
        return
      }
      const ctrl = new AbortController()
      const progress = document.createElement('progress')
      progress.value = 0
      progress.setAttribute('aria-label', 'Export progress')
      const status = document.createElement('p')
      status.textContent = `Rendering ${name} on this device…`
      const cancel = document.createElement('button')
      cancel.className = 'plain'
      cancel.textContent = 'Cancel'
      const abort = () => ctrl.abort()
      cancel.onclick = () => { abort(); dialog.close() }
      dialog.addEventListener('close', abort, { once: true })
      panel.replaceChildren(status, progress, cancel)
      cancel.focus()
      try {
        const result = await raster(film, type === 'gif', position, n => { progress.value = n }, ctrl.signal)
        if (ctrl.signal.aborted || !dialog.open) return
        save(result, file)
        dialog.close()
        notify(`Exported ${file}`)
      } catch {
        if (ctrl.signal.aborted) return
        status.textContent = 'This browser could not render the image. Try the SVG export.'
        progress.remove()
        cancel.textContent = 'Close'
      } finally {
        dialog.removeEventListener('close', abort)
      }
    }
    panel.insertBefore(button, instructions)
  }

  const copyMarkdown = document.createElement('button')
  copyMarkdown.type = 'button'
  copyMarkdown.className = 'choice'
  copyMarkdown.innerHTML = `${icon('copy')}<span>Copy Markdown transcript<small>Copy the same transcript as the Markdown download.</small></span>`
  copyMarkdown.onclick = async () => {
    copyMarkdown.disabled = true
    try {
      await navigator.clipboard.writeText(film.markdown())
      notify('Markdown transcript copied')
    } catch {
      notify('Clipboard unavailable. Use Download Markdown instead.')
    } finally {
      copyMarkdown.disabled = false
    }
  }
  panel.append(copyMarkdown)
}
