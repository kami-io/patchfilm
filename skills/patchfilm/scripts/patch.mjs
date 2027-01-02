const MAX_INPUT_BYTES = 1024 * 1024;
const MAX_HUNKS = 2000;
const MAX_LINES = 30000;

const HUNK_HEADER_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?:[ \t](.*))?$/;
const SVN_SEPARATOR_RE = /^={3,}$/;
const GIT_COMMIT_HEADER_RE = /^commit [0-9a-f]{7,64}(?:[ \t].*)?$/;
const GIT_MBOX_HEADER_RE = /^From [0-9a-f]{7,64} /;
const LEADING_ANSI_SGR_RE = /^(?:\x1b\[[0-9:;]*m)+/;
const ANSI_SGR_RE = /\x1b\[[0-9:;]*m/;

const ANSI_COLOR_ERROR =
  'ANSI color codes are not supported. Re-run with --no-color (e.g. git diff --no-color).';
const MULTI_COMMIT_ERROR =
  'Multi-commit diffs are not supported. Pass a single diff or commit (e.g. git show).';

const GIT_EXTENDED_PREFIXES = [
  'old mode ',
  'new mode ',
  'deleted file mode ',
  'new file mode ',
  'copy from ',
  'copy to ',
  'rename from ',
  'rename to ',
  'similarity index ',
  'dissimilarity index ',
  'index ',
];

const utf8Decoder = new TextDecoder('utf-8');
const utf8Encoder = new TextEncoder();

function exceedsUtf8Limit(str, maxBytes) {
  if (str.length > maxBytes) return true;
  if (str.length * 3 <= maxBytes) return false;

  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < str.length) {
        const next = str.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          bytes += 4;
          i++;
        } else {
          bytes += 3;
        }
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
    if (bytes > maxBytes) return true;
  }
  return false;
}

function splitLinesBounded(text, maxLines) {
  const lines = [];
  let start = 0;
  const len = text.length;

  while (start < len) {
    if (lines.length >= maxLines) {
      throw new Error(`Patch exceeds the maximum of ${maxLines} lines.`);
    }
    const nl = text.indexOf('\n', start);
    if (nl === -1) {
      lines.push(text.slice(start));
      break;
    }
    const end = nl > start && text.charCodeAt(nl - 1) === 13 ? nl - 1 : nl;
    lines.push(text.slice(start, end));
    start = nl + 1;
  }

  return lines;
}

function isCombinedHunkHeader(line) {
  if (!line.startsWith('@@@')) return false;
  let i = 3;
  while (i < line.length && line.charCodeAt(i) === 64) {
    i++;
  }
  return i === line.length || line.charCodeAt(i) === 32 || line.charCodeAt(i) === 9;
}

function isGitExtendedHeader(line) {
  for (let i = 0; i < GIT_EXTENDED_PREFIXES.length; i++) {
    if (line.startsWith(GIT_EXTENDED_PREFIXES[i])) return true;
  }
  return false;
}

function isBinaryNotice(line) {
  return (
    (line.startsWith('Binary files ') || line.startsWith('Files ')) &&
    line.endsWith(' differ')
  );
}

function isPlainSectionStart(line) {
  return (
    line.startsWith('diff -') ||
    line.startsWith('Index: ') ||
    line.startsWith('Only in ') ||
    isBinaryNotice(line)
  );
}

function stripLeadingAnsi(line) {
  if (line.length < 3 || line.charCodeAt(0) !== 0x1b || line.charCodeAt(1) !== 0x5b) {
    return null;
  }
  const match = LEADING_ANSI_SGR_RE.exec(line);
  return match ? line.slice(match[0].length) : null;
}

function isAnsiColoredDiffHeader(line) {
  const stripped = stripLeadingAnsi(line);
  if (stripped === null) return false;
  return (
    stripped.startsWith('diff -') ||
    stripped.startsWith('--- ') ||
    stripped.startsWith('+++ ') ||
    stripped.startsWith('@@')
  );
}

function isCommitStart(line) {
  return GIT_COMMIT_HEADER_RE.test(line) || GIT_MBOX_HEADER_RE.test(line);
}

