import { compose } from '../skills/patchfilm/scripts/render.mjs'
import { exampleInfo, examples } from './examples.mjs?v=1.6.0'
import { icon } from './icons.mjs'
import { player } from './player.mjs'
import { exportPanel } from './export.mjs'
import { planRawDiffImport } from './import.mjs?v=1.6.0'

const $ = id => document.getElementById(id)
const all = selector => [...document.querySelectorAll(selector)]
for (const item of all('[data-icon]')) item.outerHTML = icon(item.dataset.icon)

// An absolute URL also keeps a local file on its original drive and path.
const pageUrl = location.href.split('#')[0]

function showExampleUrl(name) {
  const hash = name ? '#' + name : ''
  if (location.hash === hash) return
  try {
    history.replaceState(null, '', pageUrl + hash)
  } catch (error) {
    // Some local viewers disallow URL changes. Editing still works there.
    if (error.name !== 'SecurityError') throw error
  }
}

const preview = player()
const dialog = $('modal')
const panel = $('dialogBody')
const fields = ['title', 'patch', 'command', 'before', 'after', 'repro', 'reproFile']
const textFields = fields.filter(key => key !== 'patch')
let theme, hunk, start, film, example
let dirty = false
let updateTimer, toastTimer

function notify(message) {
  clearTimeout(toastTimer)
  $('toast').textContent = message
  $('toast').hidden = false
  toastTimer = setTimeout(() => { $('toast').hidden = true }, 3400)
}

function mode(evidence) {
  const active = document.activeElement
  const leaving = $(evidence ? 'patchForm' : 'evidenceForm').contains(active) && active.matches(':focus-visible')
  $('tabPatch').setAttribute('aria-pressed', String(!evidence))
  $('tabEvidence').setAttribute('aria-pressed', String(evidence))
  $('evidenceForm').hidden = !evidence
  $('patchForm').hidden = evidence
  if (leaving) $(evidence ? 'command' : 'patch').focus()
}
$('tabPatch').onclick = () => mode(false)
$('tabEvidence').onclick = $('addEvidence').onclick = () => mode(true)

function openDialog(title) {
  preview.pause()
  $('modalTitle').textContent = title
  panel.replaceChildren()
  if (!dialog.open) dialog.showModal()
  $('close').focus()
}
$('close').onclick = () => dialog.close()
dialog.addEventListener('click', event => {
  if (event.target !== dialog) return
  const rect = dialog.getBoundingClientRect()
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) {
    dialog.close()
  }
})

function confirmReplace(action) {
  if (!dirty) return action()
  openDialog('Replace this film?')
  panel.innerHTML = '<p>Unsaved edits will be lost. To keep them, export your editable project first.</p>' +
    '<div class="actions"><button class="plain">Cancel</button><button class="accent">Replace</button></div>'
  panel.querySelector('.plain').onclick = () => dialog.close()
  panel.querySelector('.accent').onclick = () => { dialog.close(); action() }
}

function syncScroll() {
  $('mirror').scrollTop = $('patch').scrollTop
  $('mirror').scrollLeft = $('patch').scrollLeft
}
$('patch').onscroll = syncScroll

function paintSource() {
  const value = $('patch').value
  $('source').classList.toggle('empty', !value)
  $('mirror').replaceChildren()
  const plain = value.length > 50000 || value.split('\n', 601).length > 600
  $('source').classList.toggle('plainSource', plain)
  if (plain || !value) return
  const fragment = document.createDocumentFragment()
  for (const line of value.split('\n')) {
    const row = document.createElement('span')
    row.textContent = line || ' '
    row.className = /^(\+\+\+ |--- |diff --git|index )/.test(line) ? 'path'
      : line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : line.startsWith('@@') ? 'chunk' : ''
    fragment.append(row, '\n')
  }
  $('mirror').append(fragment)
  syncScroll()
}

function readFields() {
  return Object.fromEntries(fields.map(key => [key, $(key).value]))
}

function syncDurationButtons() {
  const seconds = Math.round(Number($('duration').value))
  for (const [id, disabled] of [['minus', seconds <= 3], ['plus', seconds >= 30]]) {
    const button = $(id)
    if (disabled && button.matches(':focus-visible')) $('duration').focus()
    button.disabled = disabled
  }
}

