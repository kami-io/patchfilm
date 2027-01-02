import { compose } from '../skills/patchfilm/scripts/render.mjs'
import { examples } from './examples.mjs?v=1.6.0'

const notes = ['title', 'command', 'before', 'after', 'repro', 'reproFile']

// Validate the incoming patch before asking to discard anything. Notes may
// still be incomplete, so the editor validates those when it draws the film.
export function planRawDiffImport(state, patch, { markDirty = false } = {}) {
  const { document } = compose({ patch, theme: state.theme })
  const sample = Object.hasOwn(examples, state.example) ? examples[state.example] : null
  if (state.patch.trim() && state.patch !== sample?.patch) {
    return { document, confirm: state.dirty, dirty: markDirty }
  }

  // This is the first real patch. Only keep notes the author supplied.
  for (const key of notes) {
    const value = state[key] ?? ''
    if (value !== sample?.[key]) document[key] = value
  }
  const orphanName = Boolean(document.reproFile && !document.repro.trim())
  if (orphanName) document.reproFile = ''

  const duration = state.duration === '' ? '' : Number(state.duration ?? 9)
  if (duration !== sample?.duration) document.duration = duration
  const edited = notes.some(key => document[key]) || document.duration !== 9 ||
    (sample ? document.theme !== sample.theme : state.dirty)
  return { document, confirm: orphanName && state.dirty, dirty: markDirty || edited }
}
