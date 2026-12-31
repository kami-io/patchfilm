import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createGif } from '../app/gif.mjs';

/**
 * Independent strict GIF89a parser + LZW decoder + compositor for unit verification.
 */
function parseAndDecodeGif(bytes) {
  assert.ok(bytes instanceof Uint8Array, 'output must be Uint8Array');
  assert.ok(bytes.length >= 14, 'GIF too short');

  const sig = String.fromCharCode(...bytes.subarray(0, 6));
  assert.equal(sig, 'GIF89a', 'header signature must be GIF89a');

  const readU16 = (pos) => bytes[pos] | (bytes[pos + 1] << 8);

  const width = readU16(6);
  const height = readU16(8);
  const lsdPacked = bytes[10];
  const hasGct = (lsdPacked & 0x80) !== 0;
  const gctSize = hasGct ? 1 << ((lsdPacked & 0x07) + 1) : 0;
  const bgIndex = bytes[11];
  const aspect = bytes[12];

  let pos = 13;
  let gct = null;
  if (hasGct) {
    assert.ok(pos + gctSize * 3 <= bytes.length, 'truncated GCT');
    gct = bytes.subarray(pos, pos + gctSize * 3);
    pos += gctSize * 3;
  }

  let loopCount = null;
  const frames = [];
  const canvas = new Uint8Array(width * height * 3);
  let pendingGce = null;
  let sawTrailer = false;

  while (pos < bytes.length) {
    const intro = bytes[pos++];
    if (intro === 0x3b) {
      sawTrailer = true;
      break;
    }
    if (intro === 0x21) {
      const label = bytes[pos++];
      if (label === 0xf9) {
        const blockSize = bytes[pos++];
        assert.equal(blockSize, 4, 'GCE block size must be 4');
        const packed = bytes[pos++];
        const delayCs = readU16(pos);
        pos += 2;
        const transparentIndex = bytes[pos++];
        const term = bytes[pos++];
        assert.equal(term, 0, 'GCE must end with 0x00 terminator');
        pendingGce = {
          disposal: (packed >>> 2) & 0x07,
          userInput: (packed & 0x02) !== 0,
          hasTransparency: (packed & 0x01) !== 0,
          delayCs,
          transparentIndex,
        };
      } else if (label === 0xff) {
        const blockSize = bytes[pos++];
        assert.equal(blockSize, 11, 'App extension header must be 11 bytes');
        const appId = String.fromCharCode(...bytes.subarray(pos, pos + 11));
        pos += 11;
        const subBlocks = [];
        while (true) {
          const subLen = bytes[pos++];
          if (subLen === 0) break;
          subBlocks.push(bytes.subarray(pos, pos + subLen));
          pos += subLen;
        }
        if (appId === 'NETSCAPE2.0') {
          assert.equal(subBlocks.length, 1);
          assert.equal(subBlocks[0].length, 3);
          assert.equal(subBlocks[0][0], 1);
          loopCount = subBlocks[0][1] | (subBlocks[0][2] << 8);
        }
      } else {
        // Skip any other extension cleanly.
        while (true) {
          const subLen = bytes[pos++];
          if (subLen === 0) break;
          pos += subLen;
        }
      }
    } else if (intro === 0x2c) {
      const left = readU16(pos);
      const top = readU16(pos + 2);
      const subW = readU16(pos + 4);
      const subH = readU16(pos + 6);
      const imgPacked = bytes[pos + 8];
      pos += 9;

      assert.ok(left + subW <= width && top + subH <= height, 'sub-rect out of bounds');
      const hasLct = (imgPacked & 0x80) !== 0;
      const interlaced = (imgPacked & 0x40) !== 0;
      assert.equal(interlaced, false, 'unexpected interlace');
      const lctSize = hasLct ? 1 << ((imgPacked & 0x07) + 1) : 0;

      let palette = gct;
      if (hasLct) {
        assert.ok(pos + lctSize * 3 <= bytes.length, 'truncated LCT');
        palette = bytes.subarray(pos, pos + lctSize * 3);
        pos += lctSize * 3;
      }
      assert.ok(palette, 'frame missing color table');

      const minCodeSize = bytes[pos++];
      assert.ok(minCodeSize >= 2 && minCodeSize <= 8, `invalid minCodeSize ${minCodeSize}`);

      const subBlockLengths = [];
      let totalLzwBytes = 0;
      let scanPos = pos;
      while (true) {
        assert.ok(scanPos < bytes.length, 'truncated LZW sub-blocks');
        const subLen = bytes[scanPos++];
        if (subLen === 0) break;
        subBlockLengths.push(subLen);
        totalLzwBytes += subLen;
        scanPos += subLen;
      }

      const lzwData = new Uint8Array(totalLzwBytes);
      let dst = 0;
      while (true) {
        const subLen = bytes[pos++];
        if (subLen === 0) break;
        lzwData.set(bytes.subarray(pos, pos + subLen), dst);
        dst += subLen;
        pos += subLen;
      }

      const { indices, clearCount } = decodeLzwStrict(lzwData, minCodeSize, subW * subH);
      assert.equal(indices.length, subW * subH, 'decoded pixel count mismatch');

      const gce = pendingGce ?? {
        disposal: 0,
        hasTransparency: false,
        delayCs: 0,
        transparentIndex: 0,
      };
      pendingGce = null;

      // Composite onto persistent canvas (all frames use disposal method 1).
      let idxPos = 0;
      for (let y = 0; y < subH; y++) {
        let cOff = ((top + y) * width + left) * 3;
        for (let x = 0; x < subW; x++, idxPos++, cOff += 3) {
          const ci = indices[idxPos];
          assert.ok(ci * 3 + 2 < palette.length, `palette index ${ci} out of range`);
          if (gce.hasTransparency && ci === gce.transparentIndex) continue;
          canvas[cOff] = palette[ci * 3];
          canvas[cOff + 1] = palette[ci * 3 + 1];
          canvas[cOff + 2] = palette[ci * 3 + 2];
        }
      }

      frames.push({
        left,
        top,
        width: subW,
        height: subH,
        hasLct,
        lctSize,
        minCodeSize,
        subBlockLengths,
        clearCount,
        gce,
        rgb: canvas.slice(),
      });
    } else {
      assert.fail(`Unexpected GIF block introducer 0x${intro.toString(16)} at offset ${pos - 1}`);
    }
  }

  assert.equal(sawTrailer, true, 'GIF must end with 0x3B trailer');
  assert.equal(pos, bytes.length, 'no trailing bytes allowed after 0x3B trailer');

  return { width, height, hasGct, gctSize, bgIndex, aspect, loopCount, frames };
}

