/**
 * Pure JavaScript GIF89a encoder for PatchFilm.
 * Zero external dependencies; compatible with modern browsers and Node 20+.
 */

const MAX_DIMENSION = 65535;
const MAX_PIXELS = 2_000_000;
const MAX_FRAMES = 4096;
const MAX_DELAY_CS = 65535;
const MAX_DELAY_MS = MAX_DELAY_CS * 10;
const MAX_OUTPUT_BYTES = 128 * 1024 * 1024;

// Perceptual RGB squared-distance weights (green-dominant for crisp typography,
// balanced red/blue for syntax highlighting and dark/light themes).
const W_R = 3;
const W_G = 6;
const W_B = 2;
const W_SUM = W_R + W_G + W_B;

// Reuse GCT on delta frames when every changed pixel maps within ~2 RGB units.
const GCT_REUSE_MAX_DIST_SQ = 44;

// Exact frequent-color reservation parameters.
const MAX_EXACT_TABLE_SIZE = 65536; // power of 2
const EXACT_MIN_DIST_SQ = 64;

// 5-5-5 3D color histogram (32 * 32 * 32 = 32768 bins), allocated lazily when > 256 colors.
const HIST_SIZE = 32768;

// Exact nearest-color direct-mapped cache cap.
const MAX_CACHE_SIZE = 16384; // power of 2

// LZW open-addressing hash table (max 4095 dictionary codes -> <= 50% load).
const LZW_HASH_SIZE = 8192; // power of 2
const LZW_HASH_MASK = LZW_HASH_SIZE - 1;
const LZW_MAX_CODE = 4095;

// GIF89a fixed byte sequences.
const GIF89A_HEADER = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
const NETSCAPE_LOOP_EXT = new Uint8Array([
  0x21, 0xff, 0x0b,
  0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30,
  0x03, 0x01, 0x00, 0x00, 0x00,
]);

// 4x4 Bayer matrix normalized to [-7.5, +7.5] (scaled by 2 -> odd ints -15..+15).
const BAYER4_X2 = new Int8Array([
  -15,   1, -11,   5,
    9,  -7,  13,  -3,
   -9,   7, -13,   3,
   15,  -1,  11,  -5,
]);

function isUint8OrClamped(value) {
  if (!ArrayBuffer.isView(value)) return false;
  if (value instanceof Uint8ClampedArray || value instanceof Uint8Array) return true;
  const tag = Object.prototype.toString.call(value);
  return tag === '[object Uint8ClampedArray]' || tag === '[object Uint8Array]';
}

