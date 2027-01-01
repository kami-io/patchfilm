import test from 'node:test'
import assert from 'node:assert/strict'
import { compose } from '../skills/patchfilm/scripts/render.mjs'
import { examples } from '../app/examples.mjs'
import { planRawDiffImport } from '../app/import.mjs'

const patch = '--- a/file.js\n+++ b/file.js\n@@ -1 +1 @@\n-a()\n+b()'
const blank = { patch: '', example: '', dirty: false, theme: 'mono' }
const notes = {
  title: 'Run the fallback', command: 'node demo.js', before: 'failed',
  after: 'passed', repro: 'b()', reproFile: 'demo.js',
}
const demo = { ...examples.lit, example: 'lit', dirty: true }

test('a fresh import keeps the active theme and drops all demo notes', () => {
  for (const [example, data] of Object.entries(examples)) {
    const state = { ...data, example, duration: String(data.duration), dirty: false }
    const clean = compose({ patch, theme: data.theme }).document
    assert.deepEqual(planRawDiffImport(state, patch), { document: clean, dirty: false, confirm: false })
    const pasted = planRawDiffImport(state, patch, { markDirty: true })
    assert.deepEqual(pasted, { document: clean, dirty: true, confirm: false })
  }
})

test('the first diff keeps authored notes, theme and duration in the saved project', () => {
  for (const initial of [blank, demo]) {
    const state = Object.freeze({ ...initial, ...notes, duration: '12', theme: 'mono', dirty: true })
    const plan = planRawDiffImport(state, patch)
    assert.equal(plan.confirm, false)
    assert.equal(plan.dirty, true)
    assert.deepEqual(compose(plan.document).document,
      compose({ patch, ...notes, duration: 12, theme: 'mono' }).document)
  }
})

test('editing one field cannot attach unrelated demo results or a sample filename', () => {
  const title = planRawDiffImport({ ...demo, title: notes.title }, patch)
  assert.deepEqual(title.document, compose({ patch, theme: demo.theme, title: notes.title }).document)
  const { document } = planRawDiffImport({ ...demo, repro: notes.repro }, patch)
  assert.equal(document.repro, notes.repro)
  assert.equal(document.reproFile, '')
})

test('ask before dropping a custom filename tied only to the sample input', () => {
  const plan = planRawDiffImport({ ...demo, reproFile: 'changed.js' }, patch)
  assert.equal(plan.confirm, true)
  assert.equal(plan.document.repro, '')
  assert.equal(plan.document.reproFile, '')
})

test('a second diff replaces the project and confirms unsaved edits first', () => {
  const state = { ...demo, ...notes, patch: examples.zero.patch, hunk: 3, start: 5 }
  for (const dirty of [true, false]) {
    for (const markDirty of [true, false]) {
      const plan = planRawDiffImport({ ...state, dirty }, patch, { markDirty })
      assert.deepEqual(plan, {
        document: compose({ patch, theme: state.theme }).document,
        confirm: dirty,
        dirty: markDirty,
      })
    }
  }
})

test('validate only the incoming diff while notes are incomplete', () => {
  const state = Object.freeze({ ...blank, title: 'a'.repeat(101), duration: '', dirty: true })
  assert.throws(() => planRawDiffImport(state, 'no diff'))
  const plan = planRawDiffImport(state, patch)
  assert.equal(plan.document.title, state.title)
  assert.equal(plan.document.duration, '')
  assert.equal(plan.dirty, true)
  assert.throws(() => compose(plan.document))
})

test('a deliberate theme or duration choice remains an unsaved change', () => {
  for (const state of [{ ...demo, theme: 'paper' }, { ...demo, duration: '12' }]) {
    assert.equal(planRawDiffImport(state, patch).dirty, true)
  }
})
