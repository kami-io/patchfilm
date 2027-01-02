import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractHunkPatch, parsePatch } from '../skills/patchfilm/scripts/patch.mjs';

const MAX_BYTES = 1024 * 1024;
const MAX_HUNKS = 2000;
const MAX_LINES = 30000;

function assertExactHunkShape(hunk) {
  assert.deepEqual(Object.keys(hunk), ['file', 'oldStart', 'newStart', 'label', 'lines']);
  assert.equal(typeof hunk.file, 'string');
  assert.equal(Number.isInteger(hunk.oldStart), true);
  assert.equal(Number.isInteger(hunk.newStart), true);
  assert.equal(typeof hunk.label, 'string');
  assert.equal(Array.isArray(hunk.lines), true);
  for (const line of hunk.lines) {
    const keys = Object.keys(line);
    assert.ok(
      (keys.length === 2 && keys[0] === 'kind' && keys[1] === 'text') ||
        (keys.length === 3 &&
          keys[0] === 'kind' &&
          keys[1] === 'text' &&
          keys[2] === 'noNewline' &&
          line.noNewline === true)
    );
    assert.ok(line.kind === 'add' || line.kind === 'del' || line.kind === 'ctx');
    assert.equal(typeof line.text, 'string');
    assert.equal(line.text.includes('\n'), false);
    assert.equal(line.text.endsWith('\r'), false);
  }
}

test('parses plain unified diff with timestamps and exact contract shape', () => {
  const patch = [
    '--- src/greet.js\t2026-01-01 00:00:00.000000000 +0000',
    '+++ src/greet.js\t2026-01-02 12:34:56.000000000 +0000',
    '@@ -1,4 +1,5 @@ export function greet(name) {  ',
    ' export function greet(name) {',
    '-  return "hi " + name;',
    '+  const who = name || "world";',
    '+  return `hello, ${who}!`;',
    ' }',
    ' ',
    '',
  ].join('\n');

  const hunks = parsePatch(patch);
  assert.equal(hunks.length, 1);
  assertExactHunkShape(hunks[0]);
  assert.deepEqual(hunks[0], {
    file: 'src/greet.js',
    oldStart: 1,
    newStart: 1,
    label: 'export function greet(name) {',
    lines: [
      { kind: 'ctx', text: 'export function greet(name) {' },
      { kind: 'del', text: '  return "hi " + name;' },
      { kind: 'add', text: '  const who = name || "world";' },
      { kind: 'add', text: '  return `hello, ${who}!`;' },
      { kind: 'ctx', text: '}' },
      { kind: 'ctx', text: '' },
    ],
  });
});

test('parses full multi-file git diff in diff order and ignores binary/rename/mode-only sections', () => {
  const patch = [
    'commit 8f3b21c4a9d7e6f51234567890abcdef12345678',
    'Author: Ada Lovelace <ada@example.com>',
    'Date:   Thu Jan 1 00:00:00 2026 +0000',
    '',
    '    Add feature and update assets',
    '',
    'diff --git a/assets/logo.png b/assets/logo.png',
    'new file mode 100644',
    'index 0000000..1111111',
    'Binary files /dev/null and b/assets/logo.png differ',
    'diff --git a/docs/old-name.md b/docs/new-name.md',
    'similarity index 100%',
    'rename from docs/old-name.md',
    'rename to docs/new-name.md',
    'diff --git a/scripts/run.sh b/scripts/run.sh',
    'old mode 100644',
    'new mode 100755',
    'diff --git a/src/app.js b/src/app.js',
    'index 1234567..89abcdef 100644',
    '--- a/src/app.js',
    '+++ b/src/app.js',
    '@@ -1,3 +1,3 @@ import { init } from "./init.js";',
    ' import { init } from "./init.js";',
    '-init("dev");',
    '+init("prod");',
    ' export const ready = true;',
    '@@ -20,2 +20,3 @@ function stop() {',
    ' function stop() {',
    '+  cleanup();',
    ' }',
    'diff --git a/assets/icon.ico b/assets/icon.ico',
    'index 2222222..3333333 100644',
    'GIT binary patch',
    'literal 12',
    'TcmZQzU|<0R000000000000000',
    '',
    'literal 0',
    'HcmV?d00001',
    '',
    'diff --git a/src/legacy.js b/src/renamed-edited.js',
    'similarity index 75%',
    'rename from src/legacy.js',
    'rename to src/renamed-edited.js',
    'index 4444444..5555555 100644',
    '--- a/src/legacy.js',
    '+++ b/src/renamed-edited.js',
    '@@ -1 +1 @@',
    '-export const v = 1;',
    '+export const v = 2;',
    'diff --git a/src/removed.js b/src/removed.js',
    'deleted file mode 100644',
    'index 6666666..0000000',
    '--- a/src/removed.js',
    '+++ /dev/null',
    '@@ -1,2 +0,0 @@',
    '-line one',
    '-line two',
    'diff --git a/src/created.js b/src/created.js',
    'new file mode 100644',
    'index 0000000..7777777',
    '--- /dev/null',
    '+++ b/src/created.js',
    '@@ -0,0 +1 @@',
    '+hello world',
    '',
  ].join('\n');

  const hunks = parsePatch(patch);
  assert.equal(hunks.length, 5);
  hunks.forEach(assertExactHunkShape);

  assert.deepEqual(
    hunks.map((h) => [h.file, h.oldStart, h.newStart, h.label]),
    [
      ['src/app.js', 1, 1, 'import { init } from "./init.js";'],
      ['src/app.js', 20, 20, 'function stop() {'],
      ['src/renamed-edited.js', 1, 1, ''],
      ['src/removed.js', 1, 0, ''],
      ['src/created.js', 0, 1, ''],
    ]
  );

  assert.deepEqual(hunks[3].lines, [
    { kind: 'del', text: 'line one' },
    { kind: 'del', text: 'line two' },
  ]);
  assert.deepEqual(hunks[4].lines, [{ kind: 'add', text: 'hello world' }]);
});

