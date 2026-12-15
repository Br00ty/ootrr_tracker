"""Writes a small test .nup (a55uka NUP SPEC v1), mirroring OOTRR's container/fixture.rs.
Codec 1 files are stored as a zstd frame made of one raw block (valid zstd, no compressor needed)."""
import hashlib, struct, sys

HEADER, TOC_HEAD, PKG, DIR, FILE, NONE = 0x80, 0x30, 0x40, 0x18, 0x50, 0xFFFFFFFF


def zraw(b):
    # frame: magic, FHD (single segment, 4-byte content size), size, then raw blocks (last bit on the final one)
    out = bytearray(b"\x28\xb5\x2f\xfd") + bytes([0xA0]) + struct.pack("<I", len(b))
    chunks = [b[i:i + 100000] for i in range(0, len(b), 100000)] or [b""]
    for i, c in enumerate(chunks):
        last = i == len(chunks) - 1
        hdr = (len(c) << 3) | (0 << 1) | (1 if last else 0)
        out += struct.pack("<I", hdr)[:3] + c
    return bytes(out)


def write(path, pkgs):
    """pkgs: [(title_id, version, kind, flags, romfs_items, exefs_items)]; items: ('d', name, [items]) or ('f', name, bytes, codec1)"""
    pool, dirs, files, kids = bytearray(), [], [], []

    def add(s):
        o = len(pool); pool.extend(s.encode()); return (o, len(s.encode()))

    def put(items, name):
        o, l = add(name); me = len(dirs); dirs.append([o, l, None]); kids.append([])
        for it in items:
            if it[0] == "d":
                kids[me].append((True, put(it[2], it[1])))
            else:
                o2, l2 = add(it[1]); files.append((o2, l2, it[2], it[3])); kids[me].append((False, len(files) - 1))
        return me

    roots = []
    for (_, _, _, _, rom, exe) in pkgs:
        root = put([], "")
        r = put(rom, "romfs") if rom else None
        e = put(exe, "exefs") if exe else None
        for x in (r, e):
            if x is not None: kids[root].append((True, x))
        roots.append((root, r, e))
    dc = len(dirs); children = []
    for i, k in enumerate(kids):
        dirs[i][2] = (len(children), len(k))
        children += [j if d else dc + j for d, j in k]
    head = TOC_HEAD + len(pkgs) * PKG + len(dirs) * DIR + len(files) * FILE + len(children) * 4
    toc_size = head + len(pool)
    blob = -(-(HEADER + toc_size) // 16) * 16
    data, ext = bytearray(), []
    for (_, _, b, z) in files:
        if not b: ext.append((0, 0, 0)); continue
        while (blob + len(data)) % 16: data.append(0)
        st = zraw(b) if z else b
        ext.append((blob + len(data), len(st), 1 if z else 0)); data += st
    toc = bytearray(b"TOC\x01") + struct.pack("<I", len(pkgs)) + struct.pack("<5Q", len(dirs), len(files), head, len(pool), 0)
    for (title, ver, kind, flags, _, _), (root, r, e) in zip(pkgs, roots):
        p = struct.pack("<Q4I", title, root, NONE if e is None else e, NONE if r is None else r, ver) + bytes([kind, flags]) + bytes(6)
        toc += p.ljust(PKG, b"\0")
    for o, l, (f, c) in dirs:
        toc += struct.pack("<4I", o, l, f, c) + bytes(8)
    for (o, l, b, _), (eo, es, c) in zip(files, ext):
        toc += (struct.pack("<2I3Q", o, l, len(b), eo, es) + hashlib.sha256(b).digest() + bytes([c])).ljust(FILE, b"\0")
    for c in children: toc += struct.pack("<I", c)
    toc += pool
    assert len(toc) == toc_size
    total = blob + len(data)
    hdr = b"NUP\x01" + struct.pack("<HH", HEADER, 1) + struct.pack("<QQ", HEADER, toc_size) + hashlib.sha256(toc).digest() + struct.pack("<QQI", blob, total, len(pkgs))
    out = hdr.ljust(HEADER, b"\0") + toc
    out = out.ljust(blob, b"\0") + data
    open(path, "wb").write(out)


if __name__ == "__main__":
    ui_base = [("d", "UI", [
        ("d", "Tex", [("d", "Icon", [("f", "Item_Boomerang.bntx.zs", b"BOOMERANG-OLD", False), ("f", "Item_DinFire.bntx.zs", b"HAMMER" * 50, True)])]),
        ("d", "CustomTex", [("d", "Map", [("f", "KokiriForest_Child_00.bntx.zs", b"KF-MAP" * 1000, True)])]),
    ])]
    ui_upd = [("d", "UI", [("d", "Tex", [("d", "Icon", [("f", "Item_Boomerang.bntx.zs", b"BOOMERANG-NEW", False)])])])]
    write(sys.argv[1], [(0x01008CF01BAAC000, 0, 0, 0, ui_base, [("f", "main", b"m0", False)]),
                        (0x01008CF01BAAC800, 131072, 1, 0, ui_upd, [])])