function nextPow2(n) {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

function tableBitsForCount(count) {
  if (count <= 2) return 1;
  let bits = 2;
  while ((1 << bits) < count && bits < 8) bits++;
  return bits;
}

function colorDistSq(rgbA, rgbB) {
  const dr = ((rgbA >>> 16) & 0xff) - ((rgbB >>> 16) & 0xff);
  const dg = ((rgbA >>> 8) & 0xff) - ((rgbB >>> 8) & 0xff);
  const db = (rgbA & 0xff) - (rgbB & 0xff);
  return W_R * dr * dr + W_G * dg * dg + W_B * db * db;
}

function clampByte(v) {
  return v < 0 ? 0 : (v > 255 ? 255 : v);
}

class ByteWriter {
  constructor(chunkShift) {
    this.chunkShift = chunkShift;
    this.chunkSize = 1 << chunkShift;
    this.chunkMask = this.chunkSize - 1;
    this.chunks = [new Uint8Array(this.chunkSize)];
    this.chunkIdx = 0;
    this.offset = 0;
    this.totalBytes = 0;
  }

  _ensureSpace() {
    if (this.offset === this.chunkSize) {
      this.chunkIdx++;
      this.chunks.push(new Uint8Array(this.chunkSize));
      this.offset = 0;
    }
  }

  _checkLimit(add) {
    if (this.totalBytes + add > MAX_OUTPUT_BYTES) {
      throw new RangeError(`GIF output exceeds maximum size of ${MAX_OUTPUT_BYTES} bytes`);
    }
  }

  writeByte(b) {
    this._checkLimit(1);
    this._ensureSpace();
    this.chunks[this.chunkIdx][this.offset++] = b & 0xff;
    this.totalBytes++;
  }

  writeU16LE(v) {
    this._checkLimit(2);
    this._ensureSpace();
    this.chunks[this.chunkIdx][this.offset++] = v & 0xff;
    this._ensureSpace();
    this.chunks[this.chunkIdx][this.offset++] = (v >>> 8) & 0xff;
    this.totalBytes += 2;
  }

  writeBytes(src, len = src.length) {
    if (len <= 0) return;
    this._checkLimit(len);
    let srcOff = 0;
    let remaining = len;
    while (remaining > 0) {
      this._ensureSpace();
      const avail = this.chunkSize - this.offset;
      const take = remaining < avail ? remaining : avail;
      this.chunks[this.chunkIdx].set(src.subarray(srcOff, srcOff + take), this.offset);
      this.offset += take;
      srcOff += take;
      remaining -= take;
    }
    this.totalBytes += len;
  }

  patchU16LE(absPos, v) {
    const shift = this.chunkShift;
    const mask = this.chunkMask;
    this.chunks[absPos >>> shift][absPos & mask] = v & 0xff;
    const nextPos = absPos + 1;
    this.chunks[nextPos >>> shift][nextPos & mask] = (v >>> 8) & 0xff;
  }

  toUint8Array() {
    const out = new Uint8Array(this.totalBytes);
    let pos = 0;
    const fullChunks = this.chunkIdx;
    const chunkSize = this.chunkSize;
    for (let i = 0; i < fullChunks; i++) {
      out.set(this.chunks[i], pos);
      pos += chunkSize;
    }
    if (this.offset > 0) {
      out.set(this.chunks[fullChunks].subarray(0, this.offset), pos);
    }
    return out;
  }

  release() {
    this.chunks = null;
  }
}

class PaletteMatcher {
  constructor(pixelCount) {
    const cacheSize = nextPow2(Math.min(MAX_CACHE_SIZE, Math.max(256, pixelCount * 2)));
    this.cacheMask = cacheSize - 1;
    this.cacheShift = Math.clz32(cacheSize - 1);

    this.size = 0;
    this.palRgb = new Int32Array(256);
    this.sortL = new Int32Array(256);
    this.sortR = new Uint8Array(256);
    this.sortG = new Uint8Array(256);
    this.sortB = new Uint8Array(256);
    this.sortIdx = new Uint8Array(256);

    this.cacheKey = new Int32Array(cacheSize);
    this.cacheVal = new Uint8Array(cacheSize);
    this.cacheDist = new Int32Array(cacheSize);
    this.cacheGen = new Uint32Array(cacheSize);
    this.gen = 0;
    this.lastDist = 0;
  }

  setPalette(palRgb, count) {
    this.size = count;
    if (++this.gen === 0xffffffff) {
      this.cacheGen.fill(0);
      this.gen = 1;
    }
    const gen = this.gen;
    const shift = this.cacheShift;
    const mask = this.cacheMask;

    for (let i = 0; i < count; i++) {
      const rgb = palRgb[i];
      this.palRgb[i] = rgb;
      const r = (rgb >>> 16) & 0xff;
      const g = (rgb >>> 8) & 0xff;
      const b = rgb & 0xff;
      const lum = W_R * r + W_G * g + W_B * b;

      // Insertion sort by weighted luminance.
      let j = i - 1;
      while (j >= 0 && this.sortL[j] > lum) {
        this.sortL[j + 1] = this.sortL[j];
        this.sortR[j + 1] = this.sortR[j];
        this.sortG[j + 1] = this.sortG[j];
        this.sortB[j + 1] = this.sortB[j];
        this.sortIdx[j + 1] = this.sortIdx[j];
        j--;
      }
      this.sortL[j + 1] = lum;
      this.sortR[j + 1] = r;
      this.sortG[j + 1] = g;
      this.sortB[j + 1] = b;
      this.sortIdx[j + 1] = i;

      // Pre-seed exact palette entries in lookup cache.
      const slot = (Math.imul(rgb, 0x9e3779b1) >>> shift) & mask;
      this.cacheGen[slot] = gen;
      this.cacheKey[slot] = rgb;
      this.cacheVal[slot] = i;
      this.cacheDist[slot] = 0;
    }
  }

  nearest(rgb) {
    const slot = (Math.imul(rgb, 0x9e3779b1) >>> this.cacheShift) & this.cacheMask;
    if (this.cacheGen[slot] === this.gen && this.cacheKey[slot] === rgb) {
      this.lastDist = this.cacheDist[slot];
      return this.cacheVal[slot];
    }

    const r = (rgb >>> 16) & 0xff;
    const g = (rgb >>> 8) & 0xff;
    const b = rgb & 0xff;
    const lum = W_R * r + W_G * g + W_B * b;

    const count = this.size;
    const sortL = this.sortL;
    const sortR = this.sortR;
    const sortG = this.sortG;
    const sortB = this.sortB;
    const sortIdx = this.sortIdx;

    // Binary search nearest luminance entry.
    let lo = 0;
    let hi = count - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (sortL[mid] < lum) lo = mid + 1;
      else hi = mid;
    }

    let bestDist = 0x7fffffff;
    let bestIdx = sortIdx[lo];
    let left = lo - 1;
    let right = lo;

    while (left >= 0 || right < count) {
      if (right < count) {
        const dl = sortL[right] - lum;
        if (dl * dl >= W_SUM * bestDist) {
          right = count;
        } else {
          const dr = r - sortR[right];
          const dg = g - sortG[right];
          const db = b - sortB[right];
          const d = W_R * dr * dr + W_G * dg * dg + W_B * db * db;
          if (d < bestDist) {
            bestDist = d;
            bestIdx = sortIdx[right];
            if (d === 0) break;
          }
          right++;
        }
      }
      if (left >= 0) {
        const dl = lum - sortL[left];
        if (dl * dl >= W_SUM * bestDist) {
          left = -1;
        } else {
          const dr = r - sortR[left];
          const dg = g - sortG[left];
          const db = b - sortB[left];
          const d = W_R * dr * dr + W_G * dg * dg + W_B * db * db;
          if (d < bestDist) {
            bestDist = d;
            bestIdx = sortIdx[left];
            if (d === 0) break;
          }
          left--;
        }
      }
    }

    this.cacheGen[slot] = this.gen;
    this.cacheKey[slot] = rgb;
    this.cacheVal[slot] = bestIdx;
    this.cacheDist[slot] = bestDist;
    this.lastDist = bestDist;
    return bestIdx;
  }
}

class AdaptiveQuantizer {
  constructor(pixelCount) {
    const exactSize = nextPow2(Math.min(MAX_EXACT_TABLE_SIZE, Math.max(512, pixelCount * 2)));
    this.exactMask = exactSize - 1;
    this.exactShift = Math.clz32(exactSize - 1);
    this.exactMaxEntries = (exactSize * 3) >>> 2;

    this.exactKey = new Int32Array(exactSize);
    this.exactCnt = new Uint32Array(exactSize);
    this.exactGen = new Uint32Array(exactSize);
    this.exactSlots = new Uint16Array(this.exactMaxEntries);
    this.gen = 0;

    // 5-5-5 histogram is allocated lazily only if a frame exceeds 256 unique colors.
    this.binCnt = null;
    this.binSumR = null;
    this.binSumG = null;
    this.binSumB = null;
    this.activeBins = null;
    this.binOrder = null;
    this.binSortKey = null;
    this.activeCount = 0;
  }