test('supports git format-patch headers, diffstat separator, and trailing git version signature', () => {
  const patch = [
    'From 1234567890abcdef1234567890abcdef12345678 Mon Sep 17 00:00:00 2001',
    'From: Dev <dev@example.com>',
    'Subject: [PATCH] Update config',
    '',
    'diff -u style output is mentioned in this commit message.',
    'Only in rare cases does a commit body start this way.',
    'Follow-up sentence in commit body.',
    '---',
    ' config.json | 2 +-',
    ' 1 file changed, 1 insertion(+), 1 deletion(-)',
    '',
    'diff --git a/copy-src.txt b/copy-dst.txt',
    'similarity index 100%',
    'copy from copy-src.txt',
    'copy to copy-dst.txt',
    'diff --git a/config.json b/config.json',
    'index aaa..bbb 100644',
    '--- a/config.json',
    '+++ b/config.json',
    '@@ -1 +1 @@',
    '-{"ok":false}',
    '+{"ok":true}',
    'diff --git a/link b/link',
    'new file mode 120000',
    'index 0000000..1234567',
    '--- /dev/null',
    '+++ b/link',
    '@@ -0,0 +1 @@',
    '+target/path',
    '\\ No newline at end of file',
    '-- ',
    '2.47.1',
    '',
  ].join('\n');

  const hunks = parsePatch(patch);
  assert.equal(hunks.length, 2);
  assert.equal(hunks[0].file, 'config.json');
  assert.deepEqual(hunks[0].lines, [
    { kind: 'del', text: '{"ok":false}' },
    { kind: 'add', text: '{"ok":true}' },
  ]);
  assert.deepEqual(hunks[1], {
    file: 'link',
    oldStart: 0,
    newStart: 1,
    label: '',
    lines: [{ kind: 'add', text: 'target/path', noNewline: true }],
  });
});

test('supports CRLF line endings, mixed LF headers + CRLF content, and UTF-8 BOM', () => {
  const fullCrlf =
    '\uFEFFdiff --git a/win.txt b/win.txt\r\n' +
    '--- a/win.txt\r\n' +
    '+++ b/win.txt\r\n' +
    '@@ -1,2 +1,2 @@  header  \r\n' +
    '-old\tline  \r\n' +
    '+new\tline\r\n' +
    ' stay';

  const hunks1 = parsePatch(fullCrlf);
  assert.equal(hunks1.length, 1);
  assertExactHunkShape(hunks1[0]);
  assert.equal(hunks1[0].file, 'win.txt');
  assert.equal(hunks1[0].label, 'header');
  assert.deepEqual(hunks1[0].lines, [
    { kind: 'del', text: 'old\tline  ' },
    { kind: 'add', text: 'new\tline' },
    { kind: 'ctx', text: 'stay' },
  ]);

  const mixed =
    '--- a/mixed.txt\n' +
    '+++ b/mixed.txt\n' +
    '@@ -1,2 +1,2 @@\n' +
    '-alpha\r\n' +
    '+beta\r\n' +
    ' gamma\r\n';

  const hunks2 = parsePatch(mixed);
  assert.deepEqual(hunks2[0].lines, [
    { kind: 'del', text: 'alpha' },
    { kind: 'add', text: 'beta' },
    { kind: 'ctx', text: 'gamma' },
  ]);
});

test('decodes quoted Git UTF-8 filenames, escapes, spaces, and deleted quoted files', () => {
  const patch = [
    'diff --git "a/docs/caf\\303\\251 notes.md" "b/docs/caf\\303\\251 notes.md"',
    '--- "a/docs/caf\\303\\251 notes.md"',
    '+++ "b/docs/caf\\303\\251 notes.md"',
    '@@ -1 +1 @@',
    '-old',
    '+new',
    'diff --git "a/\\346\\227\\245\\346\\234\\254\\350\\252\\236/\\360\\237\\232\\200.txt" "b/\\346\\227\\245\\346\\234\\254\\350\\252\\236/\\360\\237\\232\\200.txt"',
    '--- /dev/null',
    '+++ "b/\\346\\227\\245\\346\\234\\254\\350\\252\\236/\\360\\237\\232\\200.txt"',
    '@@ -0,0 +1 @@',
    '+launch',
    'diff --git "a/src/\\"quoted\\"\\\\tab\\tfile.js" "b/src/\\"quoted\\"\\\\tab\\tfile.js"',
    '--- "a/src/\\"quoted\\"\\\\tab\\tfile.js"\t2026-01-01 00:00:00 +0000',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    '-gone',
    'diff --git a/my folder/my file name.txt b/my folder/my file name.txt',
    '--- a/my folder/my file name.txt\t',
    '+++ b/my folder/my file name.txt\t',
    '@@ -1 +1 @@',
    '-before',
    '+after',
    '--- "a/mix/über-\\303\\251.txt"',
    '+++ "b/mix/über-\\303\\251.txt"',
    '@@ -1 +1 @@',
    '-1',
    '+2',
    '',
  ].join('\n');

  const hunks = parsePatch(patch);
  assert.deepEqual(
    hunks.map((h) => h.file),
    [
      'docs/café notes.md',
      '日本語/🚀.txt',
      'src/"quoted"\\tab\tfile.js',
      'my folder/my file name.txt',
      'mix/über-é.txt',
    ]
  );
});

test('handles --no-prefix paths and directories literally named a/ or b/', () => {
  const patch = [
    'diff --git src/index.js src/index.js',
    '--- src/index.js',
    '+++ src/index.js',
    '@@ -1 +1 @@',
    '-a',
    '+b',
    'diff --git b/real.js b/real.js',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/real.js',
    '@@ -0,0 +1 @@',
    '+x',
    'diff --git a/real.js a/real.js',
    'deleted file mode 100644',
    '--- a/real.js',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    '-y',
    'diff --git a/a/nested.js b/a/nested.js',
    '--- a/a/nested.js',
    '+++ b/a/nested.js',
    '@@ -1 +1 @@',
    '-1',
    '+2',
    'diff --git a/b b/b',
    '--- a/b',
    '+++ b/b',
    '@@ -1 +1 @@',
    '-old',
    '+new',
    '',
  ].join('\n');

  const hunks = parsePatch(patch);
  assert.deepEqual(
    hunks.map((h) => h.file),
    ['src/index.js', 'b/real.js', 'a/real.js', 'a/nested.js', 'b']
  );
});

