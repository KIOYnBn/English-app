"""Generate build/icon.png and build/icon.ico without third-party libraries."""

import math
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "build"
OUT.mkdir(parents=True, exist_ok=True)

SIZE = 256
BG = (47, 111, 94, 255)
WHITE = (255, 255, 255, 255)
ACCENT = (233, 184, 84, 255)
TRANSPARENT = (0, 0, 0, 0)

pixels = [[TRANSPARENT for _ in range(SIZE)] for _ in range(SIZE)]


def rounded_square(x0, y0, x1, y1, radius, color):
    for y in range(y0, y1):
        for x in range(x0, x1):
            dx = max(x0 + radius - x, 0, x - (x1 - radius - 1))
            dy = max(y0 + radius - y, 0, y - (y1 - radius - 1))
            if dx * dx + dy * dy <= radius * radius:
                pixels[y][x] = color


def thick_line(x0, y0, x1, y1, width, color):
    steps = int(max(abs(x1 - x0), abs(y1 - y0)) * 2) + 1
    for i in range(steps + 1):
        t = i / steps
        cx = x0 + (x1 - x0) * t
        cy = y0 + (y1 - y0) * t
        r = width / 2
        for y in range(max(0, int(cy - r - 1)), min(SIZE, int(cy + r + 2))):
            for x in range(max(0, int(cx - r - 1)), min(SIZE, int(cx + r + 2))):
                if (x - cx) ** 2 + (y - cy) ** 2 <= r * r:
                    pixels[y][x] = color


rounded_square(8, 8, 248, 248, 52, BG)
thick_line(80, 186, 128, 68, 18, WHITE)
thick_line(128, 68, 176, 186, 18, WHITE)
thick_line(96, 140, 160, 140, 15, WHITE)
for y in range(190, 210):
    for x in range(190, 210):
        if (x - 200) ** 2 + (y - 200) ** 2 <= 100:
            pixels[y][x] = ACCENT


def png_bytes():
    raw = bytearray()
    for row in pixels:
        raw.append(0)
        for r, g, b, a in row:
            raw.extend((r, g, b, a))

    def chunk(tag, data):
        body = tag + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", SIZE, SIZE, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")


png = png_bytes()
(OUT / "icon.png").write_bytes(png)

ico = struct.pack("<HHH", 0, 1, 1)
ico += struct.pack("<BBBBHHII", 0, 0, 0, 0, 1, 32, len(png), 22)
ico += png
(OUT / "icon.ico").write_bytes(ico)
print("icon.png", len(png), "bytes; icon.ico", len(ico), "bytes")
