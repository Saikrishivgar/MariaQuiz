/**
 * Pure TypeScript ISO/IEC 18004:2015 QR Code Matrix Encoder (Dependency-Free).
 *
 * Implements real, camera-scannable QR codes compatible with native iOS Camera
 * and Android Camera / Google Lens scanners:
 * - Encoding Mode: Byte Mode (`0100`, UTF-8 bytes)
 * - Error Correction Level: M (~15% codeword recovery, optimal density/resilience for URLs)
 * - Supported Versions: 1 through 10 (up to 213 UTF-8 bytes; join URLs typically use Version 3–5)
 * - Reed-Solomon Error Correction over GF(256) with primitive polynomial `x^8 + x^4 + x^3 + x^2 + 1` (`0x11D`)
 * - Complete Finder, Separator, Timing, Dark Module, and Alignment Pattern placement
 * - BCH(15, 5) Format Information & BCH(18, 6) Version Information encoding
 * - Evaluation of all 8 ISO/IEC 18004 data masks using the 4 standard penalty rules
 */

export interface EncodedQrMatrix {
  readonly version: number;
  readonly size: number;
  readonly maskPattern: number;
  readonly quietZoneModules: number;
  /** `modules[row][col] === true` means dark (black) module; `false` means light (white). */
  readonly modules: readonly (readonly boolean[])[];
}

interface VersionSpec {
  readonly version: number;
  readonly ecCodewordsPerBlock: number;
  readonly group1Blocks: number;
  readonly group1DataCodewords: number;
  readonly group2Blocks: number;
  readonly group2DataCodewords: number;
  readonly alignmentCenters: readonly number[];
}

/**
 * ISO/IEC 18004 Table 9 & Annex E specifications for Error Correction Level M (Versions 1–10).
 */
const VERSION_SPECS_EC_M: readonly VersionSpec[] = [
  {
    version: 1,
    ecCodewordsPerBlock: 10,
    group1Blocks: 1,
    group1DataCodewords: 16,
    group2Blocks: 0,
    group2DataCodewords: 0,
    alignmentCenters: [],
  },
  {
    version: 2,
    ecCodewordsPerBlock: 16,
    group1Blocks: 1,
    group1DataCodewords: 28,
    group2Blocks: 0,
    group2DataCodewords: 0,
    alignmentCenters: [6, 18],
  },
  {
    version: 3,
    ecCodewordsPerBlock: 26,
    group1Blocks: 1,
    group1DataCodewords: 44,
    group2Blocks: 0,
    group2DataCodewords: 0,
    alignmentCenters: [6, 22],
  },
  {
    version: 4,
    ecCodewordsPerBlock: 18,
    group1Blocks: 2,
    group1DataCodewords: 32,
    group2Blocks: 0,
    group2DataCodewords: 0,
    alignmentCenters: [6, 26],
  },
  {
    version: 5,
    ecCodewordsPerBlock: 24,
    group1Blocks: 2,
    group1DataCodewords: 43,
    group2Blocks: 0,
    group2DataCodewords: 0,
    alignmentCenters: [6, 30],
  },
  {
    version: 6,
    ecCodewordsPerBlock: 16,
    group1Blocks: 4,
    group1DataCodewords: 27,
    group2Blocks: 0,
    group2DataCodewords: 0,
    alignmentCenters: [6, 34],
  },
  {
    version: 7,
    ecCodewordsPerBlock: 18,
    group1Blocks: 4,
    group1DataCodewords: 31,
    group2Blocks: 0,
    group2DataCodewords: 0,
    alignmentCenters: [6, 22, 38],
  },
  {
    version: 8,
    ecCodewordsPerBlock: 22,
    group1Blocks: 2,
    group1DataCodewords: 38,
    group2Blocks: 2,
    group2DataCodewords: 39,
    alignmentCenters: [6, 24, 42],
  },
  {
    version: 9,
    ecCodewordsPerBlock: 22,
    group1Blocks: 3,
    group1DataCodewords: 36,
    group2Blocks: 2,
    group2DataCodewords: 37,
    alignmentCenters: [6, 26, 46],
  },
  {
    version: 10,
    ecCodewordsPerBlock: 26,
    group1Blocks: 4,
    group1DataCodewords: 43,
    group2Blocks: 1,
    group2DataCodewords: 44,
    alignmentCenters: [6, 28, 50],
  },
];