// Joins file headers with a one-line hunk each and returns the displayed file names.
function displayedFiles(...headers) {
  const patch = headers.map((header) => [...header, '@@ -1 +1 @@', '-a', '+b', ''].join('\n')).join('');
  return parsePatch(patch).map((hunk) => hunk.file);
}

test('removes the c/, i/ and w/ prefixes of diff.mnemonicPrefix', () => {
  // These headers have the form that Git 2.54 writes.
  assert.deepEqual(
    displayedFiles(
      // git diff, git diff --cached, git diff HEAD and git diff -R
      ['diff --git i/src/demo.js w/src/demo.js', '--- i/src/demo.js', '+++ w/src/demo.js'],
      ['diff --git c/src/demo.js i/src/demo.js', '--- c/src/demo.js', '+++ i/src/demo.js'],
      ['diff --git c/src/demo.js w/src/demo.js', '--- c/src/demo.js', '+++ w/src/demo.js'],
      ['diff --git w/src/demo.js i/src/demo.js', '--- w/src/demo.js', '+++ i/src/demo.js'],
      // The file is in a real directory called w.
      ['diff --git i/w/demo.js w/w/demo.js', '--- i/w/demo.js', '+++ w/w/demo.js'],
      [
        'diff --git "i/caf \\303\\251.txt" "w/caf \\303\\251.txt"',
        '--- "i/caf \\303\\251.txt"\t',
        '+++ "w/caf \\303\\251.txt"\t',
      ],
      ['diff --git c/my file.txt i/my file.txt', '--- c/my file.txt\t', '+++ i/my file.txt\t'],
      [
        'diff --git c/src/old.js i/src/new.js',
        'similarity index 83%',
        'rename from src/old.js',
        'rename to src/new.js',
        '--- c/src/old.js',
        '+++ i/src/new.js',
      ]
    ),
    [
      'src/demo.js',
      'src/demo.js',
      'src/demo.js',
      'src/demo.js',
      'w/demo.js',
      'caf é.txt',
      'my file.txt',
      'src/new.js',
    ]
  );

  const patch = [
    'diff --git c/added.js i/added.js',
    'new file mode 100644',
    '--- /dev/null',
    '+++ i/added.js',
    '@@ -0,0 +1 @@',
    '+x',
    'diff --git "i/gon\\303\\251.js" "w/gon\\303\\251.js"',
    'deleted file mode 100644',
    '--- "i/gon\\303\\251.js"',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    '-y',
    '',
  ].join('\n');
  const hunks = parsePatch(patch);
  assert.deepEqual(hunks.map((hunk) => hunk.file), ['added.js', 'goné.js']);
  assert.deepEqual(parsePatch(extractHunkPatch(patch, 1).patch), [hunks[0]]);
});

test('keeps real directories called c, i or w', () => {
  assert.deepEqual(
    displayedFiles(
      ['diff --git w/demo.js w/demo.js', '--- w/demo.js', '+++ w/demo.js'],
      // Moved from i/ to w/ with --no-prefix.
      [
        'diff --git i/demo.js w/demo.js',
        'similarity index 83%',
        'rename from i/demo.js',
        'rename to w/demo.js',
        '--- i/demo.js',
        '+++ w/demo.js',
      ],
      // The rename above says nothing about the next file.
      ['diff --git i/next.js w/next.js', '--- i/next.js', '+++ w/next.js'],
      ['diff --git a/w/demo.js b/w/demo.js', '--- a/w/demo.js', '+++ b/w/demo.js'],
      // The header does not match the two file lines.
      ['diff --git i/other.js w/other.js', '--- i/demo.js', '+++ w/demo.js'],
      ['diff --git x/demo.js w/demo.js', '--- x/demo.js', '+++ w/demo.js'],
      // A plain unified patch has no header.
      ['diff -u i/demo.js w/demo.js', '--- i/demo.js', '+++ w/demo.js']
    ),
    ['w/demo.js', 'w/demo.js', 'next.js', 'w/demo.js', 'w/demo.js', 'w/demo.js', 'w/demo.js']
  );

  // Neither does the rename of a binary file.
  const binary = 'diff --git c/a.png i/b.png\nsimilarity index 90%\nrename from a.png\nrename to b.png\nGIT binary patch\nliteral 4\nLcmZQzU|<0R0000\n\n';
  const text = 'diff --git c/next.js i/next.js\n--- c/next.js\n+++ i/next.js\n@@ -1 +1 @@\n-a\n+b\n';
  assert.equal(parsePatch(binary + text)[0].file, 'next.js');

  const added = 'new file mode 100644\n--- /dev/null\n+++ i/demo.js\n@@ -0,0 +1 @@\n+x\n';
  const deleted = 'deleted file mode 100644\n--- i/demo.js\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n';
  for (const patch of [added, deleted]) {
    assert.equal(parsePatch(`diff --git i/demo.js i/demo.js\n${patch}`)[0].file, 'i/demo.js');
    assert.equal(parsePatch(patch.slice(patch.indexOf('---')))[0].file, 'i/demo.js');
  }
});

test('supports unprefixed hunks without file headers and zero-context (-U0) hunks', () => {
  const patch = [
    '@@ -1,2 +1,2 @@ const re = /@@/;',
    '-old',
    '+new',
    ' keep',
    '@@ -5,0 +6,2 @@',
    '+inserted 1',
    '+inserted 2',
    '@@ -10,2 +9,0 @@ tail()',
    '-removed 1',
    '-removed 2',
    '',
  ].join('\n');

  const hunks = parsePatch(patch);
  assert.equal(hunks.length, 3);
  assert.deepEqual(hunks[0], {
    file: '',
    oldStart: 1,
    newStart: 1,
    label: 'const re = /@@/;',
    lines: [
      { kind: 'del', text: 'old' },
      { kind: 'add', text: 'new' },
      { kind: 'ctx', text: 'keep' },
    ],
  });
  assert.deepEqual(hunks[1], {
    file: '',
    oldStart: 5,
    newStart: 6,
    label: '',
    lines: [
      { kind: 'add', text: 'inserted 1' },
      { kind: 'add', text: 'inserted 2' },
    ],
  });
  assert.deepEqual(hunks[2], {
    file: '',
    oldStart: 10,
    newStart: 9,
    label: 'tail()',
    lines: [
      { kind: 'del', text: 'removed 1' },
      { kind: 'del', text: 'removed 2' },
    ],
  });
});

