// The game's map pictures, made in the mod: a map's texture (UI/CustomTex/Map/..., read from the player's own game by
// the mod's script with longshot/romfs) sampled into a grid, its colours cut to a few, and drawn as rectangles on the
// tracker's map Canvas. A mod can show only its own PNG files as pictures, and the tracker ships none of the game's.
//
// Runs in the worker: unpacking a map (zstd) takes about 0.3 s and sampling it about 2 s on the game's script engine.

const ASTC_CELLS = [[4, 4], [5, 4], [5, 5], [6, 5], [6, 6], [8, 5], [8, 6], [8, 8], [10, 5], [10, 6], [10, 8], [10, 10], [12, 10], [12, 12]];
// Tegra block-linear address of a 16-byte block (texdec.js's addr)
function addr(x, y, wb, gobs) {
  const stride = Math.ceil(wb / 4), rob = 8 * gobs;
  return Math.floor(y / rob) * 512 * gobs * stride + (x >> 2) * 512 * gobs + Math.floor((y % rob) / 8) * 512
    + (y & 1) * 16 + ((y >> 1) & 1) * 32 + (x & 1) * 64 + ((y >> 2) & 1) * 128 + ((x >> 1) & 1) * 256;
}

/** One pixel per cell of a W x H grid over the texture, RGBA: the block under each cell's middle, decoded once. */
function sample(T, b, t, W, H) {
  const k = t.fmt >> 8;
  if (k < 0x2d || k > 0x3a) throw new Error(`the map's texture format ${t.fmt.toString(16)} is not read`);
  const [cw, ch] = ASTC_CELLS[k - 0x2d], srgb = (t.fmt & 0xff) === 6;
  const wb = Math.ceil(t.w / cw), data = b.subarray(t.off);
  const px = new Uint8Array(144 * 4), blk = new Uint8Array(16), out = new Uint8Array(W * H * 4);
  let last = -1;
  for (let j = 0; j < H; j++) {
    const y = Math.min(t.h - 1, Math.floor(((j + 0.5) * t.h) / H)), by = (y / ch) | 0;
    for (let i = 0; i < W; i++) {
      const x = Math.min(t.w - 1, Math.floor(((i + 0.5) * t.w) / W)), bx = (x / cw) | 0;
      const a = addr(bx, by, wb, t.gobs);
      if (a !== last) {
        for (let q = 0; q < 16; q++) blk[q] = data[a + q];
        if (!T.astcBlock(blk, cw, ch, srgb, px)) px.fill(0);
        last = a;
      }
      const s = ((y % ch) * cw + (x % cw)) * 4, d = (j * W + i) * 4;
      out[d] = px[s]; out[d + 1] = px[s + 1]; out[d + 2] = px[s + 2]; out[d + 3] = px[s + 3];
    }
  }
  return out;
}

/** The colours cut to at most k: the commonest of a 5-bit-a-channel histogram, refined by a few rounds of k-means. */
function palette(rgba, k) {
  const hist = new Map();
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue;
    const key = ((rgba[i] >> 3) << 10) | ((rgba[i + 1] >> 3) << 5) | (rgba[i + 2] >> 3);
    hist.set(key, (hist.get(key) || 0) + 1);
  }
  const bins = [...hist].map(([key, n]) => [((key >> 10) << 3) + 4, (((key >> 5) & 31) << 3) + 4, ((key & 31) << 3) + 4, n]);
  bins.sort((a, b) => b[3] - a[3]);
  // seeds: the commonest bins that are not too close to one taken already
  const cs = [];
  for (const b of bins) {
    if (cs.length >= k) break;
    if (cs.every((c) => Math.abs(c[0] - b[0]) + Math.abs(c[1] - b[1]) + Math.abs(c[2] - b[2]) > 24)) cs.push([b[0], b[1], b[2]]);
  }
  for (const b of bins) { if (cs.length >= k) break; if (!cs.some((c) => c[0] === b[0] && c[1] === b[1] && c[2] === b[2])) cs.push([b[0], b[1], b[2]]); }
  const near = (r, g, b) => { let best = 0, bd = Infinity; for (let i = 0; i < cs.length; i++) { const c = cs[i], d = (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2; if (d < bd) { bd = d; best = i; } } return best; };
  for (let round = 0; round < 4; round++) {
    const sum = cs.map(() => [0, 0, 0, 0]);
    for (const b of bins) { const s = sum[near(b[0], b[1], b[2])]; s[0] += b[0] * b[3]; s[1] += b[1] * b[3]; s[2] += b[2] * b[3]; s[3] += b[3]; }
    for (let i = 0; i < cs.length; i++) if (sum[i][3]) cs[i] = [sum[i][0] / sum[i][3], sum[i][1] / sum[i][3], sum[i][2] / sum[i][3]];
  }
  return { cs: cs.map((c) => c.map((v) => Math.max(0, Math.min(255, Math.round(v))))), near };
}

