# Where does the line break?

[Change the column width](https://kami-io.github.io/patchfilm/examples/budoux/) · [Edit the film](https://kami-io.github.io/patchfilm/#budoux) · [Read the transcript](../budoux.md) · [Google BudouX #1640](https://github.com/google/budoux/pull/1640)

The sentence 明日は雨です。 means “It will rain tomorrow.” BudouX inserts a zero-width space after 明日は so the browser can move 雨です。 to the next line as a unit. In this example the space was already in the right place. The browser had lost the style that tells it to use that space.

## Try it in a browser

Drag the slider to **5.25em** and look below the horizontal rule. Here is what we measured in Chrome 149 on Windows with a 32px Japanese font. Each column in the demo uses the same width, font and language. The exact lines can vary by font and browser.

| For the text after `<hr>` | [Before](https://github.com/google/budoux/tree/45d5e52d22df2427443ec85e93df671c394fb731) | [After](https://github.com/google/budoux/tree/6eb72ef85c3197311954f73b3a72a0891dc50606) |
| --- | --- | --- |
| Parent in the parsed DOM | `div` | `span` |
| Computed `word-break` | `normal` | `keep-all` |
| First line | 明日は雨で | 明日は |
| Second line | す。 | 雨です。 |

Try **7em**. With the same font both sentences now fit on one line each. The two parents and their styles still differ.

## Reproduce the two outputs

Use Python 3.11 or newer. From a checkout of [google/budoux](https://github.com/google/budoux) with both commits available, run this script. It reads each revision in a fresh temporary directory and starts a separate Python process for each import. Your checkout stays on its current branch.

```python
import subprocess
import sys
import tempfile
import zipfile
from io import BytesIO

source = "<p>今日は天気です。<hr>明日は雨です。"
revisions = [
    "45d5e52d22df2427443ec85e93df671c394fb731",
    "6eb72ef85c3197311954f73b3a72a0891dc50606",
]
program = """
import budoux
import sys

parser = budoux.load_default_japanese_parser()
print(parser.translate_html_string(sys.argv[1]))
"""
for rev in revisions:
    snapshot = subprocess.check_output(["git", "archive", "--format=zip", rev, "budoux"])
    with tempfile.TemporaryDirectory() as path:
        with zipfile.ZipFile(BytesIO(snapshot)) as files:
            files.extractall(path)
        result = subprocess.check_output(
            [sys.executable, "-X", "utf8", "-c", program, source],
            cwd=path, encoding="utf-8"
        )
        print(rev[:7], result.rstrip().replace("\u200b", "&#8203;"))
```

The [film](../budoux.json) compares these **generated HTML strings**. We put each tag and text run on its own line and write the invisible U+200B as `&#8203;`. The only new line is `</p>`. The [Python source change](https://github.com/google/budoux/pull/1640/files) handles the omitted end tag before it opens a new styled span.

## Check the live DOM

The [interactive page](index.html) embeds the original output strings verbatim. Each one sits inside a `<div lang="ja">`. In the first string, the browser closes the paragraph and its nested span when it sees `<hr>`. In the second, the explicit `</p>` puts the span outside the paragraph.

Run this in the console on the demo page to read both styles. The [small script](case.js) uses DOM ranges to measure the lines again when the width changes. No parser or language model is downloaded by the page.

```js
for (const box of document.querySelectorAll('.specimen-box')) {
  const text = box.querySelector('hr').nextSibling
  const el = text.parentElement
  console.log(box.id, el.localName, getComputedStyle(el).wordBreak)
}
```