test('handles no-newline markers in all valid positions and stripped blank context lines', () => {
  const patch = [
    '--- a/both.txt',
    '+++ b/both.txt',
    '@@ -1,3 +1,3 @@',
    ' first',
    '',
    '-oldEnd',
    '\\ No newline at end of file',
    '+newEnd',
    '\\ No newline at end of file',
    '--- a/ctx-end.txt',
    '+++ b/ctx-end.txt',
    '@@ -1,2 +1,2 @@',
    '-a',
    '+b',
    ' last',
    '\\ No newline at end of file',
    '--- a/old-only.txt',
    '+++ b/old-only.txt',
    '@@ -1 +1,2 @@',
    '-single',
    '\\ No newline at end of file',
    '+single',
    '+added',
    '--- a/localized.txt',
    '+++ b/localized.txt',
    '@@ -1 +1 @@',
    '-x',
    '+y',
    '\\ Keine neue Zeile am Dateiende',
    '--- a/eof-only.txt',
    '+++ b/eof-only.txt',
    '@@ -1 +1 @@',
    '-hello',
    '\\ No newline at end of file',
    '+hello',
    '--- a/add-first.txt',
    '+++ b/add-first.txt',
    '@@ -1 +1 @@',
    '+newOnly',
    '\\ No newline at end of file',
    '-oldLine',
    '--- a/deleted.txt',
    '+++ /dev/null',
    '@@ -1,2 +0,0 @@',
    '-first',
    '-last',
    '\\ No newline at end of file',
    '',
  ].join('\n');

  const hunks = parsePatch(patch);
  assert.equal(hunks.length, 7);
  hunks.forEach(assertExactHunkShape);
  assert.deepEqual(hunks[0].lines, [
    { kind: 'ctx', text: 'first' },
    { kind: 'ctx', text: '' },
    { kind: 'del', text: 'oldEnd', noNewline: true },
    { kind: 'add', text: 'newEnd', noNewline: true },
  ]);
  assert.deepEqual(hunks[1].lines, [
    { kind: 'del', text: 'a' },
    { kind: 'add', text: 'b' },
    { kind: 'ctx', text: 'last', noNewline: true },
  ]);
  assert.deepEqual(hunks[2].lines, [
    { kind: 'del', text: 'single', noNewline: true },
    { kind: 'add', text: 'single' },
    { kind: 'add', text: 'added' },
  ]);
  assert.deepEqual(hunks[3].lines, [
    { kind: 'del', text: 'x' },
    { kind: 'add', text: 'y', noNewline: true },
  ]);
  assert.deepEqual(hunks[4].lines, [
    { kind: 'del', text: 'hello', noNewline: true },
    { kind: 'add', text: 'hello' },
  ]);
  assert.deepEqual(hunks[5].lines, [
    { kind: 'add', text: 'newOnly', noNewline: true },
    { kind: 'del', text: 'oldLine' },
  ]);
  assert.deepEqual(hunks[6].lines, [
    { kind: 'del', text: 'first' },
    { kind: 'del', text: 'last', noNewline: true },
  ]);
});

test('handles actual source lines looking like ---/+++/@@/diff/no-newline inside hunks', () => {
  const patch = [
    'diff --git a/test/fixtures.md b/test/fixtures.md',
    '--- a/test/fixtures.md',
    '+++ b/test/fixtures.md',
    '@@ -1,9 +1,9 @@',
    ' # Diff examples',
    '----',
    '+---',
    '--- a/fake-header.txt',
    '+++ b/fake-header.txt',
    ' --- a/context-header.txt',
    ' +++ b/context-header.txt',
    '-@@ -1,1 +1,1 @@',
    '+@@ -2,2 +2,2 @@',
    '-diff --cc conflict.txt',
    '+diff --git a/x b/x',
    '-\\ No newline at end of file',
    '+\\ No newline at end of file',
    ' end',
    '',
  ].join('\n');

  const hunks = parsePatch(patch);
  assert.equal(hunks.length, 1);
  assert.equal(hunks[0].file, 'test/fixtures.md');
  assert.deepEqual(hunks[0].lines, [
    { kind: 'ctx', text: '# Diff examples' },
    { kind: 'del', text: '---' },
    { kind: 'add', text: '---' },
    { kind: 'del', text: '-- a/fake-header.txt' },
    { kind: 'add', text: '++ b/fake-header.txt' },
    { kind: 'ctx', text: '--- a/context-header.txt' },
    { kind: 'ctx', text: '+++ b/context-header.txt' },
    { kind: 'del', text: '@@ -1,1 +1,1 @@' },
    { kind: 'add', text: '@@ -2,2 +2,2 @@' },
    { kind: 'del', text: 'diff --cc conflict.txt' },
    { kind: 'add', text: 'diff --git a/x b/x' },
    { kind: 'del', text: '\\ No newline at end of file' },
    { kind: 'add', text: '\\ No newline at end of file' },
    { kind: 'ctx', text: 'end' },
  ]);
});

test('handles plain recursive diff notices (Only in / Binary files / SVN Index) and prototype filenames', () => {
  const patch = [
    'Only in dir2: extra.txt',
    'Binary files dir1/a.bin and dir2/a.bin differ',
    'Index: __proto__',
    '===================================================================',
    '--- __proto__\t(revision 1)',
    '+++ __proto__\t(working copy)',
    '@@ -1 +1 @@',
    '-old',
    '+new',
    'diff -u dir1/constructor dir2/constructor',
    '--- dir1/constructor\t2026-01-01',
    '+++ dir2/constructor\t2026-01-02',
    '@@ -1 +1 @@',
    '-a',
    '+b',
    '',
  ].join('\n');

  const hunks = parsePatch(patch);
  assert.deepEqual(
    hunks.map((h) => h.file),
    ['__proto__', 'dir2/constructor']
  );
});