/** Rectangles of one colour each: each row's runs, a run the same as the one above it grown down. */
function rects(idx, W, H, n) {
  const out = Array.from({ length: n }, () => []);
  let open = new Map();   // "x0,x1,c" → its rect [x, y, w, h]
  let count = 0;
  for (let y = 0; y < H; y++) {
    const next = new Map();
    for (let x = 0; x < W;) {
      const c = idx[y * W + x];
      let x2 = x + 1;
      while (x2 < W && idx[y * W + x2] === c) x2++;
      if (c >= 0) {
        const key = `${x},${x2},${c}`, r = open.get(key);
        if (r) { r[3]++; next.set(key, r); } else { const nr = [x, y, x2 - x, 1]; out[c].push(nr); next.set(key, nr); count++; }
      }
      x = x2;
    }
    open = next;
  }
  return { out, count };
}

/**
 * A map's mosaic from its .bntx.zs file's bytes: { w, h, colors: ["#rrggbb"...], rects: [[x, y, w, h, ...] a colour] }
 * in grid cells, at most `most` rectangles (fewer cells or colours until it fits).
 */
export function mosaic(T, zs, most = 8000) {
  const b = T.decompress(zs);
  const t = T.bntx(b).find((x) => x.w >= 64 && x.h >= 64);
  if (!t) throw new Error("the file holds no map picture");
  // (sampled once, at the finest grid: a coarser one takes its pixels from it)
  const W0 = 280, H0 = Math.round((W0 * t.h) / t.w), full = sample(T, b, t, W0, H0);
  for (const [W, k] of [[280, 32], [240, 28], [200, 24], [160, 20], [120, 16]]) {
    const H = Math.round((W * t.h) / t.w);
    let rgba = full;
    if (W !== W0) {
      rgba = new Uint8Array(W * H * 4);
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        const s = (Math.min(H0 - 1, Math.floor(((j + 0.5) * H0) / H)) * W0 + Math.min(W0 - 1, Math.floor(((i + 0.5) * W0) / W))) * 4, d = (j * W + i) * 4;
        rgba[d] = full[s]; rgba[d + 1] = full[s + 1]; rgba[d + 2] = full[s + 2]; rgba[d + 3] = full[s + 3];
      }
    }
    const { cs, near } = palette(rgba, k);
    const idx = new Int16Array(W * H);
    const memo = new Map();
    for (let i = 0, p = 0; i < idx.length; i++, p += 4) {
      if (rgba[p + 3] < 128) { idx[i] = -1; continue; }
      const key = (rgba[p] << 16) | (rgba[p + 1] << 8) | rgba[p + 2];
      let c = memo.get(key);
      if (c === undefined) { c = near(rgba[p], rgba[p + 1], rgba[p + 2]); memo.set(key, c); }
      idx[i] = c;
    }
    const r = rects(idx, W, H, cs.length);
    if (r.count <= most || W === 120) {
      const hex = (v) => v.toString(16).padStart(2, "0");
      return { w: W, h: H, colors: cs.map((c) => `#${hex(c[0])}${hex(c[1])}${hex(c[2])}`), rects: r.out.map((list) => list.flat()), count: r.count };
    }
  }
  return null;
}

/** base64 (the mod sends a file's bytes to the worker as text: its messages are JSON values) */
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_OF = (() => { const t = new Int16Array(128).fill(-1); for (let i = 0; i < 64; i++) t[B64.charCodeAt(i)] = i; return t; })();
export function fromBase64(parts) {
  const total = parts.reduce((n, s) => n + s.length, 0);
  const out = new Uint8Array(Math.floor((total * 3) / 4));
  let o = 0, acc = 0, bits = 0;
  for (const s of parts) for (let i = 0; i < s.length; i++) {
    const v = B64_OF[s.charCodeAt(i)];
    if (v < 0) continue;
    acc = ((acc << 6) | v) & 0xffffff; bits += 6;
    if (bits >= 8) { bits -= 8; out[o++] = (acc >> bits) & 255; }
  }
  return out.subarray(0, o);
}
export function toBase64(u8, from = 0, to = u8.length) {
  let s = "";
  let i = from;
  for (; i + 2 < to; i += 3) {
    const n = (u8[i] << 16) | (u8[i + 1] << 8) | u8[i + 2];
    s += B64[n >> 18] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
  }
  if (i < to) {
    const n = (u8[i] << 16) | ((i + 1 < to ? u8[i + 1] : 0) << 8);
    s += B64[n >> 18] + B64[(n >> 12) & 63] + (i + 1 < to ? B64[(n >> 6) & 63] : "=") + "=";
  }
  return s;
}
