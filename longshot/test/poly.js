// UTF-8 TextEncoder/TextDecoder for QuickJS-ng (no WHATWG encoding API there)
if (typeof globalThis.TextEncoder === "undefined") {
  globalThis.TextEncoder = class { encode(s) { s = String(s); const o = []; for (let i = 0; i < s.length; i++) { let c = s.charCodeAt(i);
    if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) { const d = s.charCodeAt(i + 1); if (d >= 0xdc00 && d < 0xe000) { c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00); i++; } }
    if (c < 0x80) o.push(c); else if (c < 0x800) o.push(0xc0 | c >> 6, 0x80 | c & 63); else if (c < 0x10000) o.push(0xe0 | c >> 12, 0x80 | c >> 6 & 63, 0x80 | c & 63);
    else o.push(0xf0 | c >> 18, 0x80 | c >> 12 & 63, 0x80 | c >> 6 & 63, 0x80 | c & 63); } return new Uint8Array(o); } };
  globalThis.TextDecoder = class { decode(b) { if (!b) return ""; b = b instanceof Uint8Array ? b : new Uint8Array(b.buffer || b); let s = "";
    for (let i = 0; i < b.length;) { let c = b[i++]; if (c >= 0xf0) c = (c & 7) << 18 | (b[i++] & 63) << 12 | (b[i++] & 63) << 6 | b[i++] & 63;
      else if (c >= 0xe0) c = (c & 15) << 12 | (b[i++] & 63) << 6 | b[i++] & 63; else if (c >= 0xc0) c = (c & 31) << 6 | b[i++] & 63;
      s += String.fromCodePoint(c); } return s; } };
}