test('throws explicit short human error when input is empty or has no displayable hunks', () => {
  const cases = [
    ['empty string', ''],
    ['whitespace only', '   \r\n\t\n  '],
    ['BOM only', '\uFEFF\n'],
    ['plain prose', 'Just some text\nwith no diff hunks.\n'],
    [
      'binary only',
      'diff --git a/a.png b/a.png\nindex 111..222\nBinary files a/a.png and b/a.png differ\n',
    ],
    [
      'GIT binary patch only',
      'diff --git a/a.png b/a.png\nGIT binary patch\nliteral 4\nLcmZQzU|<0R0000\n\n',
    ],
    [
      'rename only',
      'diff --git a/old.txt b/new.txt\nsimilarity index 100%\nrename from old.txt\nrename to new.txt\n',
    ],
    [
      'mode only',
      'diff --git a/run.sh b/run.sh\nold mode 100644\nnew mode 100755\n',
    ],
    [
      'empty new file only',
      'diff --git a/empty.txt b/empty.txt\nnew file mode 100644\nindex 0000000..e69de29\n',
    ],
  ];

  for (const [name, input] of cases) {
    assert.throws(
      () => parsePatch(input),
      (err) => {
        assert.ok(err instanceof Error, `${name}: expected Error`);
        assert.ok(err.message.length > 0 && err.message.length < 100, `${name}: short error`);
        return true;
      },
      name
    );
  }
});

test('rejects combined diffs in all forms', () => {
  const cases = [
    'diff --cc src/a.js\nindex 111,222..333\n--- a/src/a.js\n+++ b/src/a.js\n@@@ -1,2 -1,2 +1,3 @@@\n  a\n++b\n  c\n',
    'diff --combined src/a.js\n@@@ -1,1 -1,1 +1,2 @@@\n +x\n',
    '@@@ -1,2 -1,2 +1,3 @@@\n  a\n++b\n  c\n',
    '@@@@ -1,1 -1,1 -1,1 +1,2 @@@@\n   a\n+++b\n',
    '--- a/ok.js\n+++ b/ok.js\n@@ -1 +1 @@\n-a\n+b\ndiff --cc src/merge.js\n@@@ -1 -1 +1 @@@\n++x\n',
  ];

  for (const input of cases) {
    assert.throws(() => parsePatch(input), /Combined diffs are not supported/i);
  }
});

test('rejects truncated, overflowed, and malformed hunks and headers', () => {
  const cases = [
    ['non-string null', null],
    ['non-string object', {}],
    ['truncated at EOF', '--- a/f.js\n+++ b/f.js\n@@ -1,3 +1,3 @@\n a\n-b\n'],
    [
      'truncated before next diff --git',
      '--- a/f.js\n+++ b/f.js\n@@ -1,3 +1,3 @@\n a\ndiff --git a/g.js b/g.js\n--- a/g.js\n+++ b/g.js\n@@ -1 +1 @@\n-x\n+y\n',
    ],
    ['overflow extra add line', '--- a/f.js\n+++ b/f.js\n@@ -1,1 +1,1 @@\n-a\n+b\n+extra\n'],
    ['overflow extra del line', '--- a/f.js\n+++ b/f.js\n@@ -1,1 +1,1 @@\n-a\n+b\n-extra\n'],
    ['overflow extra ctx line', '--- a/f.js\n+++ b/f.js\n@@ -1,1 +1,1 @@\n-a\n+b\n extra\n'],
    ['unexpected garbage after hunk', '--- a/f.js\n+++ b/f.js\n@@ -1,1 +1,1 @@\n-a\n+b\ngarbage\n'],
    ['mid-hunk deletion overflow', '@@ -1,1 +1,2 @@\n-a\n-b\n+c\n+d\n'],
    ['mid-hunk addition overflow', '@@ -1,2 +1,1 @@\n+a\n+b\n-c\n-d\n'],
    ['malformed hunk header missing new', '@@ -1,2 @@\n-a\n-b\n'],
    ['malformed hunk header extra @', '@@ -1,1 +1,1 @@@\n-a\n+b\n'],
    ['malformed hunk header non-numeric', '@@ -a,1 +1,1 @@\n-a\n+b\n'],
    ['malformed hunk header zero start with count > 0 (old)', '@@ -0,1 +1,1 @@\n-a\n+b\n'],
    ['malformed hunk header zero start with count > 0 (new)', '@@ -1,1 +0,1 @@\n-a\n+b\n'],
    ['malformed empty hunk range', '@@ -0,0 +0,0 @@\n'],
    ['unsafe integer line number', '@@ -99999999999999999999,1 +1,1 @@\n-a\n+b\n'],
    ['missing +++ after --- before hunk', '--- a/f.js\n@@ -1 +1 @@\n-a\n+b\n'],
    ['missing +++ inside git section', 'diff --git a/f.js b/f.js\n--- a/f.js\n@@ -1 +1 @@\n-a\n+b\n'],
    ['orphan +++ without ---', '+++ b/f.js\n@@ -1 +1 @@\n-a\n+b\n'],
    ['hunk directly under diff --git without ---/+++', 'diff --git a/f.js b/f.js\n@@ -1 +1 @@\n-a\n+b\n'],
    ['both paths /dev/null', '--- /dev/null\n+++ /dev/null\n@@ -0,0 +1,1 @@\n+a\n'],
    ['new file with old lines', '--- /dev/null\n+++ b/new.js\n@@ -1,1 +1,1 @@\n-a\n+b\n'],
    ['new file with non-zero oldStart', '--- /dev/null\n+++ b/new.js\n@@ -1,0 +1,1 @@\n+a\n'],
    ['deleted file with new lines', '--- a/old.js\n+++ /dev/null\n@@ -1,1 +1,1 @@\n-a\n+b\n'],
    ['deleted file with non-zero newStart', '--- a/old.js\n+++ /dev/null\n@@ -1,1 +1,0 @@\n-a\n'],
    ['unclosed quoted filename', '--- "a/foo.js\n+++ "b/foo.js"\n@@ -1 +1 @@\n-a\n+b\n'],
    ['invalid escape in quoted filename', '--- "a/foo\\z.js"\n+++ "b/foo\\z.js"\n@@ -1 +1 @@\n-a\n+b\n'],
    ['octal byte > 255 in quoted filename', '--- "a/\\777.js"\n+++ "b/\\777.js"\n@@ -1 +1 @@\n-a\n+b\n'],
    ['garbage after closing quote', '--- "a/foo.js"oops\n+++ "b/foo.js"\n@@ -1 +1 @@\n-a\n+b\n'],
    ['no-newline marker at start of hunk', '@@ -1 +1 @@\n\\ No newline at end of file\n-a\n+b\n'],
    ['duplicate no-newline marker', '@@ -1 +1 @@\n-a\n+b\n\\ No newline at end of file\n\\ No newline at end of file\n'],
    ['no-newline marker mid-del block', '@@ -1,2 +1,1 @@\n-a\n\\ No newline at end of file\n-b\n+c\n'],
    ['invalid backslash line without space', '@@ -1 +1 @@\n-a\n\\bad\n+b\n'],
    ['invalid empty line when newCount exhausted', '@@ -1,2 +1,1 @@\n-a\n+b\n\n'],
  ];

  for (const [name, input] of cases) {
    assert.throws(() => parsePatch(input), Error, `expected rejection for: ${name}`);
  }
});

