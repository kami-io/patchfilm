#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { basename } from 'node:path'
import { createReadStream } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { compose } from './render.mjs'
import { buildMarkdown } from './markdown.mjs'
import { demo, stages, themes, listHunks, focusDocument, prepare } from './story.mjs'

const help = `PatchFilm · Turn a unified diff into an animated SVG

  git diff --no-color | patchfilm --title "Keep zero" -o change.svg
  patchfilm change.diff --list
  patchfilm change.diff --list --json
  patchfilm change.diff --hunk 2 --export-hunk -o hunk.json
  patchfilm change.diff --hunk 2 --markdown -o transcript.md
  patchfilm change.diff --hunk 2 --repro example.js --before '"—"' --after '"0"'
  patchfilm --demo -o example.svg
  patchfilm --story edit.json --frame patch -o poster.svg

Supply one diff file, stdin, --story FILE, or --demo.
  -o, --out FILE       Create a new SVG, Markdown or JSON file. Default is stdout.
  --list               List the available hunks without rendering an image.
  --json               Output the hunk list as JSON. Requires --list.
  --export-hunk        Output a version 1 JSON containing only the selected hunk.
  --markdown           Output an accessible Markdown transcript of the visible film.
  --hunk N             Choose a hunk, numbered from 1.
  --start N            Start at this row of the hunk (max 8 visible rows).
  --title TEXT         Short headline.
  --repro FILE         Display the same example on both sides (up to 8 lines).
  --command TEXT       A label for the check. Never executed.
  --before TEXT        Observed output before the edit.
  --after TEXT         Observed output after the edit.
  --theme NAME         ${themes.join(', ')}.
  --duration SECONDS   Whole seconds from 3 to 30. Default 9.
  --frame STAGE        Still image: ${stages.join(', ')}.
  -h, --help           Show this help.

Use --before=-1 or --after=-1 for labels starting with a dash.
No code runs from your input. Inspect the selected excerpt before sharing.
`

async function read(path, limit) {
  const stream = !path || path === '-' ? process.stdin : createReadStream(path)
  const chunks = []
  let length = 0
  for await (const chunk of stream) {
    length += chunk.length
    if (length > limit) throw new Error(`Input exceeds ${limit} bytes.`)
    chunks.push(chunk)
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
}

async function main() {
  const { values: flags, positionals } = parseArgs({
    options: {
      help: { type: 'boolean', short: 'h' },
      out: { type: 'string', short: 'o' },
      demo: { type: 'boolean' },
      list: { type: 'boolean' },
      json: { type: 'boolean' },
      'export-hunk': { type: 'boolean' },
      markdown: { type: 'boolean' },
      ...Object.fromEntries(['title', 'before', 'after', 'command', 'theme', 'hunk',
        'start', 'duration', 'story', 'frame', 'repro'].map(key => [key, { type: 'string' }])),
    },
    allowPositionals: true,
  })
  if (flags.json && !flags.list) {
    throw new Error('--json requires --list.')
  }
  if (flags.help) return process.stdout.write(help)
  if (positionals.length + Number(!!flags.demo) + Number(flags.story !== undefined) > 1) {
    throw new Error('Provide exactly one diff, --story file, or --demo.')
  }
  for (const path of [flags.story, flags.out, flags.repro, ...positionals]) {
    if (path !== undefined && !path.trim()) throw new Error('Provide a non-empty file path.')
  }
  const exportHunk = Boolean(flags['export-hunk'])
  const markdown = Boolean(flags.markdown)
  if (flags.list && exportHunk) throw new Error('--export-hunk cannot be combined with --list.')
  if (flags.list && markdown) throw new Error('--markdown cannot be combined with --list.')
  if (exportHunk && markdown) throw new Error('--markdown cannot be combined with --export-hunk.')
  if (flags.list && (flags.out !== undefined || flags.frame !== undefined)) throw new Error('--list only writes a hunk list to stdout.')
  if (exportHunk && flags.frame !== undefined) throw new Error('--export-hunk cannot be combined with --frame.')
  if (markdown && flags.frame !== undefined) throw new Error('--markdown cannot be combined with --frame.')
  if (flags.frame !== undefined && !stages.includes(flags.frame)) {
    throw new Error(`Choose a still frame: ${stages.join(', ')}.`)
  }
  if (flags.repro === '-') throw new Error('--repro needs a file path.')
  const source = flags.story ?? positionals[0]
  if (!flags.demo && (!source || source === '-') && process.stdin.isTTY) {
    throw new Error('Pipe a diff, pass a file or try --demo. See --help for examples.')
  }

  let input
  if (flags.demo) input = { ...demo }
  else if (flags.story !== undefined) {
    input = JSON.parse(await read(flags.story, 8 * 1024 * 1024))
    if (input?.version !== 1) throw new Error('Expected a PatchFilm version 1 document.')
  } else input = { patch: await read(source, 1024 * 1024) }

  if (flags.list) {
    const choices = listHunks(input.patch)
    if (flags.json) {
      const hunks = choices.map((h, i) => ({
        hunk: i + 1,
        file: h.file,
        old: h.old,
        new: h.new,
      }))
      return process.stdout.write(
        JSON.stringify(hunks, null, 2) + '\n'
      )
    }
    for (const [i, h] of choices.entries()) {
      console.log(`${i + 1}\t${h.file}\t-${h.old} +${h.new}`)
    }
    return
  }
  if (flags.hunk !== undefined) delete input.start
  for (const key of ['title', 'before', 'after', 'command', 'theme']) {
    if (flags[key] !== undefined) input[key] = flags[key]
  }
  for (const key of ['duration', 'hunk', 'start']) {
    if (flags[key] === undefined) continue
    if (!/^\d+$/.test(flags[key])) throw new Error(`--${key} needs a positive integer.`)
    input[key] = Number(flags[key])
  }
  if (flags.repro !== undefined) {
    input.repro = await read(flags.repro, 16 * 1024)
    input.reproFile = basename(flags.repro)
  }
  if (exportHunk) {
    const { document } = focusDocument(input)
    const body = JSON.stringify(document, null, 2) + '\n'
    if (!flags.out || flags.out === '-') return process.stdout.write(body)
    await writeFile(flags.out, body, { flag: 'wx' })
    console.error(`Created ${flags.out} (${Buffer.byteLength(body)} bytes).`)
    return
  }
  const film = markdown ? prepare(input) : compose(input)
  const { body, warnings } = markdown
    ? buildMarkdown(film)
    : { body: film.svg(flags.frame), warnings: film.warnings }
  if (film.choices.length > 1) {
    console.error(`Showing hunk ${film.document.hunk} of ${film.choices.length}. Use --list to see all hunks.`)
  }
  for (const note of warnings) console.error(note)
  if (!flags.out || flags.out === '-') return process.stdout.write(body)
  await writeFile(flags.out, body, { flag: 'wx' })
  console.error(`Created ${flags.out} (${Buffer.byteLength(body)} bytes).`)
}

main().catch(error => {
  const message = error.code === 'EEXIST' ? 'The output file exists. Choose a new name.' : error.message
  console.error(`PatchFilm: ${message.replace(/[\x00-\x1f\x7f]/g, ' ')}`)
  process.exitCode = 1
})