// Precompute GF(256) log/antilog tables with primitive polynomial 0x11D
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(function initGaloisField() {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if ((x & 0x100) !== 0) {
      x ^= 0x11d;
    }
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255] ?? 0;
  }
})();

function gfMultiply(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  const logSum = (GF_LOG[a] ?? 0) + (GF_LOG[b] ?? 0);
  return GF_EXP[logSum] ?? 0;
}

function buildReedSolomonDivisor(degree: number): Uint8Array {
  const result = new Uint8Array(degree);
  result[degree - 1] = 1;
  let root = 1;

  for (let i = 0; i < degree; i += 1) {
    for (let j = 0; j < degree; j += 1) {
      const multiplied = gfMultiply(result[j] ?? 0, root);
      result[j] = j + 1 < degree ? multiplied ^ (result[j + 1] ?? 0) : multiplied;
    }
    root = gfMultiply(root, 0x02);
  }
  return result;
}

function computeReedSolomonRemainder(
  data: Uint8Array,
  degree: number
): Uint8Array {
  const divisor = buildReedSolomonDivisor(degree);
  const remainder = new Uint8Array(degree);

  for (let i = 0; i < data.length; i += 1) {
    const factor = (data[i] ?? 0) ^ (remainder[0] ?? 0);
    remainder.copyWithin(0, 1);
    remainder[degree - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < degree; j += 1) {
        remainder[j] =
          (remainder[j] ?? 0) ^ gfMultiply(divisor[j] ?? 0, factor);
      }
    }
  }
  return remainder;
}

function getTotalDataCodewords(spec: VersionSpec): number {
  return (
    spec.group1Blocks * spec.group1DataCodewords +
    spec.group2Blocks * spec.group2DataCodewords
  );
}

function getCharCountBits(version: number): number {
  return version <= 9 ? 8 : 16;
}

function selectMinimumVersion(byteLength: number): VersionSpec {
  for (const spec of VERSION_SPECS_EC_M) {
    const capacityBits = getTotalDataCodewords(spec) * 8;
    const requiredBits = 4 + getCharCountBits(spec.version) + byteLength * 8;
    if (requiredBits <= capacityBits) {
      return spec;
    }
  }
  throw new Error(
    `QR payload length (${byteLength} bytes) exceeds supported Version 10 capacity.`
  );
}

function appendBits(
  bitBuffer: number[],
  value: number,
  numBits: number
): void {
  for (let i = numBits - 1; i >= 0; i -= 1) {
    bitBuffer.push((value >>> i) & 1);
  }
}

function buildDataCodewords(
  utf8Bytes: Uint8Array,
  spec: VersionSpec
): Uint8Array {
  const totalDataCodewords = getTotalDataCodewords(spec);
  const capacityBits = totalDataCodewords * 8;
  const bits: number[] = [];

  // 1. Byte mode indicator: 0100
  appendBits(bits, 0b0100, 4);

  // 2. Character count indicator
  appendBits(bits, utf8Bytes.length, getCharCountBits(spec.version));

  // 3. Payload bytes
  for (let i = 0; i < utf8Bytes.length; i += 1) {
    appendBits(bits, utf8Bytes[i] ?? 0, 8);
  }

  // 4. Terminator (up to 4 zero bits)
  const terminatorLength = Math.min(4, capacityBits - bits.length);
  appendBits(bits, 0, terminatorLength);

  // 5. Pad to byte boundary
  const padZeroBits = (8 - (bits.length % 8)) % 8;
  appendBits(bits, 0, padZeroBits);

  // 6. Pad alternating 0xEC and 0x11 codewords to fill capacity
  const padBytes = [0xec, 0x11] as const;
  let padIdx = 0;
  while (bits.length < capacityBits) {
    appendBits(bits, padIdx % 2 === 0 ? padBytes[0] : padBytes[1], 8);
    padIdx += 1;
  }

  const codewords = new Uint8Array(totalDataCodewords);
  for (let i = 0; i < totalDataCodewords; i += 1) {
    let byte = 0;
    for (let b = 0; b < 8; b += 1) {
      byte = (byte << 1) | (bits[i * 8 + b] ?? 0);
    }
    codewords[i] = byte;
  }
  return codewords;
}