test('enforces 1 MiB UTF-8 byte bound for both ASCII and multi-byte UTF-8', () => {
  const header = '--- a/big.txt\n+++ b/big.txt\n@@ -1 +1 @@\n-x\n+';
  const exactAscii = header + 'a'.repeat(MAX_BYTES - Buffer.byteLength(header, 'utf8'));
  assert.equal(Buffer.byteLength(exactAscii, 'utf8'), MAX_BYTES);
  const parsedAscii = parsePatch(exactAscii);
  assert.equal(parsedAscii.length, 1);
  assert.equal(parsedAscii[0].lines[1].text.length, MAX_BYTES - header.length);

  assert.throws(() => parsePatch(exactAscii + 'a'), /1 MiB/);

  // Multi-byte UTF-8: < 1 MiB UTF-16 code units, exact vs +1 UTF-8 byte
  const prefix = '@@ -0,0 +1 @@\n+';
  const remBytes = MAX_BYTES - Buffer.byteLength(prefix, 'utf8');
  const euroCount = Math.floor(remBytes / 3);
  const padBytes = remBytes - euroCount * 3;
  const exactUtf8 = prefix + '€'.repeat(euroCount) + 'a'.repeat(padBytes);
  assert.equal(Buffer.byteLength(exactUtf8, 'utf8'), MAX_BYTES);
  assert.ok(exactUtf8.length < MAX_BYTES);
  assert.equal(parsePatch(exactUtf8).length, 1);

  assert.throws(() => parsePatch(exactUtf8 + 'a'), /1 MiB/);

  // 4-byte emoji surrogate pairs exceeding 1 MiB UTF-8
  const overEmoji = prefix + '🚀'.repeat(Math.ceil(MAX_BYTES / 4));
  assert.ok(overEmoji.length < MAX_BYTES);
  assert.ok(Buffer.byteLength(overEmoji, 'utf8') > MAX_BYTES);
  assert.throws(() => parsePatch(overEmoji), /1 MiB/);
});

test('enforces 2000 hunk bound and 30000 line bound without pathological loops or spreads', () => {
  const hunkChunk = '@@ -1 +1 @@\n-a\n+b\n';
  const exact2000 = hunkChunk.repeat(MAX_HUNKS);
  const parsed = parsePatch(exact2000);
  assert.equal(parsed.length, MAX_HUNKS);

  assert.throws(() => parsePatch(exact2000 + hunkChunk), /2000 hunks/);

  // Exact 30,000 lines (3 header lines + 29,997 hunk lines)
  const bodyCount = MAX_LINES - 3;
  const exact30000 =
    `--- a/lines.txt\n+++ b/lines.txt\n@@ -0,0 +1,${bodyCount} @@\n` + '+x\n'.repeat(bodyCount);
  const parsedLines = parsePatch(exact30000);
  assert.equal(parsedLines.length, 1);
  assert.equal(parsedLines[0].lines.length, bodyCount);

  const over30000 =
    `--- a/lines.txt\n+++ b/lines.txt\n@@ -0,0 +1,${bodyCount + 1} @@\n` +
    '+x\n'.repeat(bodyCount + 1);
  assert.throws(() => parsePatch(over30000), /30000 lines/);

  // Line-flood under 1 MiB rejected quickly without splitting entire string
  assert.throws(() => parsePatch('\n'.repeat(500_000) + '@@ -1 +1 @@\n-a\n+b\n'), /30000 lines/);

  // Very long quoted UTF-8 filename (no String.fromCharCode(...bytes) stack overflow)
  const longName = 'é'.repeat(40_000);
  const escaped = '\\303\\251'.repeat(40_000);
  const longQuotedPatch = `--- "a/${escaped}"\n+++ "b/${escaped}"\n@@ -1 +1 @@\n-a\n+b\n`;
  const longRes = parsePatch(longQuotedPatch);
  assert.equal(longRes[0].file, longName);

  // Pathological @ / digit sequences do not hang
  const start = Date.now();
  assert.throws(() => parsePatch('@'.repeat(100_000) + ' x\n'), /Combined diffs/);
  assert.throws(() => parsePatch('@@ -' + '1'.repeat(100_000) + 'x\n'), /Malformed hunk header/);
  assert.ok(Date.now() - start < 1000, 'pathological inputs should fail fast');
});

