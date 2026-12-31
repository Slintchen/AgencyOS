// QR Model 2, version 8, error correction M: 154 data + 88 parity codewords.
const SIZE = 49;
const BLOCK_LENGTHS = [38, 38, 39, 39];
const PARITY = 22;

// GF(256) with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1.
function multiply(a: number, b: number): number {
  let product = 0;
  while (b) {
    if (b & 1) product ^= a;
    a = (a << 1) ^ (a & 128 ? 0x11d : 0);
    b >>>= 1;
  }
  return product;
}

function generator(): number[] {
  // Multiply by (x + alpha^i) for each Reed-Solomon root, highest degree first.
  const polynomial = [1];
  let root = 1;
  for (let i = 0; i < PARITY; i++) {
    polynomial.push(0);
    for (let j = i + 1; j > 0; j--) polynomial[j] ^= multiply(root, polynomial[j - 1]);
    root = multiply(root, 2);
  }
  return polynomial;
}

function codewords(value: string): number[] {
  if (value.length > 152 || [...value].some((char) => char.charCodeAt(0) > 127)) {
    throw new RangeError("Pairing QR requires at most 152 ASCII bytes");
  }

  // Byte mode (0100), 8-bit count, ASCII bytes, 4-bit terminator.
  const data = [0x40 | (value.length >> 4)];
  let low = value.length & 15;
  for (const char of value) {
    const byte = char.charCodeAt(0);
    data.push((low << 4) | (byte >> 4));
    low = byte & 15;
  }
  data.push(low << 4);
  for (let i = 0; data.length < 154; i++) data.push(i % 2 ? 0x11 : 0xec);

  const divisor = generator();
  const blocks = BLOCK_LENGTHS.map((length) => data.splice(0, length));
  const checks = blocks.map((block) => {
    const remainder = new Array<number>(PARITY).fill(0);
    for (const byte of block) {
      const factor = byte ^ remainder[0];
      for (let j = 0; j < PARITY; j++) {
        remainder[j] = (remainder[j + 1] ?? 0) ^ multiply(factor, divisor[j + 1]);
      }
    }
    return remainder;
  });
  const result: number[] = [];
  for (const group of [blocks, checks]) {
    for (let i = 0; i < group[group.length - 1].length; i++) {
      for (const block of group) {
        if (i < block.length) result.push(block[i]);
      }
    }
  }
  return result;
}

type Template = (boolean | null)[][];

// null denotes a data module. Alignment patterns overwrite the timing lines.
function template(): Template {
  const grid: Template = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
  for (let i = 0; i < SIZE; i++) grid[6][i] = grid[i][6] = i % 2 === 0;
  const finders = [
    [3, 3],
    [45, 3],
    [3, 45],
  ];
  for (const [x, y] of finders) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        if (x + dx < 0 || x + dx >= SIZE || y + dy < 0 || y + dy >= SIZE) continue;
        const radius = Math.max(Math.abs(dx), Math.abs(dy));
        grid[y + dy][x + dx] = radius <= 1 || radius === 3;
      }
    }
  }
  for (const y of [6, 24, 42]) {
    for (const x of [6, 24, 42]) {
      if ((x === 6 && y !== 24) || (y === 6 && x !== 24)) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          grid[y + dy][x + dx] = Math.max(Math.abs(dx), Math.abs(dy)) !== 1;
        }
      }
    }
  }
  // Both copies of the BCH-encoded version 8 information.
  for (let i = 0; i < 18; i++) {
    const a = 38 + (i % 3);
    const b = Math.floor(i / 3);
    grid[a][b] = grid[b][a] = Boolean((0x085bc >> i) & 1);
  }
  grid[SIZE - 8][8] = true;
  return grid;
}

function format(grid: Template, mask: number) {
  // Level M has format prefix 00, followed by the three mask bits.
  let remainder = mask << 10;
  for (let i = 14; i >= 10; i--) {
    if ((remainder >> i) & 1) remainder ^= 0x537 << (i - 10);
  }
  const bits = ((mask << 10) | remainder) ^ 0x5412;
  for (let i = 0; i < 15; i++) {
    const dark = Boolean((bits >> i) & 1);
    if (i < 8) grid[i < 6 ? i : i + 1][8] = grid[8][SIZE - 1 - i] = dark;
    else grid[8][i === 8 ? 7 : 14 - i] = grid[SIZE - 15 + i][8] = dark;
  }
}

const masks: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function linePenalty(line: boolean[]): number {
  let score = 0;
  let run = 0;
  let window = 0;
  for (let i = 0; i < SIZE; i++) {
    run = line[i] === line[i - 1] ? run + 1 : 1;
    if (run >= 5) score += run === 5 ? 3 : 1;
    window = ((window << 1) | Number(line[i])) & 0x7ff;
    // Finder-like 1011101 next to four white modules in either direction.
    if (i >= 10 && (window === 0x05d || window === 0x5d0)) score += 40;
  }
  return score;
}

function penalty(grid: boolean[][]): number {
  let score = 0;
  let dark = 0;
  for (let y = 0; y < SIZE; y++) {
    score += linePenalty(grid[y]) + linePenalty(grid.map((row) => row[y]));
    for (let x = 0; x < SIZE; x++) {
      const color = grid[y][x];
      if (color) dark++;
      if (
        x &&
        y &&
        grid[y][x - 1] === color &&
        grid[y - 1][x] === color &&
        grid[y - 1][x - 1] === color
      ) {
        score += 3;
      }
    }
  }
  return score + 10 * Math.floor(Math.abs((dark * 20) / (SIZE * SIZE) - 10));
}

/** 49×49 modules, [row][column], true = dark. Render a four-module white margin. */
export function qrMatrix(value: string): boolean[][] {
  const bytes = codewords(value);
  const grid = template();
  let best: boolean[][] = [];
  let minimum = Infinity;
  masks.forEach((masked, mask) => {
    format(grid, mask);
    const candidate = grid.map((row) => row.map(Boolean));
    let bit = 0;
    let upwards = true;
    for (let right = SIZE - 1; right > 0; right -= 2) {
      if (right === 6) right--; // Skip the vertical timing line.
      for (let i = 0; i < SIZE; i++) {
        const y = upwards ? SIZE - 1 - i : i;
        for (let x = right; x >= right - 1; x--) {
          if (grid[y][x] !== null) continue;
          const dark = Boolean((bytes[bit >> 3] >> (7 - (bit % 8))) & 1);
          candidate[y][x] = dark !== masked(x, y);
          bit++;
        }
      }
      upwards = !upwards;
    }
    const score = penalty(candidate);
    if (score < minimum) {
      minimum = score;
      best = candidate;
    }
  });
  return best;
}
