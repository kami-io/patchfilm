# Contributing to PatchFilm

Start with a code change you have had trouble explaining. A small public example that shows the problem is useful on its own.

[Good first issues](https://github.com/kami-io/patchfilm/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22) · [Open work](https://github.com/kami-io/patchfilm/issues) · [Examples](examples/README.md)

## Run locally

Use Node.js 20 or newer. The CLI, web app and tests run straight from the checkout.

```sh
git clone https://github.com/kami-io/patchfilm.git
cd patchfilm
npm test
node skills/patchfilm/scripts/patchfilm.mjs --demo -o film.svg
```

To work on the editor, serve this directory as static files on your own machine. One option with Python 3 is `python -m http.server 8000 --bind 127.0.0.1`. Open [the local editor](http://127.0.0.1:8000/). Opening `index.html` directly can block ES module loading.

## Check keyboard and touch controls

Run the optional browser checks with Node.js, Playwright and Chromium. From a clean checkout, run these commands once to install the test tools.

```sh
npm install --no-save --package-lock=false playwright-core
npx playwright-core install chromium
```

Run `node --test scripts/check-editor.mjs` after changing the editor. It loads the source files in an offline browser context. To use an existing Chromium installation, skip the browser download and set `CHROMIUM_PATH` to its executable. The regular `npm test` suite still runs without these tools.

## Build the standalone editor

Run `npm run portable` to produce `dist/patchfilm.html` and `dist/SHA256SUMS`. This optional release step uses `npm exec` to download the pinned version of esbuild on first use. All runtime assets, examples and license notices are embedded in the HTML.

To check a build, disconnect from the network and open the HTML file from a different directory. Try the Lit example, export all five formats and reopen the saved JSON. Compare the animated SVG with [the reference film](media/lit.svg) and the transcript with [the Markdown example](examples/lit.md).

Then open a diff with two files and select the second file. Export **Selected hunk project**. Reopen it and check that the first file is absent and the evidence still matches. Export **Editable project** from the original tab to keep both files.

To package only the skill and the CLI from a clean release commit, run `git archive --format=zip --prefix=patchfilm/ --add-file=LICENSE --output=dist/patchfilm-skill.zip HEAD:skills/patchfilm` from the project root after the portable build.

## Find the code

| Where | Responsibility |
| --- | --- |
| [patch.mjs](skills/patchfilm/scripts/patch.mjs) | Parse one unified diff and preserve old and new line numbers |
| [story.mjs](skills/patchfilm/scripts/story.mjs) | Validate a document and choose a window of rows |
| [layout.mjs](skills/patchfilm/scripts/layout.mjs) and [text.mjs](skills/patchfilm/scripts/text.mjs) | Lay out the scenes, fit and escape user text |
| [motion.mjs](skills/patchfilm/scripts/motion.mjs) and [render.mjs](skills/patchfilm/scripts/render.mjs) | Produce the timeline and SVG shared by every export |
| [patchfilm.mjs](skills/patchfilm/scripts/patchfilm.mjs) | Node CLI and file handling |
| [markdown.mjs](skills/patchfilm/scripts/markdown.mjs) | Turn the visible rows and check results into a Markdown transcript |
| [app](app/) | Editor, player, raster export and GIF encoder |
| [test](test/) | Node tests, including a separate GIF decoder |

Keep the skill folder usable by itself. Share rendering logic across the browser and CLI. Keep patch content and results as data, and keep processing local.

## Check a change

- Reproduce the problem with a short synthetic example. For a bug fix, add a focused regression test.
- Run `node --test test/story.test.mjs` for a fast rendering check. Use `npm test` for the full suite and the published examples.
- If the output changed intentionally, run `npm run examples` and inspect the resulting diff. The source documents live in [app/examples.mjs](app/examples.mjs).
- For editor changes, try a narrow viewport, keyboard navigation and reduced motion. Open a second hunk, add observed results, export and reopen the project. Compare all three scenes.
- Keep secrets, private paths and full work patches out of screenshots and issues. A project JSON file can include more than the displayed image.

## Open a pull request

Check for overlapping work first. For a large change, discuss the intended behavior in an issue before implementing it. A small fix can go straight to a pull request.

Describe the behavior before and after the change, how you tested it and what remains uncertain. Mention AI assistance if it materially shaped the patch. Review the submitted code yourself and be ready to explain it. Contributions use the [MIT license](LICENSE).
