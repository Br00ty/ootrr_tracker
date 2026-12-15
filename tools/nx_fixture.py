"""Writes a small test .nx (fab918 nxformat, wire 0.2), mirroring the writer in OOTRR's container/nx.rs tests.
zstd blocks are frames made of raw blocks (valid zstd, no compressor needed).
  python tools/nx_fixture.py out.nx [--zstd]"""
import hashlib, struct, sys

HEADER, CHECK_SIZE, KIND_DIR, KIND_FILE = 256, 16384, 1, 2


def crc32c(b):
    c = 0xFFFFFFFF
    for x in b:
        c ^= x
        for _ in range(8):
            c = (c >> 1) ^ 0x82F63B78 if c & 1 else c >> 1
    return c ^ 0xFFFFFFFF


def zraw(b):
    return b"\x28\xb5\x2f\xfd" + bytes([0xA0]) + struct.pack("<I", len(b)) + struct.pack("<I", (len(b) << 3) | 1)[:3] + b


class W:
    def __init__(s, zst):
        s.zst, s.pool, s.dirs, s.entries, s.files, s.refs, s.data, s.blocks = zst, bytearray(), [], [], [], [], bytearray(), []

    def file(s, b):
        first = len(s.refs)
        chunks = [b[i:i + (1 << 16)] for i in range(0, len(b), 1 << 16)]
        for c in chunks:
            while (8192 + len(s.data)) % 16: s.data.append(0)
            st = zraw(c) if s.zst else c
            s.blocks.append((8192 + len(s.data), len(st), len(c), 1 if s.zst else 0)); s.data += st; s.refs.append(len(s.blocks) - 1)
        s.files.append((len(b), first, len(chunks), hashlib.sha256(b).digest()))
        return len(s.files) - 1

    def dir(s, kids):
        me = len(s.dirs); s.dirs.append((0, 0)); rows = []
        for k in kids:
            rows.append((k[1], s.dir(k[2]), KIND_DIR) if k[0] == "d" else (k[1], s.file(k[2]), KIND_FILE))
        rows.sort()
        s.dirs[me] = (len(s.entries), len(rows))
        for n, t, k in rows:
            o = len(s.pool); s.pool += n.encode(); s.entries.append((o, len(n.encode()), t, k))
        return me


def pad8(v):
    while len(v) % 8: v.append(0)


def write(path, snaps, zst=False):
    w = W(zst); roots = [w.dir(t) for (_, _, t) in snaps]
    m = bytearray(96); dt = len(m)
    for f, c in w.dirs: m += struct.pack("<II", f, c) + bytes(8)
    pad8(m); ft = len(m)
    for s_, f, c, h in w.files: m += struct.pack("<QII", s_, f, c) + bytes([16, 0, 0, 0]) + h + bytes(12)
    pad8(m); et = len(m); m += bytes(len(w.entries) * 24); rt = len(m)
    for r in w.refs: m += struct.pack("<I", r)
    pad8(m); pt = len(m); m += w.pool; pad8(m)
    for i, (o, l, t, k) in enumerate(w.entries):
        m[et + i * 24: et + i * 24 + 24] = struct.pack("<QII", pt + o, l, t) + bytes([k]) + bytes(7)
    m[0:16] = b"NXMF" + struct.pack("<HHQ", 1, 96, len(m))
    m[16:32] = struct.pack("<4I", len(w.dirs), len(w.files), len(w.entries), len(w.refs))
    m[32:80] = struct.pack("<6Q", dt, ft, et, rt, pt, len(w.pool))
    c = bytearray(128); at = len(c)
    app = bytearray(80); app[0:8] = struct.pack("<Q", 0x01008CF01BAAC000); app[24:28] = struct.pack("<I", len(snaps)); c += app
    st = len(c)
    for (kind, ver, _), root in zip(snaps, roots):
        s_ = bytearray(120); s_[4] = kind; s_[8:16] = struct.pack("<II", ver, root); c += s_
    sp = len(c)
    c[0:16] = b"NXCT" + struct.pack("<HHQ", 1, 128, len(c))
    c[20:24] = struct.pack("<I", 1); c[28:32] = struct.pack("<I", len(snaps))
    c[48:56] = struct.pack("<Q", at); c[64:72] = struct.pack("<Q", st); c[96:104] = struct.pack("<Q", sp)
    idx, checks, first = bytearray(), bytearray(), 0
    for o, s_, l, k in w.blocks:
        idx += struct.pack("<QII", o, s_, l) + bytes([k, 0, 0, 0]) + struct.pack("<I", first)
        n = -(-l // CHECK_SIZE); checks += bytes(4 * n); first += n
    out = bytearray(8192) + w.data

    def a16(o):
        while len(o) % 16: o.append(0)
        return len(o)
    co = a16(out); out += c; mo = a16(out); out += m
    if w.blocks:
        io = a16(out); out += idx; ito = a16(out); out += checks
    else:
        io = ito = 0
    h = bytearray(HEADER); h[0:4] = b"NXAR"; h[6:8] = struct.pack("<H", 2); h[8:12] = struct.pack("<I", HEADER); h[12:14] = struct.pack("<H", 1)
    for o, v in [(16, len(out)), (24, co), (32, len(c)), (56, 8192 if w.blocks else 0), (64, len(w.data)), (72, mo), (80, len(m)), (88, io), (96, len(w.blocks)), (104, ito), (112, len(checks)), (216, 0)]:
        h[o:o + 8] = struct.pack("<Q", v)
    h[120:152] = hashlib.sha256(c).digest(); h[152:184] = hashlib.sha256(m).digest(); h[184:216] = hashlib.sha256(bytes(idx + checks)).digest()
    h[224:228] = struct.pack("<I", CHECK_SIZE); h[252:256] = struct.pack("<I", crc32c(h[:252]))
    out[0:HEADER] = h; out[4096:4096 + HEADER] = h
    open(path, "wb").write(out)


if __name__ == "__main__":
    big = bytes((i * 7) % 251 for i in range(200_000))
    base = [("d", "romfs", [("d", "UI", [("d", "Tex", [("d", "Icon", [("f", "Item_Boomerang.bntx.zs", b"BOOMERANG-OLD")])])])]), ("d", "exefs", [("f", "main", b"m0")])]
    upd = [("d", "romfs", [("d", "UI", [
        ("d", "Tex", [("d", "Icon", [("f", "Item_Boomerang.bntx.zs", b"BOOMERANG-NEW"), ("f", "Item_DinFire.bntx.zs", b"DINFIRE" + big)])]),
        ("d", "CustomTex", [("d", "Map", [("f", "KokiriForest_Child_00.bntx.zs", b"KF-MAP" * 1000)])])])]), ("d", "exefs", [("f", "main", b"m1")])]
    write(sys.argv[1], [(0, 0, base), (1, 131072, upd)], "--zstd" in sys.argv)
