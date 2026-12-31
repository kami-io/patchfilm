import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { examples } from '../app/examples.mjs'
import { compose } from '../skills/patchfilm/scripts/render.mjs'

const cli = fileURLToPath(new URL('../skills/patchfilm/scripts/patchfilm.mjs', import.meta.url))
const patch = '@@ -4 +5 @@\n-orange\n+blue\n'

function run(args, input = '') {
  const result = spawnSync(process.execPath, [cli, ...args], { input, encoding: 'utf8', timeout: 10000 })
  assert.ifError(result.error)
  return result
}

function scratch(t) {
  const path = mkdtempSync(join(tmpdir(), 'patchfilm-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}

test('piped diff emits an SVG and accepts negative labels', () => {
  const r = run(['--before=-1', '--after=0', '--frame', 'patch'], patch)
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, compose({ patch, before: '-1', after: '0' }).svg('patch'))
  assert.match(r.stdout, /-1 → 0/)
  assert.equal(r.stderr, '')
})

test('list uses one physical TSV line per hunk and prints no image', () => {
  const raw = '--- "a/a\\nb"\n+++ "b/a\\nb"\n@@ -1 +1 @@\n same\n' + patch
  const r = run(['--list', '-'], raw)
  assert.equal(r.status, 0, r.stderr)
  const rows = r.stdout.trimEnd().split('\n')
  assert.equal(rows.length, 2)
  assert.equal(rows[1].split('\t').length, 3)
  assert.match(rows[1], /\t-4 \+5$/)
  assert.equal(r.stderr, '')
})

const jsonListPatch = [
  '--- a/src/counter.js',
  '+++ b/src/counter.js',
  '@@ -12 +13 @@',
  '-return count || 0;',
  '+return count ?? 0;',
  '--- a/src/café.js',
  '+++ b/src/café.js',
  '@@ -25 +26 @@',
  '-let total = 1;',
  '+let total = 2;',
  '',
].join('\n')

const expectedJsonHunks = [
  {
    hunk: 1,
    file: 'src/counter.js',
    old: 12,
    new: 13,
  },
  {
    hunk: 2,
    file: 'src/café.js',
    old: 25,
    new: 26,
  },
]

test('list JSON preserves hunk order and non-ASCII paths for all input sources', t => {
  const dir = scratch(t)
  const diff = join(dir, 'change.diff')
  const story = join(dir, 'project.json')

  writeFileSync(diff, jsonListPatch)
  writeFileSync(story, JSON.stringify({
    version: 1,
    patch: jsonListPatch,
    before: 'old result',
    after: 'new result',
  }))

  const results = [
    run([diff, '--list', '--json']),
    run(['--list', '--json'], jsonListPatch),
    run(['--list', '--json', '-'], jsonListPatch),
    run(['--story', story, '--list', '--json']),
  ]

  for (const r of results) {
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stderr, '')
    assert.deepEqual(
      JSON.parse(r.stdout),
      expectedJsonHunks
    )
  }
})

test('list without JSON preserves the existing TSV output', () => {
  const r = run(['--list'], jsonListPatch)

  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stderr, '')
  assert.equal(
    r.stdout,
    '1\tsrc/counter.js\t-12 +13\n' +
    '2\tsrc/café.js\t-25 +26\n'
  )
})

test('JSON without list fails without writing to stdout', () => {
  for (const args of [
    ['--json'],
    ['--demo', '--json'],
    ['--json', '--help'],
  ]) {
    const r = run(args, jsonListPatch)

    assert.equal(r.status, 1)
    assert.match(r.stderr, /--json requires --list/)
    assert.equal(r.stdout, '')
  }
})

test('list JSON rejects invalid diff input without writing to stdout', () => {
  const r = run(
    ['--list', '--json'],
    'This is not a unified diff.\n'
  )

  assert.equal(r.status, 1)
  assert.match(r.stderr, /^PatchFilm:/)
  assert.equal(r.stdout, '')
})

test('a project file round-trips and command-line options override saved choices', t => {
  const file = join(scratch(t), 'my film.json')
  writeFileSync(file, JSON.stringify(examples.lit))
  const r = run(['--story', file, '--theme', 'paper', '--duration', '4'])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, compose({ ...examples.lit, theme: 'paper', duration: 4 }).svg())
})

test('output files are created once and existing work is preserved', t => {
  const dir = scratch(t)
  const out = join(dir, 'fix.svg')
  const example = join(dir, 'check.js')
  const diff = join(dir, 'change.diff')
  writeFileSync(diff, patch)
  writeFileSync(example, 'return value\n')
  const r = run([diff, '--repro', example, '-o', out])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, '')
  const source = readFileSync(out, 'utf8')
  assert.match(source, /check\.js/)
  assert.doesNotMatch(source, /patchfilm-[A-Za-z0-9]{6}/)
  const retry = run(['--demo', '-o', out])
  assert.equal(retry.status, 1)
  assert.match(retry.stderr, /exists/)
  assert.equal(readFileSync(out, 'utf8'), source)
})

test('empty paths never consume stdin or emit images by accident', () => {
  for (const args of [[''], ['--repro', ''], ['--story', ''], ['-o', ''], ['--out= ']]) {
    const r = run(args, patch)
    assert.equal(r.status, 1)
    assert.match(r.stderr, /non-empty file path/)
    assert.equal(r.stdout, '')
  }
})

test('errors and usage are separate from output, with nonzero status on invalid input', () => {
  for (const args of [['--list', '-o', '-'], ['--demo', 'another.diff'], ['--start', '1.2'],
    ['--hunk', '2'], ['--duration', '99'], ['--frame', 'poster'], ['--typo']]) {
    const r = run(args, patch)
    assert.equal(r.status, 1)
    assert.match(r.stderr, /^PatchFilm:/)
    assert.equal(r.stdout, '')
  }
  assert.equal(run([], Buffer.from([0xff])).status, 1)
  assert.match(run(['--help']).stdout, /--hunk/)
})