function decodeLzwStrict(data, minCodeSize, expectedPixels) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = clearCode + 2;

  const prefix = new Int32Array(4096);
  const suffix = new Uint8Array(4096);
  const stack = new Uint8Array(4096);

  const out = new Uint8Array(expectedPixels);
  let outPos = 0;
  let bitPos = 0;
  const totalBits = data.length * 8;

  const readCode = () => {
    assert.ok(bitPos + codeSize <= totalBits, `LZW bitstream truncated at bit ${bitPos}/${totalBits}`);
    let val = 0;
    for (let i = 0; i < codeSize; i++) {
      const bp = bitPos + i;
      const bit = (data[bp >>> 3] >>> (bp & 7)) & 1;
      val |= bit << i;
    }
    bitPos += codeSize;
    return val;
  };

  let prevCode = -1;
  let firstChar = 0;
  let clearCount = 0;
  let sawEoi = false;

  while (bitPos + codeSize <= totalBits) {
    const code = readCode();
    if (code === clearCode) {
      clearCount++;
      codeSize = minCodeSize + 1;
      nextCode = clearCode + 2;
      prevCode = -1;
      continue;
    }
    if (code === eoiCode) {
      sawEoi = true;
      break;
    }

    let cur = code;
    let sp = 0;
    if (cur === nextCode) {
      assert.ok(prevCode !== -1, 'KwKwK with no previous code');
      stack[sp++] = firstChar;
      cur = prevCode;
    } else {
      assert.ok(cur < nextCode, `invalid LZW code ${cur} >= nextCode ${nextCode}`);
    }

    while (cur >= clearCode) {
      stack[sp++] = suffix[cur];
      cur = prefix[cur];
      assert.ok(sp < 4096, 'LZW dictionary cycle');
    }
    firstChar = cur;
    stack[sp++] = cur;

    while (sp > 0) {
      assert.ok(outPos < expectedPixels, 'LZW decoded more pixels than expected');
      out[outPos++] = stack[--sp];
    }

    if (prevCode !== -1 && nextCode < 4096) {
      prefix[nextCode] = prevCode;
      suffix[nextCode] = firstChar;
      nextCode++;
      if (nextCode === (1 << codeSize) && codeSize < 12) {
        codeSize++;
      }
    }
    prevCode = code;
  }

  assert.equal(sawEoi, true, 'LZW stream missing EOI code');
  assert.equal(outPos, expectedPixels, `LZW decoded ${outPos} pixels, expected ${expectedPixels}`);
  // Remaining padding bits in final byte must be zero and < 8 bits.
  assert.ok(totalBits - bitPos < 8, `excess trailing bits after EOI: ${totalBits - bitPos}`);
  return { indices: out, clearCount };
}

