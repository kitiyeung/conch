"""Builds Conch's animations, sounds and app icons into src/. Run: `python3 art/build.py` in bar-app/.

Needs Python 3.10+ and Pillow. The .anim and .snd writers are Clawback's (bar-app/art/build.py), which follow the
firmware's own converters. The outputs are committed; the app build does not run this.
"""
import math
import struct
import sys
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
APP = HERE.parent
sys.path.insert(0, str(HERE))
import sprites  # noqa: E402


class Anim:
    """Writes BUSY's .anim container ("bicycle1").

    Section starts are keyframes (every pixel, mask "fully white"). Other frames carry only the pixels that changed
    from the previous frame, with a bitmap mask, or nothing at all ("fully black") when the frame repeats. Pixels are
    stored raw: BGRA8888 for colour, two 4-bit grays per byte for gray4.
    """

    HEADER = "<8s BBBB HHBB II II"
    MODES = {"argb8888": 2, "gray4": 1}
    FULLY_BLACK, FULLY_WHITE, BITMAP = 0, 1, 4
    RAW = 0

    @staticmethod
    def pack(pixels, mode):
        out = bytearray()
        if mode == "argb8888":
            for r, g, b, a in pixels:
                out += bytes([b, g, r, a])
        else:
            for i in range(0, len(pixels), 2):
                hi = pixels[i][0] & 0xF0
                lo = (pixels[i + 1][0] & 0xF0) >> 4 if i + 1 < len(pixels) else 0
                out.append(hi | lo)
        return bytes(out)

    @classmethod
    def encode(cls, images, secs, fps, mode):
        width, height = images[0].size
        sections = [{"name": "default", "start": 0, "end": len(images) - 1}] + secs
        keys = {s["start"] for s in sections}
        frames = []
        prev = None
        for i, img in enumerate(images):
            px = list(img.getdata())
            if mode == "gray4":
                px = [(p[0] & 0xF0,) * 3 + (255,) for p in px]
            if i in keys or prev is None:
                frames.append((cls.FULLY_WHITE, b"", 0, cls.pack(px, mode)))
            else:
                mask = [a != b for a, b in zip(px, prev)]
                if not any(mask):
                    frames.append((cls.FULLY_BLACK, b"", 0, b""))
                else:
                    bits = bytearray()
                    for j in range(0, len(mask), 8):
                        byte = 0
                        for k in range(min(8, len(mask) - j)):
                            byte |= (128 >> k) if mask[j + k] else 0
                        bits.append(byte)
                    changed = [p for p, m in zip(px, mask) if m]
                    frames.append((cls.BITMAP, bytes(bits), len(mask), cls.pack(changed, mode)))
            prev = px
        blobs = [struct.pack("<BHH", cls.RAW | (m << 4), nbits, len(pix)) + bits + pix for m, bits, nbits, pix in frames]
        sec_len = sum(12 + len(s["name"]) + 1 for s in sections)
        offsets = []
        at = struct.calcsize(cls.HEADER) + sec_len
        for blob in blobs:
            offsets.append(at)
            at += len(blob)
        header = struct.pack(
            cls.HEADER, b"bicycle1", 0, width, height, cls.MODES[mode],
            max(f[2] for f in frames), max(len(f[3]) for f in frames), fps, 0,
            sec_len, sum(len(b) for b in blobs), len(sections), len(blobs),
        )
        out = bytearray(header)
        for s in sections:
            out += struct.pack("<III", s["start"], s["end"], offsets[s["start"]]) + s["name"].encode() + b"\0"
        for blob in blobs:
            out += blob
        return bytes(out)


def to_image(rows, palette, scale=1):
    h, w = len(rows), len(rows[0])
    img = Image.new("RGBA", (w * scale, h * scale), (0, 0, 0, 0))
    for y, row in enumerate(rows):
        for x, ch in enumerate(row):
            c = palette[ch]
            for yy in range(scale):
                for xx in range(scale):
                    img.putpixel((x * scale + xx, y * scale + yy), c)
    return img


def gray(rgba):
    r, g, b, a = rgba
    if a == 0:
        return (0, 0, 0, 0)
    # Luminance, lifted so the shell's highlight reaches white: the red is dark once it loses its colour.
    v = min(255, round((0.30 * r + 0.59 * g + 0.11 * b) * 1.6))
    return (v, v, v, 255)


def make_anim(name, frames, secs, palette, fps, mode, scale=1):
    images = []
    for rows in frames:
        img = to_image(rows, palette, scale)
        if mode == "gray4":
            bg = Image.new("RGBA", img.size, (0, 0, 0, 255))
            bg.alpha_composite(img)
            img = bg
        images.append(img)
    out = APP / "src" / "animations" / f"{name}.anim"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(Anim.encode(images, secs, fps, mode))
    print(f"{out.relative_to(APP)}: {len(images)} frames, {out.stat().st_size} bytes")
    return images


