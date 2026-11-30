#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成阿瓦隆分析台的主屏幕图标（纯标准库，无需 Pillow）。

输出: icons/icon-180.png, icons/icon-192.png, icons/icon-512.png
"""

import math
import os
import struct
import zlib

OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "icons")

BG_TOP = (16, 26, 48)
BG_BOT = (6, 9, 17)
GOLD = (227, 185, 85)
GOLD_SOFT = (255, 216, 128)
BLUE_GLOW = (74, 158, 255)


def mix(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


def dist_seg(px, py, x1, y1, x2, y2):
    dx, dy = x2 - x1, y2 - y1
    L2 = dx * dx + dy * dy
    if L2 == 0:
        return math.hypot(px - x1, py - y1)
    t = ((px - x1) * dx + (py - y1) * dy) / L2
    t = max(0.0, min(1.0, t))
    return math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))


def rounded_alpha(x, y, w, h, r):
    """圆角矩形内部为 1，外部为 0（带 1px 抗锯齿）。"""
    cx = min(max(x, r), w - r)
    cy = min(max(y, r), h - r)
    d = math.hypot(x - cx, y - cy)
    return max(0.0, min(1.0, r - d + 0.5))


def render(size):
    S = size / 512.0
    px = []
    cx, cy = 256.0, 256.0

    # 字母 A 的三条笔画（512 坐标系）
    strokes = [
        (256, 148, 176, 356),   # 左腿
        (256, 148, 336, 356),   # 右腿
        (208, 292, 304, 292),   # 横杠
    ]

    for y in range(size):
        row = []
        for x in range(size):
            ux, uy = (x + 0.5) / S, (y + 0.5) / S

            # 背景：竖向渐变 + 顶部蓝色辉光
            t = uy / 512.0
            c = mix(BG_TOP, BG_BOT, min(1.0, t * 1.25))
            glow = max(0.0, 1.0 - math.hypot(ux - 256, uy - 40) / 380.0)
            c = mix(c, BLUE_GLOW, glow * glow * 0.22)

            # 金色圆环
            dr = abs(math.hypot(ux - cx, uy - cy) - 150.0)
            ring = max(0.0, min(1.0, 11.0 - dr + 0.5))
            if ring > 0:
                c = mix(c, GOLD, ring * 0.85)

            # 字母 A
            dmin = min(dist_seg(ux, uy, *s) for s in strokes)
            a = max(0.0, min(1.0, 15.0 - dmin + 0.5))
            if a > 0:
                c = mix(c, GOLD_SOFT, a)

            alpha = rounded_alpha(ux, uy, 512.0, 512.0, 108.0)
            row.append((c[0], c[1], c[2], int(round(alpha * 255))))
        px.append(row)
    return px


def write_png(path, w, h, rows):
    raw = bytearray()
    for row in rows:
        raw.append(0)  # filter type 0
        for p in row:
            raw.extend(p)

    def chunk(tag, data):
        return (struct.pack(">I", len(data)) + tag + data +
                struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF))

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    png = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) +
           chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b""))
    with open(path, "wb") as f:
        f.write(png)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    for size in (180, 192, 512):
        rows = render(size)
        out = os.path.join(OUT_DIR, f"icon-{size}.png")
        write_png(out, size, size, rows)
        print("wrote", out, os.path.getsize(out), "bytes")


if __name__ == "__main__":
    main()