function makeSolid(width, height, r, g, b, a = 255, Ctor = Uint8ClampedArray) {
  const buf = new Ctor(width * height * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = r;
    buf[i + 1] = g;
    buf[i + 2] = b;
    buf[i + 3] = a;
  }
  return buf;
}

function fillRect(buf, width, x0, y0, rw, rh, r, g, b) {
  for (let y = y0; y < y0 + rh; y++) {
    for (let x = x0; x < x0 + rw; x++) {
      const o = (y * width + x) * 4;
      buf[o] = r;
      buf[o + 1] = g;
      buf[o + 2] = b;
      buf[o + 3] = 255;
    }
  }
}

function rgbMatchesRgba(rgb, rgba, maxChannelErr = 0) {
  const n = rgb.length / 3;
  assert.equal(rgba.length, n * 4);
  let worst = 0;
  for (let i = 0; i < n; i++) {
    const dr = Math.abs(rgb[i * 3] - rgba[i * 4]);
    const dg = Math.abs(rgb[i * 3 + 1] - rgba[i * 4 + 1]);
    const db = Math.abs(rgb[i * 3 + 2] - rgba[i * 4 + 2]);
    const m = Math.max(dr, dg, db);
    if (m > worst) worst = m;
  }
  assert.ok(worst <= maxChannelErr, `max channel error ${worst} exceeded ${maxChannelErr}`);
}