  _ensureHistogram() {
    if (this.binCnt !== null) return;
    this.binCnt = new Uint32Array(HIST_SIZE);
    this.binSumR = new Uint32Array(HIST_SIZE);
    this.binSumG = new Uint32Array(HIST_SIZE);
    this.binSumB = new Uint32Array(HIST_SIZE);
    this.activeBins = new Uint16Array(HIST_SIZE);
    this.binOrder = new Uint16Array(HIST_SIZE);
    this.binSortKey = new Float64Array(HIST_SIZE);
  }

  _clearHistogram() {
    if (this.activeCount === 0 || this.binCnt === null) return;
    const active = this.activeBins;
    const cnt = this.binCnt;
    const sumR = this.binSumR;
    const sumG = this.binSumG;
    const sumB = this.binSumB;
    for (let i = 0; i < this.activeCount; i++) {
      const b = active[i];
      cnt[b] = 0;
      sumR[b] = 0;
      sumG[b] = 0;
      sumB[b] = 0;
    }
    this.activeCount = 0;
  }

  _computeBox(start, end) {
    const binOrder = this.binOrder;
    const binCnt = this.binCnt;
    const binSumR = this.binSumR;
    const binSumG = this.binSumG;
    const binSumB = this.binSumB;

    let cnt = 0;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    for (let i = start; i < end; i++) {
      const b = binOrder[i];
      cnt += binCnt[b];
      sumR += binSumR[b];
      sumG += binSumG[b];
      sumB += binSumB[b];
    }

    if (end - start <= 1 || cnt <= 1) {
      return { start, end, cnt, sumR, sumG, sumB, sse: 0, axis: 0 };
    }

    const meanR = sumR / cnt;
    const meanG = sumG / cnt;
    const meanB = sumB / cnt;

    let sseR = 0;
    let sseG = 0;
    let sseB = 0;
    for (let i = start; i < end; i++) {
      const b = binOrder[i];
      const c = binCnt[b];
      const dr = binSumR[b] / c - meanR;
      const dg = binSumG[b] / c - meanG;
      const db = binSumB[b] / c - meanB;
      sseR += c * dr * dr;
      sseG += c * dg * dg;
      sseB += c * db * db;
    }

    const wR = W_R * sseR;
    const wG = W_G * sseG;
    const wB = W_B * sseB;
    const sse = wR + wG + wB;

    let axis = 1;
    if (wR >= wG && wR >= wB) axis = 0;
    else if (wB > wG && wB > wR) axis = 2;

    return { start, end, cnt, sumR, sumG, sumB, sse, axis };
  }

  _sortRangeByAxis(start, end, axis) {
    const binOrder = this.binOrder;
    const binCnt = this.binCnt;
    const sumArr = axis === 0 ? this.binSumR : (axis === 1 ? this.binSumG : this.binSumB);
    const keyArr = this.binSortKey;

    for (let i = start; i < end; i++) {
      const b = binOrder[i];
      keyArr[b] = sumArr[b] / binCnt[b];
    }

    // Iterative quicksort (bounded O(log n) stack, deterministic tie-break by bin index).
    const stack = [start, end - 1];
    while (stack.length > 0) {
      const hi = stack.pop();
      const lo = stack.pop();
      if (hi - lo < 16) {
        for (let i = lo + 1; i <= hi; i++) {
          const b = binOrder[i];
          const k = keyArr[b];
          let j = i - 1;
          while (j >= lo) {
            const bj = binOrder[j];
            const kj = keyArr[bj];
            if (kj < k || (kj === k && bj < b)) break;
            binOrder[j + 1] = bj;
            j--;
          }
          binOrder[j + 1] = b;
        }
        continue;
      }

      const mid = (lo + hi) >>> 1;
      const pivotBin = binOrder[mid];
      const pivotKey = keyArr[pivotBin];
      let i = lo;
      let j = hi;
      while (i <= j) {
        while (true) {
          const bi = binOrder[i];
          const ki = keyArr[bi];
          if (ki > pivotKey || (ki === pivotKey && bi >= pivotBin)) break;
          i++;
        }
        while (true) {
          const bj = binOrder[j];
          const kj = keyArr[bj];
          if (kj < pivotKey || (kj === pivotKey && bj <= pivotBin)) break;
          j--;
        }
        if (i <= j) {
          const tmp = binOrder[i];
          binOrder[i] = binOrder[j];
          binOrder[j] = tmp;
          i++;
          j--;
        }
      }
      if (j - lo > hi - i) {
        if (lo < j) { stack.push(lo, j); }
        if (i < hi) { stack.push(i, hi); }
      } else {
        if (i < hi) { stack.push(i, hi); }
        if (lo < j) { stack.push(lo, j); }
      }
    }
  }

  _splitBox(box) {
    const { start, end, cnt, sumR, sumG, sumB, axis } = box;
    this._sortRangeByAxis(start, end, axis);

    const binOrder = this.binOrder;
    const binCnt = this.binCnt;
    const binSumR = this.binSumR;
    const binSumG = this.binSumG;
    const binSumB = this.binSumB;

    let cL = 0;
    let sRL = 0;
    let sGL = 0;
    let sBL = 0;
    let bestScore = -1;
    let bestSplit = -1;

    for (let i = start; i < end - 1; i++) {
      const b = binOrder[i];
      cL += binCnt[b];
      sRL += binSumR[b];
      sGL += binSumG[b];
      sBL += binSumB[b];

      const cR = cnt - cL;
      if (cL === 0 || cR === 0) continue;

      const sRR = sumR - sRL;
      const sGR = sumG - sGL;
      const sBR = sumB - sBL;

      const score =
        (W_R * sRL * sRL + W_G * sGL * sGL + W_B * sBL * sBL) / cL +
        (W_R * sRR * sRR + W_G * sGR * sGR + W_B * sBR * sBR) / cR;

      if (score > bestScore) {
        bestScore = score;
        bestSplit = i + 1;
      }
    }

    if (bestSplit <= start || bestSplit >= end) {
      box.sse = 0;
      return null;
    }

    const left = this._computeBox(start, bestSplit);
    const right = this._computeBox(bestSplit, end);
    return [left, right];
  }

