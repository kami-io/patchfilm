import test from 'node:test'
import assert from 'node:assert/strict'
import { exportBasename } from '../app/export.mjs'

test('download names preserve combining marks across scripts', () => {
  for (const [title, name] of [
    ['हिन्दी सुधार', 'हिन्दी-सुधार'],
    ['বাংলা ভাষা', 'বাংলা-ভাষা'],
    ['كِتَاب جَدِيد', 'كِتَاب-جَدِيد'],
    ['İstanbul', 'i\u0307stanbul'],
    ['Cafe\u0301,  ＫＡＭＩ', 'café-kami'],
    ['\u0301Hello / \u0301world?', 'hello-world'],
    ['\u3164\u0301🐉', 'patchfilm'],
    ['foo_bar.baz/main.js', 'foo-bar-baz-main-js'],
  ]) assert.equal(exportBasename(title), name, title)
})

test('the 54-unit limit never splits a grapheme or leaves a trailing separator', () => {
  for (const end of ['𠀀', 'कि']) {
    assert.equal(exportBasename('a'.repeat(52) + end + 'b'), 'a'.repeat(52) + end)
    assert.equal(exportBasename('a'.repeat(53) + end), 'a'.repeat(53))
    assert.equal(exportBasename('a'.repeat(52) + ' ' + end), 'a'.repeat(52))
  }
  assert.equal(exportBasename('b' + '\u0301'.repeat(55)), 'patchfilm')
})
