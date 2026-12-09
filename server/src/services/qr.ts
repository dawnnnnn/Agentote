import { networkInterfaces } from "node:os";

// Spec-compliant, zero-dependency QR Code encoder (ISO/IEC 18004, Byte mode, ECC Level L, Versions 1..10)
// Supports up to 271 bytes — verified against Apple CoreImage CIDetectorTypeQRCode.

const VERSION_CAPACITY_L = [0, 17, 32, 53, 78, 106, 134, 154, 192, 230, 271];
const VERSION_EC_PER_BLOCK_L = [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18];
const VERSION_BLOCKS_L: Array<Array<[number, number]>> = [
  [],
  [[1, 19]],
  [[1, 34]],
  [[1, 55]],
  [[1, 80]],
  [[1, 108]],
  [[2, 68]],
  [[2, 78]],
  [[2, 97]],
  [[2, 116]],
  [[2, 68], [2, 69]],
];
const ALIGNMENT_PATTERNS: number[][] = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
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

function rsEncode(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const msg = new Uint8Array(data.length + ecCount);
  msg.set(data);
  for (let i = 0; i < data.length; i++) {
    const coef = msg[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        msg[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return msg.slice(data.length);
}

export function encodeQrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  let version = 0;
  for (let v = 1; v <= 10; v++) {
    if (bytes.length <= VERSION_CAPACITY_L[v]) {
      version = v;
      break;
    }
  }
  if (version === 0) {
    throw new Error("QR payload too long (max 271 bytes)");
  }

  const totalDataBytes = VERSION_BLOCKS_L[version].reduce(
    (sum, [count, dataLen]) => sum + count * dataLen,
    0
  );

  // Mode 0100 (byte), character count (8 bits for v1..9, 16 bits for v10)
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, version >= 10 ? 16 : 8);
  for (const b of bytes) pushBits(b, 8);

  const maxBits = totalDataBytes * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataCodewords = new Uint8Array(totalDataBytes);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    dataCodewords[byteIdx++] = b;
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (byteIdx < totalDataBytes) {
    dataCodewords[byteIdx++] = padBytes[padIdx++ % 2];
  }

  // Reed-Solomon blocks & interleaving
  const ecPerBlock = VERSION_EC_PER_BLOCK_L[version];
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (const [count, dataLen] of VERSION_BLOCKS_L[version]) {
    for (let c = 0; c < count; c++) {
      const block = dataCodewords.slice(offset, offset + dataLen);
      offset += dataLen;
      dataBlocks.push(block);
      ecBlocks.push(rsEncode(block, ecPerBlock));
    }
  }

  const finalCodewords: number[] = [];
  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxDataLen; i++) {
    for (const block of dataBlocks) {
      if (i < block.length) finalCodewords.push(block[i]);
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const block of ecBlocks) {
      finalCodewords.push(block[i]);
    }
  }

  const size = version * 4 + 17;
  const matrix: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const reserved: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  const setModule = (r: number, c: number, dark: boolean, isFunction = true) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    matrix[r][c] = dark;
    if (isFunction) reserved[r][c] = true;
  };

  // Finder patterns + separators
  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const inPattern = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const inBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setModule(r, c, inPattern && (inBorder || inCenter), true);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setModule(6, i, i % 2 === 0, true);
    setModule(i, 6, i % 2 === 0, true);
  }

  // Alignment patterns
  const alignCoords = ALIGNMENT_PATTERNS[version];
  for (const r of alignCoords) {
    for (const c of alignCoords) {
      if (reserved[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setModule(r + dr, c + dc, dark, true);
        }
      }
    }
  }

  // Dark module & reserve format info areas
  setModule(size - 8, 8, true, true);
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      reserved[8][i] = true;
      reserved[i][8] = true;
    }
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][size - 1 - i] = true;
    reserved[size - 1 - i][8] = true;
  }

  // Version info for v7..10 (BCH(18, 6))
  if (version >= 7) {
    let rem = version << 12;
    for (let i = 17; i >= 12; i--) {
      if ((rem >> i) & 1) rem ^= 0x1f25 << (i - 12);
    }
    const vBits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setModule(a, b, bit, true);
      setModule(b, a, bit, true);
    }
  }

  // Place data bits with Mask 0: (row + col) % 2 === 0
  const dataBits: number[] = [];
  for (const cw of finalCodewords) {
    for (let i = 7; i >= 0; i--) dataBits.push((cw >> i) & 1);
  }

  let bitIdx = 0;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col = 5;
    for (let step = 0; step < size; step++) {
      const row = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (reserved[row][c]) continue;
        const bit = bitIdx < dataBits.length ? dataBits[bitIdx++] === 1 : false;
        const masked = (row + c) % 2 === 0 ? !bit : bit;
        matrix[row][c] = masked;
      }
    }
    upward = !upward;
  }

  // ISO/IEC 18004 Format Info for ECC Level L (01) + Mask 0 (000): 0b111011111000100 (0x77C4)
  // Bit 14 (MSB) is placed first at (8,0) and (size-1,8); bit 0 (LSB) at (0,8) and (8,size-1).
  const formatBits = 0b111011111000100;
  const fBit = (indexFromLsb: number) => ((formatBits >> indexFromLsb) & 1) === 1;

  // Copy 1: around top-left finder
  setModule(8, 0, fBit(14), true);
  setModule(8, 1, fBit(13), true);
  setModule(8, 2, fBit(12), true);
  setModule(8, 3, fBit(11), true);
  setModule(8, 4, fBit(10), true);
  setModule(8, 5, fBit(9), true);
  setModule(8, 7, fBit(8), true);
  setModule(8, 8, fBit(7), true);
  setModule(7, 8, fBit(6), true);
  setModule(5, 8, fBit(5), true);
  setModule(4, 8, fBit(4), true);
  setModule(3, 8, fBit(3), true);
  setModule(2, 8, fBit(2), true);
  setModule(1, 8, fBit(1), true);
  setModule(0, 8, fBit(0), true);

  // Copy 2: bottom-left vertical (bits 14..8) and top-right horizontal (bits 7..0)
  for (let i = 0; i < 7; i++) {
    setModule(size - 1 - i, 8, fBit(14 - i), true);
  }
  for (let i = 0; i < 8; i++) {
    setModule(8, size - 8 + i, fBit(7 - i), true);
  }

  return matrix;
}