  buildPalette(rgba, width, subX, subY, subW, subH, prevSource, isFirstFrame, maxColors, outPalRgb) {
    this._clearHistogram();

    if (++this.gen === 0xffffffff) {
      this.exactGen.fill(0);
      this.gen = 1;
    }
    const gen = this.gen;
    const exactKey = this.exactKey;
    const exactCnt = this.exactCnt;
    const exactGen = this.exactGen;
    const exactSlots = this.exactSlots;
    const exactMask = this.exactMask;
    const exactShift = this.exactShift;
    const exactMaxEntries = this.exactMaxEntries;

    let exactUnique = 0;
    let exactOverflow = false;
    let activePixels = 0;
    let useHist = false;
    let activeCount = 0;

    let binCnt = this.binCnt;
    let binSumR = this.binSumR;
    let binSumG = this.binSumG;
    let binSumB = this.binSumB;
    let activeBins = this.activeBins;

    const activateHistogram = () => {
      this._ensureHistogram();
      binCnt = this.binCnt;
      binSumR = this.binSumR;
      binSumG = this.binSumG;
      binSumB = this.binSumB;
      activeBins = this.activeBins;
      useHist = true;

      // Seed 5-5-5 histogram with all exact colors already counted so far.
      for (let i = 0; i < exactUnique; i++) {
        const s = exactSlots[i];
        const cRgb = exactKey[s];
        const c = exactCnt[s];
        const cr = (cRgb >>> 16) & 0xff;
        const cg = (cRgb >>> 8) & 0xff;
        const cb = cRgb & 0xff;
        const b = ((cr >>> 3) << 10) | ((cg >>> 3) << 5) | (cb >>> 3);
        if (binCnt[b] === 0) activeBins[activeCount++] = b;
        binCnt[b] += c;
        binSumR[b] += c * cr;
        binSumG[b] += c * cg;
        binSumB[b] += c * cb;
      }
    };

    for (let y = subY; y < subY + subH; y++) {
      let pIdx = y * width + subX;
      let off = pIdx << 2;
      for (let x = 0; x < subW; x++, pIdx++, off += 4) {
        const r = rgba[off];
        const g = rgba[off + 1];
        const b = rgba[off + 2];
        const rgb = (r << 16) | (g << 8) | b;

        if (!isFirstFrame && rgb === prevSource[pIdx]) continue;
        activePixels++;

        // Track exact 24-bit color frequency up to bounded table capacity.
        let slot = (Math.imul(rgb, 0x9e3779b1) >>> exactShift) & exactMask;
        let found = false;
        while (exactGen[slot] === gen) {
          if (exactKey[slot] === rgb) {
            exactCnt[slot]++;
            found = true;
            break;
          }
          slot = (slot + 1) & exactMask;
        }
        if (!found) {
          if (exactUnique < exactMaxEntries) {
            if (!useHist && exactUnique === maxColors) {
              activateHistogram();
            }
            exactGen[slot] = gen;
            exactKey[slot] = rgb;
            exactCnt[slot] = 1;
            exactSlots[exactUnique++] = slot;
          } else {
            if (!useHist) activateHistogram();
            exactOverflow = true;
          }
        }

        if (useHist) {
          const bin = ((r >>> 3) << 10) | ((g >>> 3) << 5) | (b >>> 3);
          if (binCnt[bin] === 0) {
            activeBins[activeCount++] = bin;
          }
          binCnt[bin]++;
          binSumR[bin] += r;
          binSumG[bin] += g;
          binSumB[bin] += b;
        }
      }
    }

    this.activeCount = activeCount;

    if (activePixels === 0) {
      outPalRgb[0] = 0;
      return 1;
    }

    // Fast lossless path: every unique color fits directly in the palette.
    if (!useHist && !exactOverflow && exactUnique <= maxColors) {
      const entries = new Array(exactUnique);
      for (let i = 0; i < exactUnique; i++) {
        const slot = exactSlots[i];
        entries[i] = { rgb: exactKey[slot], cnt: exactCnt[slot] };
      }
      entries.sort((a, b) => (b.cnt - a.cnt) || (a.rgb - b.rgb));
      for (let i = 0; i < exactUnique; i++) {
        outPalRgb[i] = entries[i].rgb;
      }
      return exactUnique;
    }

    // Hybrid path:
    // 1) Reserve exact slots for high-frequency flat/typography/syntax colors.
    const minExactCount = Math.max(8, (activePixels / 2000) | 0);
    const majorCount = Math.max(32, (activePixels / 100) | 0);
    const exactCap = Math.min(96, maxColors >>> 1);

    const candidates = [];
    for (let i = 0; i < exactUnique; i++) {
      const slot = exactSlots[i];
      const cnt = exactCnt[slot];
      if (cnt >= minExactCount) {
        candidates.push({ rgb: exactKey[slot], cnt });
      }
    }
    candidates.sort((a, b) => (b.cnt - a.cnt) || (a.rgb - b.rgb));

    let palCount = 0;
    const chosenSet = new Set();

    for (let i = 0; i < candidates.length && palCount < exactCap; i++) {
      const cand = candidates[i];
      const rgb = cand.rgb;
      let tooClose = false;
      if (cand.cnt < majorCount) {
        for (let j = 0; j < palCount; j++) {
          if (colorDistSq(rgb, outPalRgb[j]) < EXACT_MIN_DIST_SQ) {
            tooClose = true;
            break;
          }
        }
      }
      if (tooClose) continue;

      outPalRgb[palCount++] = rgb;
      chosenSet.add(rgb);

      const r = (rgb >>> 16) & 0xff;
      const g = (rgb >>> 8) & 0xff;
      const b = rgb & 0xff;
      const bin = ((r >>> 3) << 10) | ((g >>> 3) << 5) | (b >>> 3);
      const c = cand.cnt;
      binCnt[bin] -= c;
      binSumR[bin] -= c * r;
      binSumG[bin] -= c * g;
      binSumB[bin] -= c * b;
    }

    // 2) Collect remaining non-empty bins for variance-minimizing median cut.
    const binOrder = this.binOrder;
    let remCount = 0;
    for (let i = 0; i < activeCount; i++) {
      const bin = activeBins[i];
      if (binCnt[bin] > 0) {
        binOrder[remCount++] = bin;
      }
    }

    const remSlots = maxColors - palCount;
    if (remCount === 0 || remSlots <= 0) {
      return palCount;
    }

    if (remCount <= remSlots) {
      for (let i = 0; i < remCount && palCount < maxColors; i++) {
        const bin = binOrder[i];
        const c = binCnt[bin];
        const rgb =
          (Math.round(binSumR[bin] / c) << 16) |
          (Math.round(binSumG[bin] / c) << 8) |
          Math.round(binSumB[bin] / c);
        if (!chosenSet.has(rgb)) {
          chosenSet.add(rgb);
          outPalRgb[palCount++] = rgb;
        }
      }
      return palCount;
    }

    const boxes = [this._computeBox(0, remCount)];
    const maxIters = remSlots * 2;
    for (let iter = 0; iter < maxIters && boxes.length < remSlots; iter++) {
      let bestIdx = -1;
      let bestSse = 0;
      for (let i = 0; i < boxes.length; i++) {
        if (boxes[i].sse > bestSse) {
          bestSse = boxes[i].sse;
          bestIdx = i;
        }
      }
      if (bestIdx === -1) break;

      const split = this._splitBox(boxes[bestIdx]);
      if (!split) continue;
      boxes[bestIdx] = split[0];
      boxes.push(split[1]);
    }

    boxes.sort((a, b) => (b.cnt - a.cnt) || (a.start - b.start));
    for (let i = 0; i < boxes.length && palCount < maxColors; i++) {
      const box = boxes[i];
      if (box.cnt === 0) continue;
      const rgb =
        (Math.round(box.sumR / box.cnt) << 16) |
        (Math.round(box.sumG / box.cnt) << 8) |
        Math.round(box.sumB / box.cnt);
      if (!chosenSet.has(rgb)) {
        chosenSet.add(rgb);
        outPalRgb[palCount++] = rgb;
      }
    }

    return palCount;
  }
}