describe('createGif input validation and guardrails', () => {
  it('rejects invalid dimensions and oversized frames', () => {
    for (const [w, h] of [
      [0, 10],
      [10, 0],
      [-5, 10],
      [10, -5],
      [1.5, 10],
      [10, 2.2],
      [NaN, 10],
      [Infinity, 10],
      [65536, 1],
      [1, 65536],
      ['10', 10],
      [10, null],
      [undefined, 10],
      [2000, 1001], // 2,002,000 > 2,000,000 guardrail
    ]) {
      assert.throws(() => createGif(w, h), `should reject (${String(w)}, ${String(h)})`);
    }
    // Boundary at exact 2,000,000 pixels is allowed.
    const ok = createGif(2000, 1000);
    assert.equal(typeof ok.addFrame, 'function');
    assert.equal(typeof ok.finish, 'function');
  });

  it('rejects invalid rgba buffers, delays, and lifecycle calls', () => {
    const gif = createGif(4, 4);
    const valid = makeSolid(4, 4, 10, 20, 30);

    assert.throws(() => gif.finish(), /zero frames/i);
    assert.throws(() => gif.addFrame(null, 100), TypeError);
    assert.throws(() => gif.addFrame(new Array(64).fill(0), 100), TypeError);
    assert.throws(() => gif.addFrame(new Int8Array(64), 100), TypeError);
    assert.throws(() => gif.addFrame(new Uint16Array(64), 100), TypeError);
    assert.throws(() => gif.addFrame(new Uint8Array(60), 100), RangeError);
    assert.throws(() => gif.addFrame(new Uint8ClampedArray(68), 100), RangeError);

    for (const badDelay of [0, -1, -100, NaN, Infinity, -Infinity, '100', null, 655351]) {
      assert.throws(() => gif.addFrame(valid, badDelay), `should reject delay ${String(badDelay)}`);
    }

    gif.addFrame(valid, 100);
    const bytes = gif.finish();
    assert.ok(bytes instanceof Uint8Array);
    assert.throws(() => gif.addFrame(valid, 100), /finished/i);
    assert.throws(() => gif.finish(), /finished/i);
  });

  it('accepts Uint8Array, Uint8ClampedArray, subarray views, and ignores alpha and post-call mutations', () => {
    const gif = createGif(3, 2);
    const backing = new Uint8Array(100);
    const view = backing.subarray(16, 16 + 3 * 2 * 4);
    for (let i = 0; i < view.length; i += 4) {
      view[i] = 12;
      view[i + 1] = 34;
      view[i + 2] = 56;
      view[i + 3] = 0; // ignored alpha
    }
    gif.addFrame(view, 100);

    // Mutate caller's buffer immediately after addFrame.
    view.fill(250);
    gif.addFrame(new Uint8ClampedArray(view), 100);

    const parsed = parseAndDecodeGif(gif.finish());
    assert.equal(parsed.frames.length, 2);
    rgbMatchesRgba(parsed.frames[0].rgb, makeSolid(3, 2, 12, 34, 56), 0);
    rgbMatchesRgba(parsed.frames[1].rgb, makeSolid(3, 2, 250, 250, 250), 0);
  });
});