function interleaveCodewordsWithEc(
  dataCodewords: Uint8Array,
  spec: VersionSpec
): Uint8Array {
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;

  for (let i = 0; i < spec.group1Blocks; i += 1) {
    const block = dataCodewords.slice(offset, offset + spec.group1DataCodewords);
    offset += spec.group1DataCodewords;
    dataBlocks.push(block);
    ecBlocks.push(computeReedSolomonRemainder(block, spec.ecCodewordsPerBlock));
  }

  for (let i = 0; i < spec.group2Blocks; i += 1) {
    const block = dataCodewords.slice(offset, offset + spec.group2DataCodewords);
    offset += spec.group2DataCodewords;
    dataBlocks.push(block);
    ecBlocks.push(computeReedSolomonRemainder(block, spec.ecCodewordsPerBlock));
  }

  const maxDataBlockLength = Math.max(
    spec.group1DataCodewords,
    spec.group2DataCodewords
  );
  const totalBlocks = spec.group1Blocks + spec.group2Blocks;
  const totalCodewords =
    dataCodewords.length + totalBlocks * spec.ecCodewordsPerBlock;
  const interleaved = new Uint8Array(totalCodewords);
  let pos = 0;

  // Interleave data codewords across blocks
  for (let col = 0; col < maxDataBlockLength; col += 1) {
    for (const block of dataBlocks) {
      if (col < block.length) {
        interleaved[pos] = block[col] ?? 0;
        pos += 1;
      }
    }
  }

  // Interleave error correction codewords across blocks
  for (let col = 0; col < spec.ecCodewordsPerBlock; col += 1) {
    for (const ecBlock of ecBlocks) {
      interleaved[pos] = ecBlock[col] ?? 0;
      pos += 1;
    }
  }

  return interleaved;
}

function computeFormatBitsEcLevelM(maskPattern: number): number {
  // Error Correction Level M indicator is `00` (0)
  const data = (0b00 << 3) | (maskPattern & 0b111);
  let rem = data << 10;
  for (let i = 14; i >= 10; i -= 1) {
    if (((rem >>> i) & 1) !== 0) {
      rem ^= 0x537 << (i - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version: number): number {
  let rem = version << 12;
  for (let i = 17; i >= 12; i -= 1) {
    if (((rem >>> i) & 1) !== 0) {
      rem ^= 0x1f25 << (i - 12);
    }
  }
  return (version << 12) | rem;
}

function shouldInvertForMask(
  maskPattern: number,
  row: number,
  col: number
): boolean {
  switch (maskPattern) {
    case 0:
      return (row + col) % 2 === 0;
    case 1:
      return row % 2 === 0;
    case 2:
      return col % 3 === 0;
    case 3:
      return (row + col) % 3 === 0;
    case 4:
      return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5:
      return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6:
      return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    case 7:
      return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function setGridCell(grid: boolean[][], r: number, c: number, val: boolean): void {
  const row = grid[r];
  if (row && c >= 0 && c < row.length) {
    row[c] = val;
  }
}

function getGridCell(
  grid: readonly (readonly boolean[])[],
  r: number,
  c: number
): boolean {
  return grid[r]?.[c] ?? false;
}

function drawFunctionPatterns(
  modules: boolean[][],
  isFunction: boolean[][],
  spec: VersionSpec
): void {
  const size = modules.length;

  const setFunctionModule = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    setGridCell(modules, r, c, dark);
    setGridCell(isFunction, r, c, true);
  };

  const drawFinderWithSeparator = (topRow: number, leftCol: number) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const isSeparator = dr === -1 || dr === 7 || dc === -1 || dc === 7;
        const isOuterRing = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const isInnerSquare = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        const dark = !isSeparator && (isOuterRing || isInnerSquare);
        setFunctionModule(topRow + dr, leftCol + dc, dark);
      }
    }
  };

  // 1. Three 7x7 finder patterns + 1-module white separators
  drawFinderWithSeparator(0, 0);
  drawFinderWithSeparator(0, size - 7);
  drawFinderWithSeparator(size - 7, 0);

  // 2. Timing patterns on row 6 and col 6
  for (let i = 8; i < size - 8; i += 1) {
    setFunctionModule(6, i, i % 2 === 0);
    setFunctionModule(i, 6, i % 2 === 0);
  }

  // 3. Alignment patterns (5x5) skipping overlap with the 3 finder corners
  const centers = spec.alignmentCenters;
  for (let rIdx = 0; rIdx < centers.length; rIdx += 1) {
    for (let cIdx = 0; cIdx < centers.length; cIdx += 1) {
      const isFinderCorner =
        (rIdx === 0 && cIdx === 0) ||
        (rIdx === 0 && cIdx === centers.length - 1) ||
        (rIdx === centers.length - 1 && cIdx === 0);
      if (isFinderCorner) continue;

      const centerR = centers[rIdx];
      const centerC = centers[cIdx];
      if (centerR === undefined || centerC === undefined) continue;

      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunctionModule(centerR + dr, centerC + dc, dist !== 1);
        }
      }
    }
  }

  // 4. Always-dark module and reserved format information slots
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      setFunctionModule(8, i, false);
      setFunctionModule(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i += 1) {
    setFunctionModule(8, size - 1 - i, false);
  }
  for (let i = 0; i < 7; i += 1) {
    setFunctionModule(size - 1 - i, 8, false);
  }
  setFunctionModule(size - 8, 8, true); // Dark module at (4 * V + 9, 8)

  // 5. Version information blocks (Versions >= 7)
  if (spec.version >= 7) {
    const versionBits = computeVersionBits(spec.version);
    for (let i = 0; i < 18; i += 1) {
      const dark = ((versionBits >>> i) & 1) === 1;
      const a = i % 3;
      const b = Math.floor(i / 3);
      setFunctionModule(size - 11 + a, b, dark);
      setFunctionModule(b, size - 11 + a, dark);
    }
  }
}