class LzwEncoder {
  constructor() {
    this.hashKey = new Int32Array(LZW_HASH_SIZE);
    this.hashVal = new Uint16Array(LZW_HASH_SIZE);
    this.hashGen = new Uint32Array(LZW_HASH_SIZE);
    this.gen = 0;
    this.subBlock = new Uint8Array(256);
  }

  _resetTable() {
    if (++this.gen === 0xffffffff) {
      this.hashGen.fill(0);
      this.gen = 1;
    }
  }

  encode(indices, pixelCount, minCodeSize, writer) {
    const minBits = minCodeSize < 2 ? 2 : minCodeSize;
    writer.writeByte(minBits);

    const clearCode = 1 << minBits;
    const eoiCode = clearCode + 1;
    let nextCode = clearCode + 2;
    let codeSize = minBits + 1;
    let limit = 1 << codeSize;

    const hashKey = this.hashKey;
    const hashVal = this.hashVal;
    const hashGen = this.hashGen;
    const subBlock = this.subBlock;

    this._resetTable();
    let gen = this.gen;

    let bitBuf = 0;
    let bitCount = 0;
    let subLen = 0;

    const emitCode = (code, bits) => {
      bitBuf |= code << bitCount;
      bitCount += bits;
      while (bitCount >= 8) {
        subBlock[++subLen] = bitBuf & 0xff;
        bitBuf >>>= 8;
        bitCount -= 8;
        if (subLen === 255) {
          subBlock[0] = 255;
          writer.writeBytes(subBlock, 256);
          subLen = 0;
        }
      }
    };

    emitCode(clearCode, codeSize);

    let prefix = indices[0];
    for (let i = 1; i < pixelCount; i++) {
      const pixel = indices[i];
      const key = (prefix << 8) | pixel;
      let slot = (Math.imul(key, 0x9e3779b1) >>> 19) & LZW_HASH_MASK;
      let found = false;

      while (hashGen[slot] === gen) {
        if (hashKey[slot] === key) {
          prefix = hashVal[slot];
          found = true;
          break;
        }
        slot = (slot + 1) & LZW_HASH_MASK;
      }

      if (!found) {
        emitCode(prefix, codeSize);
        if (nextCode < LZW_MAX_CODE) {
          hashGen[slot] = gen;
          hashKey[slot] = key;
          hashVal[slot] = nextCode;
          if (nextCode === limit && codeSize < 12) {
            codeSize++;
            limit <<= 1;
          }
          nextCode++;
        } else {
          emitCode(clearCode, codeSize);
          this._resetTable();
          gen = this.gen;
          nextCode = clearCode + 2;
          codeSize = minBits + 1;
          limit = 1 << codeSize;
        }
        prefix = pixel;
      }
    }

    emitCode(prefix, codeSize);
    if (nextCode === limit && codeSize < 12) {
      codeSize++;
    }
    emitCode(eoiCode, codeSize);

    if (bitCount > 0) {
      subBlock[++subLen] = bitBuf & 0xff;
    }
    if (subLen > 0) {
      subBlock[0] = subLen;
      writer.writeBytes(subBlock, subLen + 1);
    }
    writer.writeByte(0x00);
  }
}