function isCommitPreambleHeader(line) {
  return (
    isCommitStart(line) ||
    line.startsWith('From: ') ||
    line.startsWith('Author: ') ||
    line.startsWith('Subject: ')
  );
}

function findPreambleGitDiffIndex(lines, fromIndex) {
  for (let j = fromIndex; j < lines.length; j++) {
    const candidate = lines[j];
    if (isAnsiColoredDiffHeader(candidate)) {
      throw new Error(ANSI_COLOR_ERROR);
    }
    if (candidate.startsWith('diff --git ')) {
      const rest = candidate.slice(11).trim();
      return rest.includes(' ') || rest.includes('\t') ? j : -1;
    }
    if (candidate.startsWith('@@')) return -1;
    if (
      candidate.startsWith('--- ') &&
      j + 1 < lines.length &&
      lines[j + 1].startsWith('+++ ')
    ) {
      return -1;
    }
  }
  return -1;
}

// Classify a git format-patch "-- " trailer as end-of-patch, start of another commit, or neither.
function classifyFormatPatchTrailer(lines, index) {
  if (lines[index] !== '-- ') return 'none';
  let j = index + 1;
  if (j >= lines.length) return 'none';

  const sig = lines[j];
  if (
    sig.length === 0 ||
    sig[0] === '+' ||
    sig[0] === '-' ||
    sig[0] === ' ' ||
    sig.startsWith('@@') ||
    sig.startsWith('diff ')
  ) {
    return 'none';
  }

  j++;
  while (j < lines.length && lines[j] === '') {
    j++;
  }
  if (j === lines.length) return 'end';
  return isCommitStart(lines[j]) ? 'multi-commit' : 'none';
}

function unquoteGitPath(rest) {
  const bytes = [];
  let i = 1;

  while (i < rest.length) {
    const ch = rest[i];
    if (ch === '"') {
      const after = rest.slice(i + 1);
      if (after.length > 0 && after[0] !== '\t' && after.trim().length > 0) {
        throw new Error('Malformed quoted filename in patch header.');
      }
      const path = utf8Decoder.decode(new Uint8Array(bytes));
      if (path.length === 0) {
        throw new Error('Missing filename in patch header.');
      }
      return { path, quoted: true, rawToken: rest.slice(0, i + 1) };
    }

    if (ch === '\\') {
      i++;
      if (i >= rest.length) {
        throw new Error('Unterminated quoted filename in patch header.');
      }
      const esc = rest[i];
      switch (esc) {
        case 'a': bytes.push(0x07); break;
        case 'b': bytes.push(0x08); break;
        case 'f': bytes.push(0x0c); break;
        case 'n': bytes.push(0x0a); break;
        case 'r': bytes.push(0x0d); break;
        case 't': bytes.push(0x09); break;
        case 'v': bytes.push(0x0b); break;
        case '\\': bytes.push(0x5c); break;
        case '"': bytes.push(0x22); break;
        default: {
          const d0 = rest.charCodeAt(i) - 48;
          const d1 = i + 1 < rest.length ? rest.charCodeAt(i + 1) - 48 : -1;
          const d2 = i + 2 < rest.length ? rest.charCodeAt(i + 2) - 48 : -1;
          if (d0 >= 0 && d0 <= 3 && d1 >= 0 && d1 <= 7 && d2 >= 0 && d2 <= 7) {
            bytes.push((d0 << 6) | (d1 << 3) | d2);
            i += 2;
          } else {
            throw new Error('Malformed escape sequence in quoted filename.');
          }
          break;
        }
      }
      i++;
      continue;
    }

    const code = rest.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else {
      let piece = ch;
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < rest.length) {
        const next = rest.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          piece = rest.slice(i, i + 2);
          i++;
        }
      }
      const encoded = utf8Encoder.encode(piece);
      for (let j = 0; j < encoded.length; j++) {
        bytes.push(encoded[j]);
      }
    }
    i++;
  }

  throw new Error('Unterminated quoted filename in patch header.');
}