# Sounds: raw signed 16-bit little-endian mono PCM at 44.1 kHz, as the firmware's audio.py writes them.
RATE = 44100


def tone(freq, ms, vol=0.5, attack=4, decay=None, partials=((1, 1.0), (2, 0.25), (3, 0.08))):
    n = int(RATE * ms / 1000)
    a = int(RATE * attack / 1000)
    tau = (decay or ms * 0.35) / 1000
    out = []
    for i in range(n):
        t = i / RATE
        env = (min(1.0, i / a) if a else 1.0) * math.exp(-t / tau)
        s = sum(amp * math.sin(2 * math.pi * freq * k * t) for k, amp in partials)
        out.append(vol * env * s / 1.33)
    return out


def mix(*parts):
    out = []
    for p in parts:
        out.extend(p)
    # A short fade at the very end so the speaker doesn't click.
    fade = min(len(out), int(RATE * 0.004))
    for i in range(fade):
        out[-1 - i] *= i / fade
    return out


def write_snd(name, samples):
    out = APP / "src" / "sounds" / f"{name}.snd"
    out.parent.mkdir(parents=True, exist_ok=True)
    peak = max(1e-9, max(abs(s) for s in samples))
    gain = 0.79 / peak  # about -2 dBFS, the firmware converter's true-peak target
    with open(out, "wb") as f:
        for s in samples:
            f.write(struct.pack("<h", int(max(-1, min(1, s * gain)) * 32767)))
    print(f"{out.relative_to(APP)}: {len(samples) / RATE * 1000:.0f} ms, {out.stat().st_size} bytes")


def hz(note):
    """Equal-temperament frequency of a note name such as A4 or C#5."""
    names = {"C": -9, "D": -7, "E": -5, "F": -4, "G": -2, "A": 0, "B": 2}
    n = names[note[0]] + (1 if "#" in note else 0) + (int(note[-1]) - 4) * 12
    return 440 * 2 ** (n / 12)


def sounds():
    # tap: Start was pressed, the ask is on its way. One short soft click up.
    write_snd("tap", mix(tone(hz("G5"), 40, 0.45, decay=15), tone(hz("D6"), 70, 0.4, decay=25)))
    # answer: an answer arrived. Three warm notes, a rising sixth, unhurried.
    write_snd("answer", mix(tone(hz("C5"), 110, 0.5), tone(hz("E5"), 110, 0.5), tone(hz("A5"), 320, 0.55, decay=140)))
    # fail: no answer. Two low notes going down, quiet.
    write_snd("fail", mix(tone(hz("E5"), 110, 0.4), tone(hz("B4"), 200, 0.4, decay=80)))


ICON = {
    ".": (0, 0, 0, 0),
    "H": (0xC8, 0xD2, 0xDC, 0xFF),  # slate, highlight
    "B": (0x7E, 0x8C, 0x9A, 0xFF),  # slate, base
    "S": (0x46, 0x50, 0x5C, 0xFF),  # slate, shadow
    "r": (0xFF, 0x9A, 0x6B, 0xFF),  # button, highlight (Pinch's red)
    "R": (0xE8, 0x45, 0x3C, 0xFF),  # button, base
    "D": (0x93, 0x22, 0x1C, 0xFF),  # button, shadow
    "W": (0xF0, 0xF0, 0xF0, 0xFF),  # small keys
}


def icons():
    # Front 8x8: the pad, a small remote with one big red button. Slate in 3 tones, light from the top right.
    front = [
        "..HHHH..",
        ".SBBBBH.",
        ".SBRrBH.",
        ".SBDRBH.",
        ".SBBBBH.",
        ".SWBWBH.",
        ".SBBBBH.",
        "..SSSS..",
    ]
    to_image(front, ICON).save(APP / "src" / "appmeta" / "icon_front_8x8.png")
    # Back 11x11: the same remote in one colour, #888888, the button as a cut-out.
    back = [
        "...#####...",
        "..#######..",
        "..#######..",
        "..##...##..",
        "..##...##..",
        "..##...##..",
        "..#######..",
        "..#.#.#.#..",
        "..#######..",
        "..#######..",
        "...#####...",
    ]
    pal = {".": (0, 0, 0, 0), "#": (0x88, 0x88, 0x88, 0xFF)}
    to_image(back, pal).convert("LA").save(APP / "src" / "appmeta" / "icon_back_11x11.png")
    print("src/appmeta/icon_front_8x8.png, src/appmeta/icon_back_11x11.png")


def main():
    frames, secs = sprites.sections()
    make_anim("pinch", frames, secs, sprites.FRONT, fps=8, mode="argb8888")
    gpal = {k: gray(v) for k, v in sprites.FRONT.items()}
    make_anim("pinch_back", frames, secs, gpal, fps=8, mode="gray4", scale=2)
    sounds()
    icons()


if __name__ == "__main__":
    main()
