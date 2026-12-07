/**
 * Zero-dependency ISO/IEC 18004 QR Code Version 5-M encoder (37x37 modules).
 * Capacity: up to 84 UTF-8 bytes (opaque 64-char hex credential tokens fit with margin).
 */

const SIZE = 37;
const DATA_CODEWORDS = 86;
const BLOCK_COUNT = 2;
const BLOCK_DATA = 43;
const BLOCK_EC = 24;
// ISO/IEC 18004 format string for EC level M (00) + mask pattern 0 (000): 0x5412
const FORMAT_BITS_M_MASK0 = 0x5412;

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(function initGf() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function buildRsGenerator(degree: number): Uint8Array {
  let poly: Uint8Array = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

const RS_GEN_24 = buildRsGenerator(BLOCK_EC);

function computeRsEc(data: Uint8Array): Uint8Array {
  const ec = new Uint8Array(BLOCK_EC);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ ec[0];
    for (let j = 0; j < BLOCK_EC - 1; j++) {
      ec[j] = ec[j + 1] ^ gfMul(RS_GEN_24[j + 1], factor);
    }
    ec[BLOCK_EC - 1] = gfMul(RS_GEN_24[BLOCK_EC], factor);
  }
  return ec;
}

function encodeDataCodewords(bytes: Uint8Array): Uint8Array {
  if (bytes.length > DATA_CODEWORDS - 2) {
    throw new Error(`QR Version 5-M payload exceeds 84 bytes (${bytes.length}).`);
  }
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  // Byte mode (0100) + 8-bit length
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  // Terminator up to 4 zero bits
  const maxBits = DATA_CODEWORDS * 8;
  const term = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < term; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const out = new Uint8Array(DATA_CODEWORDS);
  const byteCount = bits.length / 8;
  for (let i = 0; i < byteCount; i++) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i * 8 + j];
    out[i] = v;
  }
  for (let i = byteCount, pad = 0; i < DATA_CODEWORDS; i++, pad++) {
    out[i] = pad % 2 === 0 ? 0xec : 0x11;
  }
  return out;
}

export function encodeQrMatrix(payload: string): boolean[][] {
  const bytes = Buffer.from(payload, 'utf8');
  const data = encodeDataCodewords(bytes);

  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  for (let b = 0; b < BLOCK_COUNT; b++) {
    const slice = data.subarray(b * BLOCK_DATA, (b + 1) * BLOCK_DATA);
    dataBlocks.push(slice);
    ecBlocks.push(computeRsEc(slice));
  }

  const codewords: number[] = [];
  for (let i = 0; i < BLOCK_DATA; i++) {
    for (let b = 0; b < BLOCK_COUNT; b++) codewords.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < BLOCK_EC; i++) {
    for (let b = 0; b < BLOCK_COUNT; b++) codewords.push(ecBlocks[b][i]);
  }

  const modules: boolean[][] = Array.from({ length: SIZE }, () => Array(SIZE).fill(false));
  const reserved: boolean[][] = Array.from({ length: SIZE }, () => Array(SIZE).fill(false));

  const setFn = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= SIZE || c < 0 || c >= SIZE) return;
    modules[r][c] = dark;
    reserved[r][c] = true;
  };

  // Finder patterns + 1-module white separator
  const placeFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= SIZE || c < 0 || c >= SIZE) continue;
        const inBorder = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark =
          inBorder &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFn(r, c, dark);
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, SIZE - 7);
  placeFinder(SIZE - 7, 0);

  // Version 5 alignment pattern centered at (30, 30)
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
      setFn(30 + dr, 30 + dc, dark);
    }
  }

  // Timing patterns
  for (let i = 8; i < SIZE - 8; i++) {
    const dark = i % 2 === 0;
    setFn(6, i, dark);
    setFn(i, 6, dark);
  }

  // Dark module
  setFn(SIZE - 8, 8, true);

  // Reserve format info strips
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      reserved[8][i] = true;
      reserved[i][8] = true;
    }
  }
  for (let i = SIZE - 8; i < SIZE; i++) {
    reserved[8][i] = true;
    if (i >= SIZE - 7) reserved[i][8] = true;
  }

  // Place data + EC bits in standard zig-zag order with mask 0 ((r + c) % 2 === 0)
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let col = SIZE - 1; col >= 1; col -= 2) {
    if (col === 6) col = 5;
    for (let step = 0; step < SIZE; step++) {
      const row = upward ? SIZE - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (reserved[row][c]) continue;
        let bit = false;
        if (bitIdx < totalBits) {
          bit = ((codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) === 1;
          bitIdx++;
        }
        modules[row][c] = (row + c) % 2 === 0 ? !bit : bit;
      }
    }
    upward = !upward;
  }

  // Write 15-bit format information (MSB = bit 14 -> LSB = bit 0)
  const fBit = (i: number) => ((FORMAT_BITS_M_MASK0 >>> i) & 1) === 1;
  // Copy 1 around top-left finder
  const topLeftCoords: Array<[number, number]> = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  for (let i = 0; i < 15; i++) {
    const [r, c] = topLeftCoords[i];
    modules[r][c] = fBit(14 - i);
  }
  // Copy 2 around bottom-left and top-right finders
  const secondCoords: Array<[number, number]> = [
    [SIZE - 1, 8], [SIZE - 2, 8], [SIZE - 3, 8], [SIZE - 4, 8], [SIZE - 5, 8], [SIZE - 6, 8], [SIZE - 7, 8],
    [8, SIZE - 8], [8, SIZE - 7], [8, SIZE - 6], [8, SIZE - 5], [8, SIZE - 4], [8, SIZE - 3], [8, SIZE - 2], [8, SIZE - 1],
  ];
  for (let i = 0; i < 15; i++) {
    const [r, c] = secondCoords[i];
    modules[r][c] = fBit(14 - i);
  }

  return modules;
}