function writeFormatBits(modules: boolean[][], maskPattern: number): void {
  const size = modules.length;
  const bits = computeFormatBitsEcLevelM(maskPattern);

  // Copy 1: around top-left finder
  for (let i = 0; i <= 5; i += 1) {
    setGridCell(modules, i, 8, ((bits >>> i) & 1) === 1);
  }
  setGridCell(modules, 7, 8, ((bits >>> 6) & 1) === 1);
  setGridCell(modules, 8, 8, ((bits >>> 7) & 1) === 1);
  setGridCell(modules, 8, 7, ((bits >>> 8) & 1) === 1);
  for (let i = 9; i < 15; i += 1) {
    setGridCell(modules, 8, 14 - i, ((bits >>> i) & 1) === 1);
  }

  // Copy 2: top-right horizontal & bottom-left vertical
  for (let i = 0; i < 8; i += 1) {
    setGridCell(modules, 8, size - 1 - i, ((bits >>> i) & 1) === 1);
  }
  for (let i = 8; i < 15; i += 1) {
    setGridCell(modules, size - 15 + i, 8, ((bits >>> i) & 1) === 1);
  }
  // Ensure dark module stays dark
  setGridCell(modules, size - 8, 8, true);
}

function placeCodewordsZigzag(
  modules: boolean[][],
  isFunction: boolean[][],
  allCodewords: Uint8Array
): void {
  const size = modules.length;
  let bitIdx = 0;
  const totalBits = allCodewords.length * 8;

  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) {
      right = 5; // Skip vertical timing column
    }
    for (let vert = 0; vert < size; vert += 1) {
      const r = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j += 1) {
        const c = right - j;
        if (!getGridCell(isFunction, r, c)) {
          let dark = false;
          if (bitIdx < totalBits) {
            const byte = allCodewords[bitIdx >>> 3] ?? 0;
            dark = ((byte >>> (7 - (bitIdx & 7))) & 1) === 1;
            bitIdx += 1;
          }
          setGridCell(modules, r, c, dark);
        }
      }
    }
    upward = !upward;
  }
}

