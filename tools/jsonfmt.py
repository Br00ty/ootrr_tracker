"""Writes data/data.json readably: one entry per line, so a git diff shows which check, rule or setting changed.

A list or object goes on one line when that line stays short (WIDTH characters, indentation included), else each
of its entries goes on a line of its own, and so on down. Plain `indent=` would spread every small entry
([area, kind, region, rule]) over several lines; this keeps them whole. assemble.py minifies the data again when
it inlines it into the page, so the page's size doesn't change. Every tool that writes data.json uses dump()."""
import json

WIDTH = 160


def _one(v):
    return json.dumps(v, ensure_ascii=False, separators=(",", ":"))


def _fmt(v, ind):
    one = _one(v)
    if not isinstance(v, (dict, list)) or not v or len(one) + ind <= WIDTH:
        return one
    pad, inner = " " * ind, " " * (ind + 1)
    if isinstance(v, dict):
        rows = [f"{inner}{_one(k)}:{_fmt(x, ind + 1)}" for k, x in v.items()]
        return "{\n" + ",\n".join(rows) + "\n" + pad + "}"
    rows = [inner + _fmt(x, ind + 1) for x in v]
    return "[\n" + ",\n".join(rows) + "\n" + pad + "]"


def dumps(v):
    return _fmt(v, 0) + "\n"


def dump(v, path):
    with open(path, "w", encoding="utf-8") as f:
        f.write(dumps(v))