test('keeps line numbers within safe integers through the last line represented by a hunk', () => {
  const max = Number.MAX_SAFE_INTEGER;

  // Last represented line equals MAX_SAFE_INTEGER: valid.
  const singleAtMax = parsePatch(`@@ -${max},1 +${max},1 @@\n-old\n+new\n`);
  assert.equal(singleAtMax[0].oldStart, max);
  assert.equal(singleAtMax[0].newStart, max);

  const threeEndingAtMax = parsePatch(
    `@@ -${max - 2},3 +${max - 2},3 @@\n ctx1\n-old\n+new\n ctx2\n`
  );
  assert.equal(threeEndingAtMax[0].oldStart, max - 2);
  assert.equal(threeEndingAtMax[0].newStart, max - 2);

  const zeroCountAtMax = parsePatch(`@@ -${max},0 +1,1 @@\n+added\n`);
  assert.equal(zeroCountAtMax[0].oldStart, max);

  // Last represented line exceeds MAX_SAFE_INTEGER: rejected on either side.
  const overflowing = [
    ['old count 2 at MAX_SAFE_INTEGER', `@@ -${max},2 +1,1 @@\n-a\n-b\n+c\n`],
    ['new count 2 at MAX_SAFE_INTEGER', `@@ -1,1 +${max},2 @@\n-a\n+b\n+c\n`],
    ['both sides count 3 at MAX_SAFE_INTEGER', `@@ -${max},3 +${max},3 @@\n c1\n-old\n+new\n c2\n`],
    ['old count 3 at MAX_SAFE_INTEGER - 1', `@@ -${max - 1},3 +1,1 @@\n-a\n-b\n-c\n+d\n`],
    ['start at MAX_SAFE_INTEGER + 1', `@@ -${max + 1},1 +1,1 @@\n-a\n+b\n`],
  ];

  for (const [name, input] of overflowing) {
    assert.throws(() => parsePatch(input), /line number out of range/i, name);
  }
});

test('rejects multi-commit git log -p and format-patch streams with a helpful single-diff error', () => {
  const multiLog = [
    'commit 1111111111111111111111111111111111111111',
    'Author: QA <qa@example.invalid>',
    'Date:   Thu Jan 1 00:00:00 2026 +0000',
    '',
    '    First commit',
    '',
    'diff --git a/a.js b/a.js',
    '--- a/a.js',
    '+++ b/a.js',
    '@@ -1 +1 @@',
    '-1',
    '+2',
    '',
    'commit 2222222222222222222222222222222222222222',
    'Author: QA <qa@example.invalid>',
    'Date:   Thu Jan 2 00:00:00 2026 +0000',
    '',
    '    Second commit',
    '',
    'diff --git a/b.js b/b.js',
    '--- a/b.js',
    '+++ b/b.js',
    '@@ -1 +1 @@',
    '-3',
    '+4',
    '',
  ].join('\n');

  const multiAbbrevAfterBinary = [
    'commit abcdef1 (HEAD -> main)',
    'Author: QA <qa@example.invalid>',
    '',
    '    Binary commit',
    '',
    'diff --git a/icon.bin b/icon.bin',
    'GIT binary patch',
    'literal 4',
    'LcmZQzU|<0R0000',
    '',
    'commit 1234567',
    'Author: QA <qa@example.invalid>',
    '',
    'diff --git a/b.js b/b.js',
    '--- a/b.js',
    '+++ b/b.js',
    '@@ -1 +1 @@',
    '-3',
    '+4',
    '',
  ].join('\n');

  const multiFormatPatch = [
    'From 1111111111111111111111111111111111111111 Mon Sep 17 00:00:00 2001',
    'From: Dev <dev@example.com>',
    'Subject: [PATCH 1/2] First',
    '',
    '---',
    'diff --git a/a.js b/a.js',
    '--- a/a.js',
    '+++ b/a.js',
    '@@ -1 +1 @@',
    '-1',
    '+2',
    '-- ',
    '2.47.1',
    '',
    'From 2222222222222222222222222222222222222222 Mon Sep 17 00:00:00 2001',
    'From: Dev <dev@example.com>',
    'Subject: [PATCH 2/2] Second',
    '',
    '---',
    'diff --git a/b.js b/b.js',
    '--- a/b.js',
    '+++ b/b.js',
    '@@ -1 +1 @@',
    '-3',
    '+4',
    '-- ',
    '2.47.1',
    '',
  ].join('\n');

  for (const [name, input] of [
    ['git log -p', multiLog],
    ['abbreviated commit after binary patch', multiAbbrevAfterBinary],
    ['git format-patch --stdout', multiFormatPatch],
  ]) {
    assert.throws(
      () => parsePatch(input),
      (err) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /Multi-commit.*single/i);
        assert.ok(err.message.length < 100);
        return true;
      },
      name
    );
  }

  // Arbitrary malformed tails remain rejected as malformed, not multi-commit.
  assert.throws(
    () => parsePatch('--- a/f.js\n+++ b/f.js\n@@ -1 +1 @@\n-a\n+b\ncommit not-a-sha\n'),
    /Malformed patch/i
  );
  assert.throws(
    () => parsePatch('--- a/f.js\n+++ b/f.js\n@@ -1 +1 @@\n-a\n+b\n-- \n2.47.1\ngarbage\n'),
    /Malformed hunk/i
  );

  // Single commit quoting another commit SHA in its preamble remains valid.
  const singleQuotingSha = [
    'From 1111111111111111111111111111111111111111 Mon Sep 17 00:00:00 2001',
    'From: Dev <dev@example.com>',
    'Subject: [PATCH] Revert change',
    '',
    'This reverts',
    'commit 2222222222222222222222222222222222222222',
    '---',
    'diff --git a/a.js b/a.js',
    '--- a/a.js',
    '+++ b/a.js',
    '@@ -1 +1 @@',
    '-2',
    '+1',
    '',
  ].join('\n');
  assert.equal(parsePatch(singleQuotingSha).length, 1);
});