function update(options = {}) {
  clearTimeout(updateTimer)
  const data = readFields()
  const duration = Number($('duration').value)
  syncDurationButtons()
  $('fileLabel').hidden = !data.repro.trim()
  $('error').hidden = $('notice').hidden = true
  $('title').placeholder = 'What changed?'
  $('hunkBox').hidden = $('startBox').hidden = true
  const source = exampleInfo[example]
  const origin = $('origin')
  origin.hidden = !source?.url || fields.some(key => data[key] !== (examples[example][key] || ''))
  if (!origin.hidden) {
    origin.href = source.url
    origin.firstChild.textContent = source.label + ' '
  }
  all('[data-theme]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.theme === theme)))
  try {
    film = compose({ ...data, theme, duration, hunk, start })
    const { choices, maxStart, warnings } = film
    hunk = film.document.hunk
    if (!data.title) $('title').placeholder = film.displayTitle
    if (choices.length > 1) {
      $('hunk').replaceChildren(...choices.map((item, i) => {
        const label = `${i + 1}. ${item.file} +${item.new}`
        const option = new Option(item.selectable ? label : label + ' (context only)', String(i + 1), false, i + 1 === hunk)
        option.disabled = !item.selectable
        return option
      }))
      $('hunkBox').hidden = false
    }
    if (maxStart > 1) {
      $('start').max = maxStart
      $('start').value = film.start
      $('startBox').hidden = false
    }
    $('notice').textContent = warnings.join(' ')
    $('notice').hidden = !warnings.length
    preview.show(film, options)
    $('export').disabled = false
  } catch (error) {
    film = null
    preview.show(null)
    $('export').disabled = true
    $('empty').textContent = data.patch ? 'Check the input to preview this film.' : 'Add a diff to preview your film.'
    $('error').textContent = error.message
    $('error').hidden = !data.patch
  }
}

function load(data, name = '') {
  dirty = false
  example = name
  theme = data.theme || 'ember'
  hunk = data.hunk
  start = data.start
  $('duration').value = data.duration ?? 9
  showExampleUrl(name)
  for (const key of fields) $(key).value = data[key] ?? ''
  $('patch').scrollTop = $('patch').scrollLeft = 0
  mode(false)
  paintSource()
  update({ at: 0.41, autoplay: Boolean(name) })
}

function edit() {
  dirty = true
  example = ''
  update({ at: 0.5 })
}

function patchChanged() {
  if (example) {
    // A replacement diff must not inherit a sample's observed results.
    for (const key of textFields) {
      if ($(key).value === (examples[example][key] || '')) $(key).value = ''
    }
  }
  if (example) showExampleUrl('')
  example = ''
  dirty = true
  hunk = undefined
  start = undefined
  preview.pause()
  $('export').disabled = true
  paintSource()
  clearTimeout(updateTimer)
  updateTimer = setTimeout(() => update({ at: 0.5 }), 100)
}
$('patch').oninput = patchChanged
for (const key of textFields) {
  $(key).oninput = () => {
    dirty = true
    if (key === 'repro' && !$(key).value.trim()) $('reproFile').value = ''
    update({ at: key === 'before' || key === 'repro' ? 0.14 : key === 'after' ? 0.84 : 0.5 })
  }
}
$('hunk').onchange = () => { hunk = Number($('hunk').value); start = undefined; edit() }
$('start').onchange = () => {
  start = Math.max(1, Math.min(Number($('start').max), Math.round(Number($('start').value))))
  edit()
}
for (const button of all('[data-theme]')) {
  button.onclick = () => { theme = button.dataset.theme; dirty = true; update({ at: 0.5 }) }
}
function durationChange(delta) {
  $('duration').value = Math.max(3, Math.min(30, Math.round(Number($('duration').value)) + delta))
  dirty = true
  update()
}
$('minus').onclick = () => durationChange(-1)
$('plus').onclick = () => durationChange(1)
// Tab picks its destination before the change event commits the rounded value.
$('duration').oninput = syncDurationButtons
$('duration').onchange = () => durationChange(0)

$('home').onclick = event => {
  event.preventDefault()
  confirmReplace(() => load(examples.zero, 'zero'))
}
$('new').onclick = () => confirmReplace(() => {
  load({ theme })
  $('patch').focus()
})
$('open').onclick = () => $('file').click()

function currentState() {
  return {
    ...readFields(),
    theme,
    duration: $('duration').value,
    example,
    dirty,
  }
}

function importRawDiff(raw, { markDirty = false } = {}) {
  const plan = planRawDiffImport(currentState(), raw, { markDirty })
  const apply = () => {
    load(plan.document)
    dirty = plan.dirty
  }
  if (plan.confirm) confirmReplace(apply)
  else apply()
}

async function readFile(file) {
  if (!file) return
  try {
    const json = /\.json$/i.test(file.name)
    if (file.size > (json ? 8 : 1) * 1024 * 1024) throw new Error('Open a diff up to 1 MiB or a project up to 8 MiB.')
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    if (!json) return importRawDiff(raw)
    const input = JSON.parse(raw)
    if (input?.version !== 1) throw new Error('Choose a PatchFilm version 1 document.')
    const validated = compose(input)
    confirmReplace(() => load(validated.document))
  } catch (error) {
    notify(error instanceof SyntaxError ? 'The file is not valid JSON.' : error.message)
  }
}
$('file').onchange = () => { readFile($('file').files[0]); $('file').value = '' }
document.addEventListener('dragover', event => {
  if (!event.dataTransfer.types.includes('Files')) return
  event.preventDefault()
  if (!dialog.open) $('drop').hidden = false
})
document.addEventListener('dragleave', event => {
  if (!event.relatedTarget) $('drop').hidden = true
})
document.addEventListener('drop', event => {
  if (!event.dataTransfer.types.includes('Files')) return
  event.preventDefault()
  $('drop').hidden = true
  if (dialog.open) return
  if (event.dataTransfer.files.length !== 1) return notify('Drop one file at a time.')
  readFile(event.dataTransfer.files[0])
})

$('copyCmd').onclick = async () => {
  try {
    await navigator.clipboard.writeText('git diff --no-color')
    notify('Git command copied')
  } catch {
    const range = document.createRange()
    range.selectNodeContents($('hint').querySelector('code'))
    getSelection().removeAllRanges()
    getSelection().addRange(range)
    notify('Copy the selected command')
  }
}
$('paste').onclick = async () => {
  let value
  try {
    value = await navigator.clipboard.readText()
  } catch {
    $('patch').focus()
    $('patch').select()
    return notify('Paste a unified diff into the selected field.')
  }
  if (!value) return notify('Your clipboard is empty.')
  try {
    importRawDiff(value, { markDirty: true })
  } catch (error) {
    notify(error.message)
  }
}

$('examples').onclick = () => {
  openDialog('Try an example')
  for (const [name, data] of Object.entries(examples)) {
    const film = compose(data)
    const button = document.createElement('button')
    button.className = 'choice'
    const poster = new Image()
    poster.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(film.svg('patch'))
    poster.alt = ''
    poster.width = 108
    const label = document.createElement('span')
    label.textContent = data.title
    const caption = document.createElement('small')
    caption.textContent = exampleInfo[name].caption
    label.append(caption)
    button.append(poster, label)
    button.onclick = () => {
      dialog.close()
      confirmReplace(() => load(data, name))
    }
    panel.append(button)
  }
}

$('guide').onclick = () => {
  openDialog('Make a patch film')
  panel.innerHTML = `<ol>
    <li>Run <code>git diff --no-color</code>. To compare two commits, add their hashes. Use <code>--cached</code> for staged changes.</li>
    <li>Paste the result in <b>Patch</b> or drop a UTF-8 diff. Pick a hunk and up to eight lines. You can enter a title and evidence before importing your first diff.</li>
    <li>In <b>Evidence</b>, enter the output you observed before and after the edit. Add a small example to show the same input in both scenes.</li>
    <li>With focus in the player, press <kbd>1</kbd>, <kbd>2</kbd> or <kbd>3</kbd> to pause at Before, Patch or After. Export an animated SVG, GIF, PNG or a Markdown transcript for a PR description. For a README, commit the image and link it with <code>![What changed](fix.svg)</code>.</li>
  </ol>
  <p>Commands are labels. PatchFilm never runs them. Editing happens in memory. Export a project to resume later.</p>
  <p><a href="https://github.com/kami-io/patchfilm#cli" rel="noopener" target="_blank">CLI &amp; agent skill ↗</a></p>
  <p><a href="https://kami-io.github.io/patchfilm/examples/budoux/" rel="noopener" target="_blank">See where Japanese text wraps ↗</a> in two versions of Google BudouX.</p>`
}

$('export').onclick = () => {
  if (!film) return
  openDialog('Export film')
  exportPanel({ film, position: preview.position, dialog, panel, notify, saved: () => { dirty = false } })
}

window.addEventListener('hashchange', () => {
  const name = location.hash.slice(1)
  if (Object.hasOwn(examples, name)) {
    showExampleUrl(example)
    confirmReplace(() => load(examples[name], name))
  }
})

const initial = location.hash.slice(1)
const key = Object.hasOwn(examples, initial) ? initial : 'zero'
load(examples[key], key)