function writeColorTable(writer, palRgb, count, tableBits) {
  const tableEntries = 1 << tableBits;
  const buf = new Uint8Array(tableEntries * 3);
  for (let i = 0; i < count; i++) {
    const rgb = palRgb[i];
    const o = i * 3;
    buf[o] = (rgb >>> 16) & 0xff;
    buf[o + 1] = (rgb >>> 8) & 0xff;
    buf[o + 2] = rgb & 0xff;
  }
  writer.writeBytes(buf, buf.length);
}

/**
 * Create a streaming GIF89a encoder instance.
 *
 * @param {number} width Frame width in pixels (integer 1..65535, width*height <= 2,000,000)
 * @param {number} height Frame height in pixels (integer 1..65535, width*height <= 2,000,000)
 * @returns {{ addFrame(rgba: Uint8ClampedArray | Uint8Array, delayMs: number): void, finish(): Uint8Array }}
 */
export function createGif(width, height) {
  if (typeof width !== 'number' || typeof height !== 'number') {
    throw new TypeError('GIF width and height must be numbers');
  }
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > MAX_DIMENSION ||
    height > MAX_DIMENSION
  ) {
    throw new RangeError(`GIF width and height must be integers between 1 and ${MAX_DIMENSION}`);
  }
  const pixelCount = width * height;
  if (pixelCount > MAX_PIXELS) {
    throw new RangeError(`GIF frame pixel count (${pixelCount}) exceeds limit of ${MAX_PIXELS}`);
  }

  const expectedByteLength = pixelCount * 4;
  let writer = new ByteWriter(pixelCount <= 4096 ? 12 : 16);
  let prevSource = new Uint32Array(pixelCount);
  let prevRendered = new Uint32Array(pixelCount);
  let indexBuf = new Uint8Array(pixelCount);
  let quantizer = new AdaptiveQuantizer(pixelCount);
  let gctMatcher = new PaletteMatcher(pixelCount);
  let lctMatcher = null;
  let lzw = new LzwEncoder();

  const gctPalRgb = new Int32Array(256);
  const lctPalRgb = new Int32Array(256);
  const usedGct = new Uint8Array(256);

  let gctCount = 0;
  let gctBits = 1;
  let frameCount = 0;
  let finished = false;

  // Cumulative timing error diffusion (Bresenham) to avoid drift at e.g. 8 fps (125 ms).
  let totalRequestedMs = 0;
  let totalEmittedCs = 0;

  // Position of the last emitted frame's 2-byte GCE delay field for merging identical frames.
  let lastGceDelayPos = -1;
  let lastGceDelayCs = 0;

  function nextDelayCs(delayMs) {
    totalRequestedMs += delayMs;
    const targetCs = Math.round(totalRequestedMs / 10);
    let cs = targetCs - totalEmittedCs;
    if (cs < 1) {
      cs = 1;
      totalEmittedCs += 1;
      if (totalRequestedMs < totalEmittedCs * 10) {
        totalRequestedMs = totalEmittedCs * 10;
      }
      return cs;
    }
    if (cs > MAX_DELAY_CS) {
      cs = MAX_DELAY_CS;
    }
    totalEmittedCs += cs;
    return cs;
  }

  function writeGce(delayCs, hasTransparency, transparentIdx) {
    writer.writeByte(0x21);
    writer.writeByte(0xf9);
    writer.writeByte(0x04);
    // Disposal method 1 (leave in place) | transparent color flag.
    writer.writeByte(hasTransparency ? 0x05 : 0x04);
    lastGceDelayPos = writer.totalBytes;
    lastGceDelayCs = delayCs;
    writer.writeU16LE(delayCs);
    writer.writeByte(hasTransparency ? transparentIdx : 0);
    writer.writeByte(0x00);
  }

  function emitNoopDelayFrame(delayCs) {
    // 1x1 transparent frame with tiny 2-entry LCT so it never depends on GCT occupancy.
    writeGce(delayCs, true, 0);
    writer.writeByte(0x2c);
    writer.writeU16LE(0);
    writer.writeU16LE(0);
    writer.writeU16LE(1);
    writer.writeU16LE(1);
    writer.writeByte(0x80); // LCT flag = 1, LCT size = 0 (2 entries)
    const tinyTable = new Uint8Array(6);
    writer.writeBytes(tinyTable, 6);
    indexBuf[0] = 0;
    lzw.encode(indexBuf, 1, 2, writer);
  }

  function extendLastFrameDelay(addCs) {
    let remaining = addCs;
    while (remaining > 0) {
      const room = MAX_DELAY_CS - lastGceDelayCs;
      if (room > 0) {
        const take = remaining < room ? remaining : room;
        lastGceDelayCs += take;
        writer.patchU16LE(lastGceDelayPos, lastGceDelayCs);
        remaining -= take;
      } else {
        const take = remaining < MAX_DELAY_CS ? remaining : MAX_DELAY_CS;
        emitNoopDelayFrame(take);
        remaining -= take;
      }
    }
  }

  function mergeIdenticalDelay(delayMs) {
    totalRequestedMs += delayMs;
    const targetCs = Math.round(totalRequestedMs / 10);
    const deltaCs = targetCs - totalEmittedCs;
    if (deltaCs > 0) {
      extendLastFrameDelay(deltaCs);
      totalEmittedCs += deltaCs;
    }
  }

  // Smooth-gradient-only selective ordered dithering: preserves razor-sharp
  // typography, crisp edges, and exact UI surfaces while breaking up contour bands
  // in quantized gradients.
  function mapPixelWithSmoothDither(rgba, width, height, x, y, off, rgb, matcher, forbiddenIdx) {
    const idx0 = matcher.nearest(rgb);
    const dist0 = matcher.lastDist;
    if (dist0 <= 12) return idx0;

    // Require smooth 2D neighborhood so crisp text edges and 1px UI borders are never dithered.
    if (x <= 0 || x + 1 >= width || y <= 0 || y + 1 >= height) {
      return idx0;
    }
    const r = (rgb >>> 16) & 0xff;
    const g = (rgb >>> 8) & 0xff;
    const b = rgb & 0xff;
    const lo = off - 4;
    const ro = off + 4;
    const stride = width << 2;
    const uo = off - stride;
    const doff = off + stride;

    if (
      Math.abs(r - rgba[lo]) > 10 || Math.abs(g - rgba[lo + 1]) > 10 || Math.abs(b - rgba[lo + 2]) > 10 ||
      Math.abs(r - rgba[ro]) > 10 || Math.abs(g - rgba[ro + 1]) > 10 || Math.abs(b - rgba[ro + 2]) > 10 ||
      Math.abs(r - rgba[uo]) > 10 || Math.abs(g - rgba[uo + 1]) > 10 || Math.abs(b - rgba[uo + 2]) > 10 ||
      Math.abs(r - rgba[doff]) > 10 || Math.abs(g - rgba[doff + 1]) > 10 || Math.abs(b - rgba[doff + 2]) > 10
    ) {
      return idx0;
    }

    const bayer = BAYER4_X2[((y & 3) << 2) | (x & 3)]; // -15..+15
    const amp = Math.min(8, Math.sqrt(dist0 / W_SUM) * 1.45);
    const delta = Math.round((bayer * amp) / 16);
    if (delta === 0) return idx0;

    const dr = clampByte(r + delta);
    const dg = clampByte(g + delta);
    const db = clampByte(b + delta);
    const dRgb = (dr << 16) | (dg << 8) | db;
    const idx1 = matcher.nearest(dRgb);
    if (idx1 === idx0 || idx1 === forbiddenIdx) return idx0;

    // Guard against jumping to a distant unrelated hue.
    if (colorDistSq(rgb, matcher.palRgb[idx1]) > dist0 * 3 + 48) {
      return idx0;
    }
    return idx1;
  }

  function encodeFirstFrame(rgba, delayMs) {
    const delayCs = nextDelayCs(delayMs);
    gctCount = quantizer.buildPalette(rgba, width, 0, 0, width, height, prevSource, true, 256, gctPalRgb);
    gctBits = tableBitsForCount(gctCount);
    gctMatcher.setPalette(gctPalRgb, gctCount);

    // Write GIF89a header + Logical Screen Descriptor + GCT + NETSCAPE2.0 loop.
    writer.writeBytes(GIF89A_HEADER);
    writer.writeU16LE(width);
    writer.writeU16LE(height);
    // Global Color Table Flag (0x80) | Color Resolution 8-bit (0x70) | GCT size (gctBits - 1).
    writer.writeByte(0x80 | 0x70 | (gctBits - 1));
    writer.writeByte(0x00); // Background color index
    writer.writeByte(0x00); // Pixel aspect ratio
    writeColorTable(writer, gctPalRgb, gctCount, gctBits);
    writer.writeBytes(NETSCAPE_LOOP_EXT);

    // Map full frame.
    let pIdx = 0;
    for (let y = 0; y < height; y++) {
      let off = (y * width) << 2;
      for (let x = 0; x < width; x++, pIdx++, off += 4) {
        const rgb = (rgba[off] << 16) | (rgba[off + 1] << 8) | rgba[off + 2];
        const idx = mapPixelWithSmoothDither(rgba, width, height, x, y, off, rgb, gctMatcher, -1);
        indexBuf[pIdx] = idx;
        prevSource[pIdx] = rgb;
        prevRendered[pIdx] = gctPalRgb[idx];
      }
    }

    writeGce(delayCs, false, 0);
    writer.writeByte(0x2c);
    writer.writeU16LE(0);
    writer.writeU16LE(0);
    writer.writeU16LE(width);
    writer.writeU16LE(height);
    writer.writeByte(0x00); // Use GCT, non-interlaced
    lzw.encode(indexBuf, pixelCount, gctBits, writer);
  }

  function encodeDeltaFrame(rgba, delayMs) {
    // Pass 1: find exact changed bounding box vs prevSource.
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    let changedCount = 0;

    let pIdx = 0;
    for (let y = 0; y < height; y++) {
      let off = (y * width) << 2;
      for (let x = 0; x < width; x++, pIdx++, off += 4) {
        const rgb = (rgba[off] << 16) | (rgba[off + 1] << 8) | rgba[off + 2];
        if (rgb !== prevSource[pIdx]) {
          changedCount++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (changedCount === 0) {
      mergeIdenticalDelay(delayMs);
      return;
    }

    const subX = minX;
    const subY = minY;
    const subW = maxX - minX + 1;
    const subH = maxY - minY + 1;
    const subPixels = subW * subH;
    const needTransparency = changedCount < subPixels;

    // Test whether the Global Color Table already represents all changed pixels faithfully.
    usedGct.fill(0, 0, 1 << gctBits);
    let canReuseGct = true;
    let usedGctCount = 0;

    for (let y = subY; y < subY + subH && canReuseGct; y++) {
      let rowIdx = y * width + subX;
      let off = rowIdx << 2;
      for (let x = 0; x < subW; x++, rowIdx++, off += 4) {
        const rgb = (rgba[off] << 16) | (rgba[off + 1] << 8) | rgba[off + 2];
        if (rgb === prevSource[rowIdx]) continue;
        const idx = gctMatcher.nearest(rgb);
        if (gctMatcher.lastDist > GCT_REUSE_MAX_DIST_SQ) {
          canReuseGct = false;
          break;
        }
        if (usedGct[idx] === 0) {
          usedGct[idx] = 1;
          usedGctCount++;
        }
      }
    }

    let gctTransparentIdx = -1;
    if (canReuseGct && needTransparency) {
      const gctTableSize = 1 << gctBits;
      // Prefer unused padding slots above gctCount first, then any unused GCT slot.
      for (let i = gctTableSize - 1; i >= 0; i--) {
        if (usedGct[i] === 0) {
          gctTransparentIdx = i;
          break;
        }
      }
      if (gctTransparentIdx === -1) {
        canReuseGct = false;
      }
    }

    // If GCT reuse is valid, check if a much narrower LCT would shrink LZW enough
    // to beat its small palette overhead (only when dirty box is medium/large with very few colors).
    if (canReuseGct && subPixels >= 2048) {
      const neededLctBits = tableBitsForCount(usedGctCount + (needTransparency ? 1 : 0));
      if (gctBits - neededLctBits >= 3 && neededLctBits <= 4) {
        canReuseGct = false;
      }
    }

    let useLct = !canReuseGct;
    let activeMatcher = gctMatcher;
    let activePalRgb = gctPalRgb;
    let activeBits = gctBits;
    let activeCount = gctCount;
    let transparentIdx = gctTransparentIdx;

    if (useLct) {
      const maxLctColors = needTransparency ? 255 : 256;
      activeCount = quantizer.buildPalette(
        rgba,
        width,
        subX,
        subY,
        subW,
        subH,
        prevSource,
        false,
        maxLctColors,
        lctPalRgb,
      );
      if (lctMatcher === null) {
        lctMatcher = new PaletteMatcher(pixelCount);
      }
      lctMatcher.setPalette(lctPalRgb, activeCount);
      activeMatcher = lctMatcher;
      activePalRgb = lctPalRgb;
      if (needTransparency) {
        transparentIdx = activeCount;
        activeBits = tableBitsForCount(activeCount + 1);
      } else {
        transparentIdx = 0;
        activeBits = tableBitsForCount(activeCount);
      }
    }

    const forbiddenIdx = needTransparency ? transparentIdx : -1;

    // Map sub-rectangle pixels into indexBuf and check whether any visible pixel actually changed.
    let outPos = 0;
    let visibleDiff = false;
    for (let y = subY; y < subY + subH; y++) {
      let rowIdx = y * width + subX;
      let off = rowIdx << 2;
      for (let x = subX; x < subX + subW; x++, rowIdx++, off += 4, outPos++) {
        const rgb = (rgba[off] << 16) | (rgba[off + 1] << 8) | rgba[off + 2];
        if (rgb === prevSource[rowIdx]) {
          indexBuf[outPos] = transparentIdx;
          continue;
        }
        const idx = mapPixelWithSmoothDither(rgba, width, height, x, y, off, rgb, activeMatcher, forbiddenIdx);
        const palRgb = activePalRgb[idx];
        if (palRgb !== prevRendered[rowIdx]) {
          visibleDiff = true;
        }
        indexBuf[outPos] = idx;
      }
    }

    // If quantization mapped every dirty pixel to the exact same rendered color already on screen,
    // merge timing without mutating prevSource so slow multi-frame ramps never drift.
    if (!visibleDiff) {
      mergeIdenticalDelay(delayMs);
      return;
    }

    // Commit prevSource and prevRendered for drawn pixels.
    outPos = 0;
    for (let y = subY; y < subY + subH; y++) {
      let rowIdx = y * width + subX;
      let off = rowIdx << 2;
      for (let x = 0; x < subW; x++, rowIdx++, off += 4, outPos++) {
        const rgb = (rgba[off] << 16) | (rgba[off + 1] << 8) | rgba[off + 2];
        if (rgb === prevSource[rowIdx]) continue;
        const idx = indexBuf[outPos];
        prevSource[rowIdx] = rgb;
        prevRendered[rowIdx] = activePalRgb[idx];
      }
    }

    const delayCs = nextDelayCs(delayMs);
    writeGce(delayCs, needTransparency, needTransparency ? transparentIdx : 0);
    writer.writeByte(0x2c);
    writer.writeU16LE(subX);
    writer.writeU16LE(subY);
    writer.writeU16LE(subW);
    writer.writeU16LE(subH);
    writer.writeByte(useLct ? (0x80 | (activeBits - 1)) : 0x00);
    if (useLct) {
      writeColorTable(writer, lctPalRgb, activeCount, activeBits);
    }
    lzw.encode(indexBuf, subPixels, activeBits, writer);
  }

  return {
    addFrame(rgba, delayMs) {
      if (finished) {
        throw new Error('Cannot add frame after GIF has been finished');
      }
      if (!isUint8OrClamped(rgba)) {
        throw new TypeError('Frame rgba must be a Uint8ClampedArray or Uint8Array');
      }
      if (rgba.length !== expectedByteLength) {
        throw new RangeError(
          `Frame rgba length (${rgba.length}) does not match expected ${expectedByteLength} bytes (${width}x${height}x4)`,
        );
      }
      if (typeof delayMs !== 'number' || !Number.isFinite(delayMs) || delayMs <= 0) {
        throw new RangeError('Frame delayMs must be a finite positive number');
      }
      if (delayMs > MAX_DELAY_MS) {
        throw new RangeError(`Frame delayMs (${delayMs}) exceeds GIF limit of ${MAX_DELAY_MS} ms`);
      }
      if (frameCount >= MAX_FRAMES) {
        throw new RangeError(`GIF frame count exceeds limit of ${MAX_FRAMES}`);
      }

      if (frameCount === 0) {
        encodeFirstFrame(rgba, delayMs);
      } else {
        encodeDeltaFrame(rgba, delayMs);
      }
      frameCount++;
    },

    finish() {
      if (finished) {
        throw new Error('GIF has already been finished');
      }
      if (frameCount === 0) {
        throw new Error('Cannot finish GIF with zero frames');
      }
      finished = true;
      writer.writeByte(0x3b); // GIF Trailer
      const out = writer.toUint8Array();

      // Release working buffers immediately.
      writer.release();
      writer = null;
      prevSource = null;
      prevRendered = null;
      indexBuf = null;
      quantizer = null;
      gctMatcher = null;
      lctMatcher = null;
      lzw = null;

      return out;
    },
  };
}