/**
 * Renders QR for dark-background macOS terminals using white blocks for light modules
 * and empty spaces for dark modules (with a white quiet zone) so iPhone scans it reliably.
 */
export function renderQrTerminal(text: string): string {
  const m = encodeQrMatrix(text);
  const quiet = 2;
  const n = m.length;
  const full = n + quiet * 2;
  const isLight = (r: number, c: number) => {
    const rr = r - quiet;
    const cc = c - quiet;
    if (rr < 0 || cc < 0 || rr >= n || cc >= n) return true;
    return !m[rr][cc];
  };

  const lines: string[] = [];
  for (let r = 0; r < full; r += 2) {
    let line = "";
    for (let c = 0; c < full; c++) {
      const top = isLight(r, c);
      const bot = r + 1 < full ? isLight(r + 1, c) : true;
      if (top && bot) line += "█";
      else if (top && !bot) line += "▀";
      else if (!top && bot) line += "▄";
      else line += " ";
    }
    lines.push(line);
  }
  return lines.join("\n");
}

export function renderQrSvg(text: string): string {
  const m = encodeQrMatrix(text);
  const quiet = 4;
  const n = m.length;
  const viewSize = n + quiet * 2;
  const rects: string[] = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (m[r][c]) {
        rects.push(`<rect x="${c + quiet}" y="${r + quiet}" width="1" height="1"/>`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewSize} ${viewSize}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><g fill="#000">${rects.join("")}</g></svg>`;
}

const VIRTUAL_IFACE_RE = /^(utun|tun|tap|wg|ppp|bridge|awdl|llw|docker|veth|lo)/i;

export function isClashFakeIp(ip: string): boolean {
  return ip.startsWith("198.18.") || ip.startsWith("198.19.");
}

export function isTailscaleIp(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4 || parts[0] !== "100") return false;
  const second = Number(parts[1]);
  return second >= 64 && second <= 127;
}

export function isPrivateLanIp(ip: string): boolean {
  if (ip.startsWith("192.168.") || ip.startsWith("10.")) return true;
  if (ip.startsWith("172.")) {
    const second = Number(ip.split(".")[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

export function pickBestIpFromInterfaces(
  nets: ReturnType<typeof networkInterfaces>
): string {
  let tailscaleIp: string | null = null;
  let primaryLanIp: string | null = null;
  let fallbackLanIp: string | null = null;

  for (const [iface, addrs] of Object.entries(nets)) {
    const isVirtual = VIRTUAL_IFACE_RE.test(iface);
    const isPrimaryEn = /^en\d+$/i.test(iface);

    for (const addr of addrs || []) {
      if (addr.family !== "IPv4" || addr.internal) continue;
      const ip = addr.address;
      if (isClashFakeIp(ip) || ip.startsWith("169.254.")) continue;

      if (isTailscaleIp(ip)) {
        if (!tailscaleIp) tailscaleIp = ip;
        continue;
      }

      if (isVirtual) continue;

      if (isPrimaryEn && isPrivateLanIp(ip) && !primaryLanIp) {
        primaryLanIp = ip;
      } else if (!fallbackLanIp) {
        fallbackLanIp = ip;
      }
    }
  }

  return tailscaleIp || primaryLanIp || fallbackLanIp || "127.0.0.1";
}

export function detectLanHubUrl(port: number): string {
  const host = pickBestIpFromInterfaces(networkInterfaces());
  return `http://${host}:${port}`;
}

export function detectBestHubUrl(port: number, publicUrlOverride?: string): string {
  const override = publicUrlOverride || process.env.AGENTOTE_PUBLIC_URL;
  if (override) {
    return override.replace(/\/$/, "");
  }
  return detectLanHubUrl(port);
}

export function buildPairingUri(
  hubUrl: string,
  token: string,
  extras?: { lanUrl?: string; hubId?: string; e2eKey?: string }
): string {
  let uri = `agentote://pair?url=${encodeURIComponent(hubUrl)}&token=${encodeURIComponent(token)}`;
  if (extras?.lanUrl && extras.lanUrl !== hubUrl) {
    uri += `&lanUrl=${encodeURIComponent(extras.lanUrl)}`;
  }
  if (extras?.hubId) {
    uri += `&hubId=${encodeURIComponent(extras.hubId)}`;
  }
  if (extras?.e2eKey) {
    uri += `&ek=${encodeURIComponent(extras.e2eKey)}`;
  }
  return uri;
}