function parseHeaderPath(rest) {
  if (rest.length === 0) {
    throw new Error('Missing filename in patch header.');
  }
  if (rest[0] === '"') {
    return unquoteGitPath(rest);
  }
  const tabIdx = rest.indexOf('\t');
  const path = tabIdx === -1 ? rest : rest.slice(0, tabIdx);
  if (path.trim().length === 0) {
    throw new Error('Missing filename in patch header.');
  }
  return { path, quoted: false, rawToken: path };
}

// With diff.mnemonicPrefix, Git writes c/ (commit), i/ (index) and w/ (working tree) instead of a/ and b/.
// Real directories can have these names too, so the "diff --git" line has to show two different prefixes.
function hasMnemonicPrefixes(oldInfo, newInfo, gitDiffLine, renameTo) {
  const newIsNull = newInfo.path === '/dev/null';
  const token = (newIsNull ? oldInfo : newInfo).rawToken;
  const withPrefix = (prefix) => token.replace(/^("?)[ciw]\//, `$1${prefix}`);

  // An added or deleted file shows only one name, so try each prefix for the other one.
  const others =
    newIsNull || oldInfo.path === '/dev/null'
      ? ['c/', 'i/', 'w/'].map(withPrefix)
      : [oldInfo.rawToken];

  return others.some((other) => {
    const prefix = /^"?([ciw]\/)./.exec(other)?.[1];
    if (!prefix || !/^"?[ciw]\/./.test(token) || withPrefix(prefix) === token) return false;
    // Without prefixes, two names differ only after a rename or copy. That header has the real name.
    if (renameTo === null ? withPrefix(prefix) !== other : withPrefix('') !== renameTo) return false;
    return gitDiffLine === `diff --git ${newIsNull ? `${token} ${other}` : `${other} ${token}`}`;
  });
}

function resolveDisplayPath(oldInfo, newInfo, gitDiffLine, renameTo = null) {
  const oldIsNull = oldInfo.path === '/dev/null';
  const newIsNull = newInfo.path === '/dev/null';

  if (oldIsNull && newIsNull) {
    throw new Error('Malformed file header: both paths are /dev/null.');
  }

  if (hasMnemonicPrefixes(oldInfo, newInfo, gitDiffLine, renameTo)) {
    return { file: (newIsNull ? oldInfo : newInfo).path.slice(2), oldIsNull, newIsNull };
  }

  if (newIsNull) {
    let file = oldInfo.path;
    if (file.startsWith('a/') && file.length > 2) {
      const noPrefixGit =
        gitDiffLine !== null &&
        gitDiffLine === `diff --git ${oldInfo.rawToken} ${oldInfo.rawToken}`;
      if (!noPrefixGit) {
        file = file.slice(2);
      }
    }
    return { file, oldIsNull: false, newIsNull: true };
  }

  if (oldIsNull) {
    let file = newInfo.path;
    if (file.startsWith('b/') && file.length > 2) {
      const noPrefixGit =
        gitDiffLine !== null &&
        gitDiffLine === `diff --git ${newInfo.rawToken} ${newInfo.rawToken}`;
      if (!noPrefixGit) {
        file = file.slice(2);
      }
    }
    return { file, oldIsNull: true, newIsNull: false };
  }

  let file = newInfo.path;
  if (
    oldInfo.path.startsWith('a/') &&
    oldInfo.path.length > 2 &&
    newInfo.path.startsWith('b/') &&
    newInfo.path.length > 2
  ) {
    file = newInfo.path.slice(2);
  }
  return { file, oldIsNull: false, newIsNull: false };
}

function parseHunkHeader(line) {
  const match = HUNK_HEADER_RE.exec(line);
  if (!match) {
    if (ANSI_SGR_RE.test(line)) {
      throw new Error(ANSI_COLOR_ERROR);
    }
    throw new Error('Malformed hunk header.');
  }

  const oldStart = Number(match[1]);
  const oldCount = match[2] === undefined ? 1 : Number(match[2]);
  const newStart = Number(match[3]);
  const newCount = match[4] === undefined ? 1 : Number(match[4]);

  // Ensure start, count, and the last line represented by the hunk stay safe integers.
  if (
    !Number.isSafeInteger(oldStart) ||
    !Number.isSafeInteger(oldCount) ||
    !Number.isSafeInteger(newStart) ||
    !Number.isSafeInteger(newCount) ||
    (oldCount > 0 && oldStart > Number.MAX_SAFE_INTEGER - (oldCount - 1)) ||
    (newCount > 0 && newStart > Number.MAX_SAFE_INTEGER - (newCount - 1))
  ) {
    throw new Error('Malformed hunk header: line number out of range.');
  }

  if (oldCount === 0 && newCount === 0) {
    throw new Error('Malformed hunk header: empty hunk range.');
  }
  if ((oldCount > 0 && oldStart === 0) || (newCount > 0 && newStart === 0)) {
    throw new Error('Malformed hunk header: invalid line start.');
  }

  const label = match[5] === undefined ? '' : match[5].trim();
  return { oldStart, oldCount, newStart, newCount, label };
}

function parseHunkBody(lines, startIndex, oldCount, newCount) {
  const remaining = lines.length - startIndex;
  if (oldCount > remaining || newCount > remaining) {
    throw new Error('Truncated hunk: unexpected end of patch.');
  }

  const hunkLines = [];
  let oldSeen = 0;
  let newSeen = 0;
  let lastKind = null;
  let oldEof = false;
  let newEof = false;
  let justSawNoNewline = false;
  let i = startIndex;

  while (oldSeen < oldCount || newSeen < newCount) {
    if (i >= lines.length) {
      throw new Error('Truncated hunk: unexpected end of patch.');
    }

    const raw = lines[i];
    if (raw.length === 0) {
      if (oldSeen >= oldCount || newSeen >= newCount || oldEof || newEof) {
        throw new Error('Malformed hunk: unexpected empty line.');
      }
      oldSeen++;
      newSeen++;
      hunkLines.push({ kind: 'ctx', text: '' });
      lastKind = 'ctx';
      justSawNoNewline = false;
      i++;
      continue;
    }

    const prefix = raw[0];
    if (prefix === ' ') {
      if (oldSeen >= oldCount || newSeen >= newCount || oldEof || newEof) {
        throw new Error('Malformed hunk: context line exceeds hunk range.');
      }
      oldSeen++;
      newSeen++;
      hunkLines.push({ kind: 'ctx', text: raw.slice(1) });
      lastKind = 'ctx';
      justSawNoNewline = false;
      i++;
    } else if (prefix === '-') {
      if (oldSeen >= oldCount || oldEof) {
        throw new Error('Malformed hunk: deletion exceeds hunk range.');
      }
      oldSeen++;
      hunkLines.push({ kind: 'del', text: raw.slice(1) });
      lastKind = 'del';
      justSawNoNewline = false;
      i++;
    } else if (prefix === '+') {
      if (newSeen >= newCount || newEof) {
        throw new Error('Malformed hunk: addition exceeds hunk range.');
      }
      newSeen++;
      hunkLines.push({ kind: 'add', text: raw.slice(1) });
      lastKind = 'add';
      justSawNoNewline = false;
      i++;
    } else if (prefix === '\\') {
      if (raw.length <= 2 || raw[1] !== ' ' || lastKind === null || justSawNoNewline) {
        throw new Error('Malformed hunk: invalid no-newline marker.');
      }
      if (lastKind === 'del') {
        if (oldEof || oldSeen < oldCount) {
          throw new Error('Malformed hunk: invalid no-newline marker.');
        }
        oldEof = true;
      } else if (lastKind === 'add') {
        if (newEof || newSeen < newCount) {
          throw new Error('Malformed hunk: invalid no-newline marker.');
        }
        newEof = true;
      } else {
        throw new Error('Malformed hunk: invalid no-newline marker.');
      }
      hunkLines[hunkLines.length - 1].noNewline = true;
      justSawNoNewline = true;
      i++;
    } else {
      const stripped = stripLeadingAnsi(raw);
      if (
        stripped !== null &&
        (stripped.length === 0 ||
          stripped[0] === ' ' ||
          stripped[0] === '-' ||
          stripped[0] === '+' ||
          stripped[0] === '\\')
      ) {
        throw new Error(ANSI_COLOR_ERROR);
      }
      throw new Error('Malformed or truncated hunk.');
    }
  }

  if (i < lines.length && lines[i][0] === '\\') {
    const marker = lines[i];
    if (marker.length <= 2 || marker[1] !== ' ' || lastKind === null || justSawNoNewline) {
      throw new Error('Malformed hunk: invalid no-newline marker.');
    }
    if (
      (lastKind === 'del' && oldEof) ||
      (lastKind === 'add' && newEof) ||
      (lastKind === 'ctx' && (oldEof || newEof))
    ) {
      throw new Error('Malformed hunk: duplicate no-newline marker.');
    }
    hunkLines[hunkLines.length - 1].noNewline = true;
    i++;
  }

  return { hunkLines, nextIndex: i };
}

function parsePatchInternal(text, collectMeta = false) {
  if (typeof text !== 'string') {
    throw new TypeError('Patch input must be a string.');
  }
  if (exceedsUtf8Limit(text, MAX_INPUT_BYTES)) {
    throw new Error('Patch exceeds the 1 MiB UTF-8 size limit.');
  }

  const normalized = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (normalized.trim().length === 0) {
    throw new Error('Patch is empty.');
  }

  const lines = splitLinesBounded(normalized, MAX_LINES);
  const hunks = [];
  const meta = collectMeta ? [] : null;

  let mode = 'preamble';
  let inCommitPreamble = false;
  let preambleGitDiffIndex;
  let currentFile = null;
  let currentHeaderStart = -1;
  let currentHeaderClean = false;
  let currentGitDiffLine = null;
  let currentRenameTo = null;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (isAnsiColoredDiffHeader(line)) {
      throw new Error(ANSI_COLOR_ERROR);
    }

    if (mode !== 'preamble' && isCommitStart(line)) {
      throw new Error(MULTI_COMMIT_ERROR);
    }

    if (line.startsWith('diff --cc ') || line.startsWith('diff --combined ')) {
      throw new Error('Combined diffs are not supported.');
    }

    if (mode === 'binary-patch') {
      if (line.startsWith('diff --git ')) {
        mode = 'section-header';
        currentFile = null;
        currentGitDiffLine = line;
        currentRenameTo = null;
        i++;
        continue;
      }
      if (line.startsWith('--- ') && i + 1 < lines.length && lines[i + 1].startsWith('+++ ')) {
        const oldRest = line.slice(4);
        const newRest = lines[i + 1].slice(4);
        const oldInfo = parseHeaderPath(oldRest);
        const newInfo = parseHeaderPath(newRest);
        currentFile = resolveDisplayPath(oldInfo, newInfo, null);
        if (collectMeta) {
          currentHeaderStart = i;
          currentHeaderClean = isCleanFileHeader(oldRest, newRest, oldInfo, newInfo, currentFile);
        }
        currentGitDiffLine = null;
        mode = 'file-ready';
        i += 2;
        continue;
      }
      if (isPlainSectionStart(line)) {
        mode = 'section-header';
        currentFile = null;
        currentGitDiffLine = null;
        i++;
        continue;
      }
      i++;
      continue;
    }

    if (isCombinedHunkHeader(line)) {
      throw new Error('Combined diffs are not supported.');
    }

    if (line.startsWith('diff --git ')) {
      mode = 'section-header';
      currentFile = null;
      currentGitDiffLine = line;
      currentRenameTo = null;
      i++;
      continue;
    }

    if (isPlainSectionStart(line)) {
      if (mode === 'preamble' && !isBinaryNotice(line)) {
        const next = i + 1 < lines.length ? lines[i + 1] : '';
        const isSectionTransition =
          next.startsWith('--- ') ||
          next.startsWith('@@') ||
          (line.startsWith('Index: ') && SVN_SEPARATOR_RE.test(next));
        if (!isSectionTransition) {
          i++;
          continue;
        }
      }
      mode = 'section-header';
      currentFile = null;
      currentGitDiffLine = null;
      i++;
      continue;
    }

    if (mode === 'section-header') {
      if (line === 'GIT binary patch') {
        mode = 'binary-patch';
        currentFile = null;
        currentGitDiffLine = null;
        i++;
        continue;
      }
      if (isGitExtendedHeader(line) || SVN_SEPARATOR_RE.test(line)) {
        currentRenameTo = /^(?:rename|copy) to (.+)$/.exec(line)?.[1] ?? currentRenameTo;
        i++;
        continue;
      }
    }

    if (line.startsWith('--- ')) {
      if (i + 1 < lines.length && lines[i + 1].startsWith('+++ ')) {
        const oldRest = line.slice(4);
        const newRest = lines[i + 1].slice(4);
        const oldInfo = parseHeaderPath(oldRest);
        const newInfo = parseHeaderPath(newRest);
        currentFile = resolveDisplayPath(oldInfo, newInfo, currentGitDiffLine, currentRenameTo);
        if (collectMeta) {
          currentHeaderStart = i;
          currentHeaderClean = isCleanFileHeader(oldRest, newRest, oldInfo, newInfo, currentFile);
        }
        currentGitDiffLine = null;
        mode = 'file-ready';
        i += 2;
        continue;
      }
      if (mode !== 'preamble' || (i + 1 < lines.length && lines[i + 1].startsWith('@@'))) {
        throw new Error('Malformed file header: missing +++ line.');
      }
      i++;
      continue;
    }

    if (line.startsWith('+++ ')) {
      if (mode === 'preamble' && inCommitPreamble) {
        if (preambleGitDiffIndex === undefined) {
          preambleGitDiffIndex = findPreambleGitDiffIndex(lines, i + 1);
        }
        if (preambleGitDiffIndex > i) {
          i++;
          continue;
        }
      }
      throw new Error('Malformed file header: unexpected +++ line without --- line.');
    }

    if (line.startsWith('@@')) {
      if (mode === 'section-header') {
        throw new Error('Malformed patch: hunk missing ---/+++ file header.');
      }
      const header = parseHunkHeader(line);
      if (hunks.length >= MAX_HUNKS) {
        throw new Error(`Patch exceeds the maximum of ${MAX_HUNKS} hunks.`);
      }
      if (currentFile !== null) {
        if (currentFile.oldIsNull && (header.oldCount > 0 || header.oldStart !== 0)) {
          throw new Error('Malformed hunk: new file cannot have old lines.');
        }
        if (currentFile.newIsNull && (header.newCount > 0 || header.newStart !== 0)) {
          throw new Error('Malformed hunk: deleted file cannot have new lines.');
        }
      }

      const { hunkLines, nextIndex } = parseHunkBody(
        lines,
        i + 1,
        header.oldCount,
        header.newCount
      );

      hunks.push({
        file: currentFile === null ? '' : currentFile.file,
        oldStart: header.oldStart,
        newStart: header.newStart,
        label: header.label,
        lines: hunkLines,
      });
      if (collectMeta) {
        meta.push({
          hasHeader: currentFile !== null,
          oldIsNull: currentFile === null ? false : currentFile.oldIsNull,
          newIsNull: currentFile === null ? false : currentFile.newIsNull,
          headerStart: currentFile === null ? -1 : currentHeaderStart,
          headerClean: currentFile === null ? true : currentHeaderClean,
          hunkStart: i,
          hunkEnd: nextIndex,
        });
      }

      mode = 'file-ready';
      i = nextIndex;
      continue;
    }

    if (line === '') {
      i++;
      continue;
    }

    if (mode !== 'preamble') {
      const trailer = classifyFormatPatchTrailer(lines, i);
      if (trailer === 'end') {
        break;
      }
      if (trailer === 'multi-commit') {
        throw new Error(MULTI_COMMIT_ERROR);
      }
    }

    if (mode === 'preamble') {
      if (!inCommitPreamble && isCommitPreambleHeader(line)) {
        inCommitPreamble = true;
      }
      i++;
      continue;
    }

    const stripped = stripLeadingAnsi(line);
    if (
      stripped !== null &&
      (stripped.length === 0 ||
        stripped[0] === '+' ||
        stripped[0] === '-' ||
        stripped[0] === ' ' ||
        stripped[0] === '\\' ||
        isGitExtendedHeader(stripped))
    ) {
      throw new Error(ANSI_COLOR_ERROR);
    }

    const first = line[0];
    if (first === '+' || first === '-' || first === ' ' || first === '\\') {
      throw new Error('Malformed hunk: unexpected line outside hunk range.');
    }
    throw new Error('Malformed patch: unexpected line outside hunk.');
  }

  if (hunks.length === 0) {
    throw new Error('No displayable hunks found in patch.');
  }

  return { hunks, meta, lines };
}

const GIT_ESCAPES = { 7: 'a', 8: 'b', 9: 't', 10: 'n', 11: 'v', 12: 'f', 13: 'r', 34: '"', 92: '\\' };

function isCleanFileHeader(oldRest, newRest, oldInfo, newInfo, resolved) {
  if (oldRest.slice(oldInfo.rawToken.length).trim() || newRest.slice(newInfo.rawToken.length).trim()) {
    return false;
  }
  if (resolved.oldIsNull || resolved.newIsNull) return true;
  if (
    oldInfo.path.startsWith('a/') &&
    oldInfo.path.length > 2 &&
    newInfo.path.startsWith('b/') &&
    newInfo.path.length > 2
  ) {
    return oldInfo.path.slice(2) === resolved.file;
  }
  return oldInfo.path === newInfo.path;
}

function isMinimalSingleHunk(lines, meta) {
  if (meta.length !== 1) return false;
  const info = meta[0];
  if (info.hasHeader && !info.headerClean) return false;
  for (let k = 0; k < lines.length; k++) {
    if (k >= info.hunkStart && k < info.hunkEnd) continue;
    if (info.hasHeader && k >= info.headerStart && k < info.headerStart + 2) continue;
    if (lines[k] !== '') return false;
  }
  return true;
}

function formatHeaderPath(prefix, file) {
  const full = prefix + file;
  if (!/[\x00-\x1f\x7f"\\]| $/.test(full)) return full;
  let out = '"';
  for (let i = 0; i < full.length; i++) {
    const code = full.charCodeAt(i);
    if (GIT_ESCAPES[code]) out += '\\' + GIT_ESCAPES[code];
    else if (code < 0x20 || code === 0x7f) out += '\\' + code.toString(8).padStart(3, '0');
    else out += full[i];
  }
  return out + '"';
}

function formatHunkPatch(hunk, info) {
  const out = [];
  if (info.hasHeader) {
    out.push(`--- ${info.oldIsNull ? '/dev/null' : formatHeaderPath('a/', hunk.file)}`);
    out.push(`+++ ${info.newIsNull ? '/dev/null' : formatHeaderPath('b/', hunk.file)}`);
  }
  let oldCount = 0;
  let newCount = 0;
  for (let i = 0; i < hunk.lines.length; i++) {
    if (hunk.lines[i].kind !== 'add') oldCount++;
    if (hunk.lines[i].kind !== 'del') newCount++;
  }
  const range = (s, c) => (c === 1 ? String(s) : `${s},${c}`);
  const head = `@@ -${range(hunk.oldStart, oldCount)} +${range(hunk.newStart, newCount)} @@`;
  out.push(hunk.label ? `${head} ${hunk.label}` : head);
  for (let i = 0; i < hunk.lines.length; i++) {
    const row = hunk.lines[i];
    out.push((row.kind === 'add' ? '+' : row.kind === 'del' ? '-' : ' ') + row.text);
    if (row.noNewline) out.push('\\ No newline at end of file');
  }
  for (let i = 0; i < out.length - 1; i++) {
    if (out[i].endsWith('\r')) out[i] += '\r';
  }
  return out.join('\n');
}

export function parsePatch(text) {
  return parsePatchInternal(text, false).hunks;
}

export function extractHunkPatch(text, hunkNumber = 1) {
  const { hunks, meta, lines } = parsePatchInternal(text, true);
  if (!Number.isInteger(hunkNumber) || hunkNumber < 1 || hunkNumber > hunks.length) {
    throw new RangeError(`Hunk must be a whole number from 1 to ${hunks.length}.`);
  }
  const patch = formatHunkPatch(hunks[hunkNumber - 1], meta[hunkNumber - 1]);
  if (exceedsUtf8Limit(patch, MAX_INPUT_BYTES)) {
    throw new Error('Focused hunk exceeds the 1 MiB UTF-8 size limit.');
  }
  return { patch, trimmed: !isMinimalSingleHunk(lines, meta) };
}
