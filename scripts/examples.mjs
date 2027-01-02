// Regenerate the examples embedded in the project README and KAMI profile.
import { readFile, writeFile } from 'node:fs/promises'
import { examples } from '../app/examples.mjs'
import { compose } from '../skills/patchfilm/scripts/render.mjs'

const root = new URL('../', import.meta.url)
const check = process.argv.includes('--check')
for (const [name, story] of Object.entries(examples)) {
  const film = compose(story)
  const files = [[`examples/${name}.json`, JSON.stringify(film.document, null, 2) + '\n']]
  if (name === 'lit' || name === 'budoux') files.push([`examples/${name}.md`, film.markdown()])
  if (name !== 'dates') {
    files.push([`media/${name}.svg`, film.svg()])
    files.push([`media/${name}-still.svg`, film.svg('patch')])
  }
  for (const [path, body] of files) {
    const url = new URL(path, root)
    if (check) {
      if (await readFile(url, 'utf8') !== body) throw new Error(`Stale example in ${path}. Run npm run examples.`)
    } else await writeFile(url, body)
  }
}