describe('GIF89a byte structure and tricky LZW boundaries', () => {
  it('encodes a 1x1 single-color GIF with valid minCodeSize >= 2 and NETSCAPE2.0 loop forever', () => {
    const gif = createGif(1, 1);
    const frame = makeSolid(1, 1, 0x33, 0x66, 0x99);
    gif.addFrame(frame, 100);
    const out = gif.finish();

    const parsed = parseAndDecodeGif(out);
    assert.equal(parsed.width, 1);
    assert.equal(parsed.height, 1);
    assert.equal(parsed.hasGct, true);
    assert.equal(parsed.gctSize, 2);
    assert.equal(parsed.loopCount, 0);
    assert.equal(parsed.frames.length, 1);
    assert.equal(parsed.frames[0].minCodeSize, 2);
    assert.equal(parsed.frames[0].gce.delayCs, 10);
    assert.equal(parsed.frames[0].gce.disposal, 1);
    rgbMatchesRgba(parsed.frames[0].rgb, frame, 0);
  });

  it('handles exact LZW code-width bump right before EOI across minCodeSize 2, 3, and 4', () => {
    // Sweeping lengths 1..48 on 2-color, 4-color, and 16-color deterministic patterns
    // directly exercises nextCode === limit transitions right before EOI.
    for (const colorCount of [2, 4, 16]) {
      const palette = [];
      for (let c = 0; c < colorCount; c++) {
        palette.push([(c * 53) & 255, (c * 97 + 17) & 255, (c * 149 + 31) & 255]);
      }

      for (let len = 1; len <= 48; len++) {
        const gif = createGif(len, 1);
        const rgba = new Uint8ClampedArray(len * 4);
        let state = 1234567 + len * 31 + colorCount * 17;
        for (let i = 0; i < len; i++) {
          state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
          const [r, g, b] = palette[(state >>> 16) % colorCount];
          rgba[i * 4] = r;
          rgba[i * 4 + 1] = g;
          rgba[i * 4 + 2] = b;
          rgba[i * 4 + 3] = 255;
        }
        gif.addFrame(rgba, 50);
        const parsed = parseAndDecodeGif(gif.finish());
        assert.equal(parsed.frames.length, 1);
        rgbMatchesRgba(parsed.frames[0].rgb, rgba, 0);
      }
    }
  });

  it('handles 12-bit LZW dictionary saturation, multiple clear-code resets, and 255-byte sub-blocks', () => {
    const w = 160;
    const h = 160;
    const rgba = new Uint8Array(w * h * 4);
    // Exact 256-color palette (8-bit minCodeSize) with pseudo-random high-entropy pixels
    // so the LZW table saturates at 4095 and emits multiple clear codes and 255-byte sub-blocks.
    let state = 0x13579bdf;
    for (let i = 0; i < w * h; i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const idx = state >>> 24;
      const r = (idx & 0x07) * 36;
      const g = ((idx >>> 3) & 0x07) * 36;
      const b = ((idx >>> 6) & 0x03) * 85;
      rgba[i * 4] = r;
      rgba[i * 4 + 1] = g;
      rgba[i * 4 + 2] = b;
      rgba[i * 4 + 3] = 255;
    }

    const gif = createGif(w, h);
    gif.addFrame(rgba, 100);
    const parsed = parseAndDecodeGif(gif.finish());
    assert.equal(parsed.frames.length, 1);
    assert.equal(parsed.frames[0].minCodeSize, 8);
    assert.ok(parsed.frames[0].clearCount >= 3, `expected >=3 clear codes, got ${parsed.frames[0].clearCount}`);
    assert.ok(
      parsed.frames[0].subBlockLengths.filter((n) => n === 255).length >= 50,
      'expected many full 255-byte sub-blocks',
    );
    rgbMatchesRgba(parsed.frames[0].rgb, rgba, 0);
  });
});