function computePenaltyScore(modules: readonly (readonly boolean[])[]): number {
  const size = modules.length;
  let penalty = 0;

  // Rule 1: Adjacent runs of >= 5 identical modules in rows and columns
  const scoreLineRuns = (getCell: (idx: number) => boolean) => {
    let runColor = getCell(0);
    let runLen = 1;
    for (let i = 1; i < size; i += 1) {
      const c = getCell(i);
      if (c === runColor) {
        runLen += 1;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else {
        runColor = c;
        runLen = 1;
      }
    }
  };

  for (let r = 0; r < size; r += 1) {
    scoreLineRuns((c) => getGridCell(modules, r, c));
  }
  for (let c = 0; c < size; c += 1) {
    scoreLineRuns((r) => getGridCell(modules, r, c));
  }

  // Rule 2: 2x2 blocks of identical color
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const color = getGridCell(modules, r, c);
      if (
        color === getGridCell(modules, r, c + 1) &&
        color === getGridCell(modules, r + 1, c) &&
        color === getGridCell(modules, r + 1, c + 1)
      ) {
        penalty += 3;
      }
    }
  }

  // Rule 3: Finder-like 1:1:3:1:1 patterns preceded or followed by 4 light modules
  const p1 = [
    true,
    false,
    true,
    true,
    true,
    false,
    true,
    false,
    false,
    false,
    false,
  ] as const;
  const p2 = [
    false,
    false,
    false,
    false,
    true,
    false,
    true,
    true,
    true,
    false,
    true,
  ] as const;

  const matchesFinderLike = (
    getCell: (idx: number) => boolean,
    start: number
  ) => {
    let m1 = true;
    let m2 = true;
    for (let k = 0; k < 11; k += 1) {
      const val = getCell(start + k);
      if (val !== p1[k]) m1 = false;
      if (val !== p2[k]) m2 = false;
      if (!m1 && !m2) return false;
    }
    return true;
  };

  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c <= size - 11; c += 1) {
      if (matchesFinderLike((idx) => getGridCell(modules, r, idx), c)) {
        penalty += 40;
      }
    }
  }
  for (let c = 0; c < size; c += 1) {
    for (let r = 0; r <= size - 11; r += 1) {
      if (matchesFinderLike((idx) => getGridCell(modules, idx, c), r)) {
        penalty += 40;
      }
    }
  }

  // Rule 4: Balance of dark to total modules
  let darkCount = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (getGridCell(modules, r, c)) darkCount += 1;
    }
  }
  const total = size * size;
  const fivePercentSteps = Math.floor(
    (Math.abs(darkCount * 20 - total * 10) + total - 1) / total
  );
  penalty += Math.max(0, fivePercentSteps - 1) * 10;

  return penalty;
}

/**
 * Encodes a string payload into a standards-compliant ISO/IEC 18004 QR Code matrix.
 */
export function encodeQrCodeMatrix(
  payload: string,
  quietZoneModules = 4
): EncodedQrMatrix {
  const trimmed = payload.trim();
  if (!trimmed) {
    throw new Error("QR payload cannot be empty.");
  }

  const utf8Bytes = new TextEncoder().encode(trimmed);
  const spec = selectMinimumVersion(utf8Bytes.length);
  const size = 17 + 4 * spec.version;

  const dataCodewords = buildDataCodewords(utf8Bytes, spec);
  const fullCodewords = interleaveCodewordsWithEc(dataCodewords, spec);

  const baseModules: boolean[][] = Array.from({ length: size }, () =>
    Array<boolean>(size).fill(false)
  );
  const isFunction: boolean[][] = Array.from({ length: size }, () =>
    Array<boolean>(size).fill(false)
  );

  drawFunctionPatterns(baseModules, isFunction, spec);
  placeCodewordsZigzag(baseModules, isFunction, fullCodewords);

  let bestMask = 0;
  let bestPenalty = Number.POSITIVE_INFINITY;
  let bestMatrix: boolean[][] = baseModules;

  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = baseModules.map((row, r) =>
      row.map((cell, c) =>
        !getGridCell(isFunction, r, c) && shouldInvertForMask(mask, r, c)
          ? !cell
          : cell
      )
    );
    writeFormatBits(candidate, mask);
    const penalty = computePenaltyScore(candidate);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMask = mask;
      bestMatrix = candidate;
    }
  }

  return {
    version: spec.version,
    size,
    maskPattern: bestMask,
    quietZoneModules: Math.max(4, quietZoneModules),
    modules: bestMatrix,
  };
}
