# Four editable films

Open a project in the browser or pass its JSON file to the CLI. The renderer draws the supplied observations. It never evaluates the code or runs a command.

| Film | Editor | Project |
| --- | --- | --- |
| A fallback hides the number zero | [JavaScript](https://kami-io.github.io/patchfilm/#zero) | [zero.json](zero.json) |
| The same Lit button before and after a rule fix | [ESLint](https://kami-io.github.io/patchfilm/#lit) | [lit.json](lit.json) |
| A range stops one day too early | [Python](https://kami-io.github.io/patchfilm/#dates) | [dates.json](dates.json) |
| A Japanese phrase breaks across lines | [HTML output](https://kami-io.github.io/patchfilm/#budoux) | [budoux.json](budoux.json) |

## Where does the line break?

[Change the column width](https://kami-io.github.io/patchfilm/examples/budoux/) to compare the two outputs in your browser. The film shows the change in generated HTML for the same input. [Google BudouX #1640](https://github.com/google/budoux/pull/1640) closes a paragraph before adding a span that controls wrapping.

<a href="https://kami-io.github.io/patchfilm/examples/budoux/">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="../media/budoux-still.svg">
    <img src="../media/budoux.svg" width="100%" alt="A closing paragraph tag in the output keeps the second sentence inside its span. The computed word-break changes from normal to keep-all.">
  </picture>
</a>

[Reproduce the measurements](budoux/README.md) · [Read the transcript](budoux.md)

## One button, two false positives

[Read the transcript](lit.md) or generate it with `node skills/patchfilm/scripts/patchfilm.mjs --story examples/lit.json --markdown` from the project root.

<a href="https://kami-io.github.io/patchfilm/#lit">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="../media/lit-still.svg">
    <img src="../media/lit.svg" width="100%" alt="One button. ESLint flags the opening and closing tags before the patch and reports no errors afterwards.">
  </picture>
</a>

```js
import {html, literal} from 'lit/static-html.js';
const tag = literal`button`;
html`<${tag}>Save</${tag}>`;
```

Lit resolves this template to the static string `<button>Save</button>`. The original `lit/binding-positions` rule flagged both uses of `tag`. [eslint-plugin-lit #293](https://github.com/43081j/eslint-plugin-lit/pull/293) lets the rule recognize a static literal. The button code stays exactly the same.

| Input | [Original rule](https://github.com/43081j/eslint-plugin-lit/blob/c0c96687572c20e89da8090cad1411b02d694927/src/rules/binding-positions.ts#L72-L76) | [Updated rule](https://github.com/43081j/eslint-plugin-lit/blob/375b3e1693595f2ed6501a1ebbcbf25077842240/src/rules/binding-positions.ts#L73-L77) |
| --- | ---: | ---: |
| Constant tag, as shown above | 2 errors | 0 errors |
| Mutable tag, replacing `const` with `let` | 2 errors | 2 errors |

[The recorded diagnostics](lit-evidence.json) come from running this rule in isolation with ESLint 10.16.0. Lit 3.3.3 produced the static string. The animation shows one excerpt. The change also includes [the helper](https://github.com/43081j/eslint-plugin-lit/blob/375b3e1693595f2ed6501a1ebbcbf25077842240/src/util.ts#L403-L483) and tests. The upstream excerpt is [MIT licensed](../NOTICE.md).

From the root of a PatchFilm checkout, reproduce the animation and a still.

```sh
node skills/patchfilm/scripts/patchfilm.mjs --story examples/lit.json -o button.svg
node skills/patchfilm/scripts/patchfilm.mjs --story examples/lit.json --frame patch -o change.svg
```

## Two small teaching examples

The counter uses `count || fallback`, so passing `0` returns the fallback. With `count ?? fallback`, only a nullish value triggers the fallback. Both versions convert the result to a string.

In the Python example, `calendar.monthrange(2024, 2)` supplies 29 as the last day. The upper bound of a Python range is exclusive. `range(1, 29)` produces 28 days, while `range(1, 30)` includes the 29th.
