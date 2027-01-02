<picture>
  <source media="(prefers-reduced-motion: reduce) and (max-width: 640px)" srcset="media/hero-mobile-still.webp">
  <source media="(prefers-reduced-motion: reduce)" srcset="media/hero-still.webp">
  <source media="(max-width: 640px)" srcset="media/hero-mobile.webp">
  <img src="media/hero.webp" width="100%" alt="KAMI · A white dragon follows a red paper crane across the water">
</picture>

# PatchFilm

[![Tests](https://github.com/kami-io/patchfilm/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/kami-io/patchfilm/actions/workflows/test.yml)

**Turn a Git diff and the output you observed into a short animation for a README or pull request.**

[Open the editor](https://kami-io.github.io/patchfilm/) · [Download offline](https://github.com/kami-io/patchfilm/releases/latest/download/patchfilm.html) · [Try the BudouX demo](https://kami-io.github.io/patchfilm/examples/budoux/) · [CLI](#cli) · [Agent skill](#agent-skill) · [Contribute](CONTRIBUTING.md)

<a href="https://kami-io.github.io/patchfilm/#zero">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="media/zero-still.svg">
    <img src="media/zero.svg" width="100%" alt="formatCount(0) returned a dash. Replacing the logical OR with nullish coalescing preserves zero.">
  </picture>
</a>

A counter displays a dash when the value is zero. Two characters fix it. The [nine-second film above](media/zero.svg) comes from an [editable example](examples/zero.json). You can make one without recording your screen.

## Make your own

1. [Open PatchFilm](https://kami-io.github.io/patchfilm/). Paste the output of `git diff --no-color` or drop a UTF-8 patch.
2. Select the hunk you want to show. For a longer change, move the eight-row window to the relevant lines.
3. In **Evidence**, add the check and the results you observed. To keep the input on screen before and after the edit, add a short example.
4. Choose a theme, scrub through the three scenes and export.

You can write the title and evidence first. With an example or a blank film open, use **Open**, **Paste** or drag in a diff. PatchFilm keeps your edits and clears untouched sample text. Using these controls to import a second diff starts a new film. Export your editable project first if you want to keep both.

Focus a player control and press `1` for **Before**, `2` for **Patch** or `3` for **After**. The film pauses at that scene. With the timeline slider focused, press **Space** to play or pause and use the arrow keys to scrub. You can still type numbers in the editor.

| Export | Best for |
| --- | --- |
| Animated SVG | A scalable README illustration with a static diff fallback |
| Animated GIF | A chat or issue tracker that strips SVG animation, 800 × 450 |
| PNG | A single frame at the playhead, 1280 × 720 |
| Markdown transcript | A text alternative for a PR description. [Read a sample](examples/lit.md) |
| Editable project (JSON) | Saving the full diff and all fields so you can resume editing |
| Selected hunk project (JSON) | Sharing one editable change from a larger diff |

**Sharing one change?** Choose **Export → Selected hunk project** when the diff has other hunks or metadata. The file keeps the selected path, the entire hunk (including lines outside the preview) and your evidence. Use **Editable project** separately to save the full input.

The editor works in memory. Your diff stays on your device. Check paths, source text and results before sharing. PatchFilm treats the command as a label. It never runs the command or infers whether a test passed.

## Work offline

Download [patchfilm.html](https://github.com/kami-io/patchfilm/releases/latest/download/patchfilm.html) and open it directly in a modern desktop browser. It includes the editor, examples, fonts and exporters. You can disconnect before opening your diff. Save a project JSON file to keep your work after closing the tab.

[Release notes and checksums](https://github.com/kami-io/patchfilm/releases/latest) · [Build it yourself](CONTRIBUTING.md#build-the-standalone-editor)

## CLI

Use Node.js 20 or newer. The CLI has no package dependencies and writes SVG by default. Try the built-in example directly from GitHub.

```sh
npx --yes github:kami-io/patchfilm --demo -o example.svg
```

Or use a checkout offline. Run these commands from its root.

```sh
node skills/patchfilm/scripts/patchfilm.mjs --story examples/lit.json -o button.svg
node skills/patchfilm/scripts/patchfilm.mjs --demo --theme paper --frame patch -o still.svg
```

For your own changes, set `PF` to the absolute path of `skills/patchfilm/scripts/patchfilm.mjs`. In the repository you are working on, pick a fresh path for the patch.

```sh
git diff --no-color --output=change.diff
node "$PF" change.diff --list
node "$PF" change.diff --list --json
node "$PF" change.diff --hunk 1 --export-hunk -o hunk.json
node "$PF" change.diff --hunk 1 --markdown -o transcript.md
node "$PF" --story hunk.json --title "Count only completed tasks" -o change.svg
```

`--list --json` prints an array in patch order with `hunk` (numbered from 1), `file`, `old` and `new`. The `--json` flag requires `--list`. To pass a single change to a reviewer, use `--export-hunk`. They can open the resulting file in the editor or render it with `--story`. To include the change in a PR description, choose **Export → Markdown transcript** or use `--markdown`. The [sample transcript](examples/lit.md) shows exactly which lines changed and how the output changed. The export only includes text visible in the film. Check the preview for clipped lines and private details before sharing.

A pipe works too. For example, `git diff --cached --no-color | node "$PF" -o staged.svg` reads staged changes. On Windows PowerShell 5.1, prefer Git’s `--output` and PatchFilm’s `-o` to avoid text recoding. PatchFilm refuses to overwrite an existing output file.

<details>
<summary>Options, limits and file format</summary>

| Option | Meaning |
| --- | --- |
| `--list` | Print hunk numbers, paths and starting line numbers |
| `--json` | Print the hunk list as a JSON array. Requires `--list` |
| `--export-hunk` | Write a version 1 JSON containing only the selected hunk to stdout or `-o` |
| `--markdown` | Write an accessible Markdown transcript of the visible film to stdout or `-o` |
| `--hunk N`, `--start N` | Select a hunk and the first row of a longer excerpt, both numbered from 1 |
| `--title TEXT` | Title up to 100 characters. Aim for 39 display cells or fewer |
| `--command TEXT` | Name the check or command |
| `--before TEXT`, `--after TEXT` | Observed results, up to 160 characters each. Use `--before=-1` for a leading dash |
| `--repro FILE` | Show the same input in both outer scenes, up to eight lines and 4,096 characters |
| `--duration N` | Whole seconds from 3 to 30. Defaults to 9 |
| `--theme NAME` | `ember`, `lagoon`, `paper` or `mono` |
| `--frame STAGE` | Export a still of `before`, `patch` or `after` |
| `--story FILE` | Read an editable version 1 document. CLI flags override its choices |
| `-o FILE`, `--out FILE` | Create a new SVG, Markdown or JSON file. Omit for stdout |
| `--help` | Print usage |

Use one UTF-8 unified diff with textual hunks. The limits are 1 MiB, 30,000 lines and 2,000 hunks. Use a single commit or a comparison between two commits. Combined merge diffs, terminal color codes and a series of commits are unsupported. Binary content has no visible text hunk.

A film shows up to eight diff rows at a time. Counts refer to what you see. If two long lines differ only near the end, PatchFilm shifts both lines together so you can see the first change in Before, Patch and After. A leading `…` marks the hidden prefix. The editable project keeps the full lines.

For several consecutive replacements, the full block must fit in the eight rows and have as many removals as additions. PatchFilm compares lines in order and shifts a pair only when its shared prefix distinguishes it from the other lines. Check the preview for ellipses before sharing. The CLI writes clipping warnings to stderr.

Tabs appear as arrows and trailing spaces as dots when they explain a whitespace-only edit. Nonbreaking spaces and Japanese full-width spaces stay in the code, even at the start of a line.

The [version 1 documents](examples/) are ordinary JSON. Only `version` and `patch` are required for an imported file. `repro` is the example text itself and `reproFile` is its display name. Other fields follow the CLI names. Import files up to 8 MiB.

</details>

## One closing tag in Google BudouX

[Drag the column width](https://kami-io.github.io/patchfilm/examples/budoux/) to see where your browser breaks the Japanese sentence 明日は雨です。 (“It will rain tomorrow.”). The film compares the HTML that BudouX produced before and after [#1640](https://github.com/google/budoux/pull/1640). Adding `</p>` keeps the sentence inside a styled span.

[Edit this film](https://kami-io.github.io/patchfilm/#budoux) · [Read the transcript](examples/budoux.md) · [See the Lit example](https://kami-io.github.io/patchfilm/#lit)

## Agent skill

[Download the skill ZIP](https://github.com/kami-io/patchfilm/releases/latest/download/patchfilm-skill.zip) and extract its `patchfilm` directory into your agent’s skills folder. The [skill](skills/patchfilm/SKILL.md) includes the offline CLI and needs Node.js 20 or newer. You can also install it with the [skills CLI](https://github.com/vercel-labs/skills).

```sh
npx skills add kami-io/patchfilm --skill patchfilm
```

> Use $patchfilm to show the fix in this diff. Use the same input and the two check results I supplied. Save a local SVG and tell me what was left out.

## Embed a film

Commit the image alongside your README. Use alt text that explains what changed. If your viewer ignores motion preferences inside SVGs, export a separate still with `--frame patch` and use [this README’s picture element](https://github.com/kami-io/patchfilm/blob/main/README.md?plain=1).

```md
![The counter now keeps zero instead of falling back to a dash](example.svg)
```

[More examples](examples/README.md) · [How to reproduce the line break](examples/budoux/README.md) · [Development and tests](CONTRIBUTING.md) · [MIT](LICENSE) · [Credits](NOTICE.md)