test('allows +++ commit message lines in git show/format-patch preamble before valid diff --git', () => {
  const gitShow = [
    'commit 1111111111111111111111111111111111111111',
    'Author: QA <qa@example.invalid>',
    '',
    '+++ note in commit message',
    '',
    'diff --git a/a.js b/a.js',
    '--- a/a.js',
    '+++ b/a.js',
    '@@ -1 +1 @@',
    '-1',
    '+2',
    '',
  ].join('\n');

  const formatPatch = [
    'From 1111111111111111111111111111111111111111 Mon Sep 17 00:00:00 2001',
    'From: Dev <dev@example.com>',
    'Subject: [PATCH] Notes',
    '',
    '+++ first bullet',
    '+++ second bullet',
    '---',
    ' a.js | 2 +-',
    ' 1 file changed, 1 insertion(+), 1 deletion(-)',
    '',
    'diff --git a/a.js b/a.js',
    '--- a/a.js',
    '+++ b/a.js',
    '@@ -1 +1 @@',
    '-1',
    '+2',
    '-- ',
    '2.47.1',
    '',
  ].join('\n');

  const h1 = parsePatch(gitShow);
  assert.equal(h1.length, 1);
  assert.equal(h1[0].file, 'a.js');
  assert.deepEqual(h1[0].lines, [
    { kind: 'del', text: '1' },
    { kind: 'add', text: '2' },
  ]);

  const h2 = parsePatch(formatPatch);
  assert.equal(h2.length, 1);
  assert.equal(h2[0].file, 'a.js');

  // Orphan +++ without commit preamble, without diff --git, or after diff --git stays rejected.
  const invalidCases = [
    [
      'orphan +++ before diff --git without commit preamble',
      '+++ b/f.js\ndiff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-1\n+2\n',
    ],
    [
      'commit preamble +++ without diff --git before hunk',
      'commit 1111111111111111111111111111111111111111\nAuthor: QA <qa@example.invalid>\n\n+++ b/f.js\n@@ -1 +1 @@\n-1\n+2\n',
    ],
    [
      'orphan +++ inside diff --git section after valid preamble +++',
      'commit 1111111111111111111111111111111111111111\nAuthor: QA <qa@example.invalid>\n\n+++ note\n\ndiff --git a/a.js b/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-1\n+2\n',
    ],
    [
      'commit preamble +++ before invalid diff --git missing headers',
      'commit 1111111111111111111111111111111111111111\nAuthor: QA <qa@example.invalid>\n\n+++ note\n\ndiff --git a/a.js b/a.js\n@@ -1 +1 @@\n-1\n+2\n',
    ],
  ];

  for (const [name, input] of invalidCases) {
    assert.throws(() => parsePatch(input), Error, name);
  }
});

test('gives actionable error on ANSI-colored diffs while preserving ANSI inside source lines', () => {
  const gitDiffColor = [
    '\x1b[1mdiff --git a/a.js b/a.js\x1b[m',
    '\x1b[1mindex 1111111..2222222 100644\x1b[m',
    '\x1b[1m--- a/a.js\x1b[m',
    '\x1b[1m+++ b/a.js\x1b[m',
    '\x1b[36m@@ -1 +1 @@\x1b[m',
    '\x1b[31m-old\x1b[m',
    '\x1b[32m+new\x1b[m',
    '',
  ].join('\n');

  const gitShowColorWithPlus = [
    '\x1b[33mcommit 1111111111111111111111111111111111111111\x1b[m',
    'Author: QA <qa@example.invalid>',
    '',
    '+++ note in commit message',
    '',
    '\x1b[1mdiff --git a/a.js b/a.js\x1b[m',
    '\x1b[1m--- a/a.js\x1b[m',
    '\x1b[1m+++ b/a.js\x1b[m',
    '\x1b[36m@@ -1 +1 @@\x1b[m',
    '\x1b[31m-1\x1b[m',
    '\x1b[32m+2\x1b[m',
    '',
  ].join('\n');

  const bodyOnlyColor = [
    'diff --git a/a.js b/a.js',
    '--- a/a.js',
    '+++ b/a.js',
    '@@ -1 +1 @@',
    '\x1b[38;2;255;0;0m-old\x1b[m',
    '\x1b[38;2;0;255;0m+new\x1b[m',
    '',
  ].join('\n');

  const hunkHeaderResetOnly = [
    '--- a/a.js',
    '+++ b/a.js',
    '@@ -1 +1 @@\x1b[m',
    '-old',
    '+new',
    '',
  ].join('\n');

  for (const [name, input] of [
    ['git diff --color=always', gitDiffColor],
    ['git show --color=always with +++ message', gitShowColorWithPlus],
    ['colored hunk body with plain headers', bodyOnlyColor],
    ['ANSI reset attached to hunk header', hunkHeaderResetOnly],
  ]) {
    assert.throws(
      () => parsePatch(input),
      (err) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /ANSI.*--no-color/i);
        assert.ok(err.message.length < 100);
        return true;
      },
      name
    );
  }

  // Literal ANSI escape codes inside uncolored diff content remain valid.
  const ansiInSource = [
    '--- a/term.js',
    '+++ b/term.js',
    '@@ -1 +1 @@',
    '-const red = "\x1b[31m";',
    '+const green = "\x1b[32m";',
    '',
  ].join('\n');
  const parsed = parsePatch(ansiInSource);
  assert.deepEqual(parsed[0].lines, [
    { kind: 'del', text: 'const red = "\x1b[31m";' },
    { kind: 'add', text: 'const green = "\x1b[32m";' },
  ]);

  // Plain colored non-diff log output still reports no displayable hunks.
  assert.throws(() => parsePatch('\x1b[31mERROR: build failed\x1b[0m\n'), /No displayable hunks/i);
});

test('patch.mjs stays browser-safe, dependency-free, and free of unsafe primitives', () => {
  const source = readFileSync(
    new URL('../skills/patchfilm/scripts/patch.mjs', import.meta.url),
    'utf8'
  );
  assert.equal(/\bimport\s/.test(source), false, 'should have zero imports');
  assert.equal(/\brequire\s*\(/.test(source), false);
  assert.equal(/\b(eval|Function|Buffer|process|window|document)\b/.test(source), false);
  assert.equal(/fromCharCode\s*\(\s*\.\.\./.test(source), false);
});