describe('Timing, identical-frame merging, changed rectangles, and palette adaptation', () => {
  it('eliminates cumulative drift on 72 frames @ 8 fps (125 ms -> exact 9000 ms)', () => {
    const gif = createGif(8, 8);
    for (let f = 0; f < 72; f++) {
      const buf = makeSolid(8, 8, 13, 17, 23);
      // Alternate a pixel so no frames merge.
      fillRect(buf, 8, f & 7, (f >>> 3) & 7, 1, 1, 200, 100, (f * 3) & 255);
      gif.addFrame(buf, 125);
    }
    const parsed = parseAndDecodeGif(gif.finish());
    assert.equal(parsed.frames.length, 72);
    const totalCs = parsed.frames.reduce((acc, fr) => acc + fr.gce.delayCs, 0);
    assert.equal(totalCs, 900, '72 * 125ms must total exact 900 cs (9000 ms)');
    for (const fr of parsed.frames) {
      assert.ok(fr.gce.delayCs === 12 || fr.gce.delayCs === 13, `unexpected delayCs ${fr.gce.delayCs}`);
    }
  });

  it('merges identical frames and safely handles > 65535 cs overflow without uint16 wrap', () => {
    const gif = createGif(16, 16);
    const frame = makeSolid(16, 16, 30, 40, 50);
    gif.addFrame(frame, 400_000); // 40000 cs
    gif.addFrame(frame, 400_000); // +40000 cs -> 80000 cs total (> 65535)
    gif.addFrame(frame, 200_000); // +20000 cs -> 100000 cs total

    const parsed = parseAndDecodeGif(gif.finish());
    assert.equal(parsed.frames.length, 2, 'should emit 1 main frame + 1 1x1 overflow no-op frame');
    assert.equal(parsed.frames[0].gce.delayCs, 65535);
    assert.equal(parsed.frames[1].gce.delayCs, 34465);
    assert.equal(parsed.frames[1].width, 1);
    assert.equal(parsed.frames[1].height, 1);
    assert.equal(parsed.frames[1].gce.hasTransparency, true);
    rgbMatchesRgba(parsed.frames[1].rgb, frame, 0);
  });

  it('crops changed rectangles, reuses GCT when possible, and emits LCT for brand-new colors', () => {
    const w = 64;
    const h = 48;
    const f0 = makeSolid(w, h, 13, 17, 23);
    fillRect(f0, w, 4, 4, 20, 10, 88, 166, 255); // blue syntax block

    // Frame 1: only changes a small interior rect using existing GCT colors (with unchanged holes inside bbox).
    const f1 = new Uint8ClampedArray(f0);
    fillRect(f1, w, 10, 20, 4, 4, 88, 166, 255);
    fillRect(f1, w, 30, 28, 6, 4, 88, 166, 255);

    // Frame 2: introduces a brand-new vivid red diff band not in GCT.
    const f2 = new Uint8ClampedArray(f1);
    fillRect(f2, w, 8, 34, 40, 8, 255, 80, 90);

    const gif = createGif(w, h);
    gif.addFrame(f0, 125);
    gif.addFrame(f1, 125);
    gif.addFrame(f2, 125);

    const parsed = parseAndDecodeGif(gif.finish());
    assert.equal(parsed.frames.length, 3);

    // Frame 1 cropped strictly to [10..35] x [20..31], transparent holes preserved, reuses GCT.
    assert.equal(parsed.frames[1].left, 10);
    assert.equal(parsed.frames[1].top, 20);
    assert.equal(parsed.frames[1].width, 26);
    assert.equal(parsed.frames[1].height, 12);
    assert.equal(parsed.frames[1].gce.hasTransparency, true);
    assert.equal(parsed.frames[1].hasLct, false);

    // Frame 2 cropped strictly to [8..47] x [34..41], uses LCT for new vivid red.
    assert.equal(parsed.frames[2].left, 8);
    assert.equal(parsed.frames[2].top, 34);
    assert.equal(parsed.frames[2].width, 40);
    assert.equal(parsed.frames[2].height, 8);
    assert.equal(parsed.frames[2].hasLct, true);

    rgbMatchesRgba(parsed.frames[0].rgb, f0, 0);
    rgbMatchesRgba(parsed.frames[1].rgb, f1, 0);
    rgbMatchesRgba(parsed.frames[2].rgb, f2, 0);
  });

  it('preserves exact common UI colors and vivid accents alongside >256-color smooth gradients', () => {
    const w = 160;
    const h = 100;
    const rgba = new Uint8ClampedArray(w * h * 4);

    // Smooth 2D multi-thousand-color background gradient.
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        rgba[o] = 20 + Math.round((x / (w - 1)) * 120);
        rgba[o + 1] = 24 + Math.round((y / (h - 1)) * 90);
        rgba[o + 2] = 60 + Math.round(((x + y) / (w + h - 2)) * 140);
        rgba[o + 3] = 255;
      }
    }

    // Solid dark code editor panel + bright syntax accents.
    fillRect(rgba, w, 20, 16, 120, 68, 13, 17, 23); // exact #0d1117
    fillRect(rgba, w, 28, 24, 30, 6, 255, 123, 114); // red keyword
    fillRect(rgba, w, 64, 24, 28, 6, 121, 192, 255); // blue identifier
    fillRect(rgba, w, 28, 36, 40, 6, 126, 231, 135); // green string
    fillRect(rgba, w, 76, 36, 12, 6, 255, 210, 60);  // small yellow accent (72 px)

    const gif = createGif(w, h);
    gif.addFrame(rgba, 125);
    const parsed = parseAndDecodeGif(gif.finish());
    const dec = parsed.frames[0].rgb;

    // Editor background and every syntax accent must be exact (0 error).
    for (const [x, y, er, eg, eb] of [
      [25, 20, 13, 17, 23],
      [32, 26, 255, 123, 114],
      [70, 26, 121, 192, 255],
      [40, 38, 126, 231, 135],
      [80, 38, 255, 210, 60],
    ]) {
      const o = (y * w + x) * 3;
      assert.deepEqual([dec[o], dec[o + 1], dec[o + 2]], [er, eg, eb], `accent at (${x},${y})`);
    }

    // Overall RMSE across the whole gradient + panel must stay very low.
    let sqErr = 0;
    for (let i = 0; i < w * h; i++) {
      const dr = dec[i * 3] - rgba[i * 4];
      const dg = dec[i * 3 + 1] - rgba[i * 4 + 1];
      const db = dec[i * 3 + 2] - rgba[i * 4 + 2];
      sqErr += (dr * dr + dg * dg + db * db) / 3;
    }
    const rmse = Math.sqrt(sqErr / (w * h));
    assert.ok(rmse < 4.0, `expected low RMSE < 4.0, got ${rmse.toFixed(2)}`);
  });

  it('supports multiple interleaved instances with deterministic identical output', () => {
    const a1 = createGif(10, 8);
    const b1 = createGif(6, 12);

    const fa0 = makeSolid(10, 8, 255, 0, 0);
    const fa1 = makeSolid(10, 8, 0, 255, 0);
    const fb0 = makeSolid(6, 12, 0, 0, 255);
    const fb1 = makeSolid(6, 12, 255, 255, 0);

    a1.addFrame(fa0, 100);
    b1.addFrame(fb0, 200);
    a1.addFrame(fa1, 150);
    b1.addFrame(fb1, 250);

    const outA1 = a1.finish();
    const outB1 = b1.finish();

    // Sequential reference runs must match byte-for-byte.
    const a2 = createGif(10, 8);
    a2.addFrame(fa0, 100);
    a2.addFrame(fa1, 150);
    const outA2 = a2.finish();

    const b2 = createGif(6, 12);
    b2.addFrame(fb0, 200);
    b2.addFrame(fb1, 250);
    const outB2 = b2.finish();

    assert.deepEqual(outA1, outA2);
    assert.deepEqual(outB1, outB2);
  });

  it('handles slow 1-step color ramps without drift, sub-10ms delays, and frame-count guardrails', () => {
    // Sub-10ms positive delay clamps to >= 1 cs without starving subsequent frames.
    const gShort = createGif(2, 2);
    gShort.addFrame(makeSolid(2, 2, 10, 10, 10), 4);
    gShort.addFrame(makeSolid(2, 2, 200, 200, 200), 100);
    const pShort = parseAndDecodeGif(gShort.finish());
    assert.equal(pShort.frames.length, 2);
    assert.equal(pShort.frames[0].gce.delayCs, 1);
    assert.equal(pShort.frames[1].gce.delayCs, 10);

    // Slow 1-unit per frame ramp eventually crosses GCT reuse threshold and updates cleanly.
    const gRamp = createGif(4, 4);
    for (let step = 0; step <= 20; step++) {
      gRamp.addFrame(makeSolid(4, 4, 20 + step, 20 + step, 20 + step), 50);
    }
    const pRamp = parseAndDecodeGif(gRamp.finish());
    const lastRgb = pRamp.frames[pRamp.frames.length - 1].rgb;
    assert.ok(Math.abs(lastRgb[0] - 40) <= 2, `expected final ramp near 40, got ${lastRgb[0]}`);
    const totalCs = pRamp.frames.reduce((s, f) => s + f.gce.delayCs, 0);
    assert.equal(totalCs, 105, '21 * 50ms must total 105 cs');

    // Frame count guardrail rejects frame 4097 cleanly.
    const gLimit = createGif(1, 1);
    const px = makeSolid(1, 1, 0, 0, 0);
    for (let i = 0; i < 4096; i++) {
      gLimit.addFrame(px, 10);
    }
    assert.throws(() => gLimit.addFrame(px, 10), RangeError);
  });
});
