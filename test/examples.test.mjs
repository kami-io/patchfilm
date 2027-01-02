import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { examples, exampleInfo } from '../app/examples.mjs'
import { compose } from '../skills/patchfilm/scripts/render.mjs'

test('each gallery entry has a caption and its source stays out of editable files', () => {
  assert.deepEqual(Object.keys(exampleInfo).sort(), Object.keys(examples).sort())
  for (const [name, story] of Object.entries(examples)) {
    const { caption, label, url } = exampleInfo[name]
    assert.ok(caption.trim())
    assert.equal(Boolean(label), Boolean(url))
    if (url) assert.match(url, /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/)
    const { document } = compose(story)
    assert.ok(!('url' in document) && !('caption' in document) && !('label' in document))
    assert.deepEqual(compose(document).document, document)
  }
})

test('the BudouX diff reconstructs the exact two strings parsed by the demo', async () => {
  const page = await readFile(new URL('../examples/budoux/index.html', import.meta.url), 'utf8')
  const { patch, before, after } = examples.budoux
  const lines = patch.split('\n').slice(3)
  assert.deepEqual(lines.filter(line => line[0] !== ' '), ['+</p>'])
  for (const [name, wordBreak] of [['before', before], ['after', after]]) {
    const html = lines.filter(line => name === 'after' || line[0] !== '+')
      .map(line => line.slice(1)).join('').replaceAll('&#8203;', '\u200b')
    assert.ok(page.includes('id="sample-' + name + '" lang="ja">' + html + '</div>'))
    assert.ok(page.includes('id="' + name + '-word-break">' + wordBreak + '</code>'))
    assert.ok(html.includes('明日は\u200b雨です。'))
  }
})
