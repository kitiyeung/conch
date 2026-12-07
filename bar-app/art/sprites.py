"""Conch's animations: Ink the octopus (from Clawback's character set, see cast.py) fetching answers from your agents.

Sections, all 16x16 at 8 fps, light from the top right:
  idle   loop  nothing running: a slow breath, a blink
  think  loop  an ask is running: legs sway, three blue dots fill in above the head
  ready  loop  an answer waits: Ink holds a note up with both arms, a gentle bob
  snip   once  Start was pressed: Ink curls and springs, the ask is on its way
  sleep  loop  offline or the token was refused: eyes shut, a z drifts up
"""
from cast import OCTOPUS, W, H, octopus, octopus_sections  # noqa: F401

FRONT = dict(OCTOPUS)
FRONT["I"] = (0x5A, 0xB4, 0xFF, 0xFF)  # thinking dot (blue = info)
FRONT["i"] = (0x2A, 0x5C, 0x8C, 0xFF)  # thinking dot, not yet lit
FRONT["N"] = (0xFF, 0xFF, 0xFF, 0xFF)  # note paper, light side
FRONT["n"] = (0xB4, 0xB4, 0xB4, 0xFF)  # note paper, shade
FRONT["L"] = (0x6E, 0x6E, 0x6E, 0xFF)  # note lines


def dots(lit):
    """Three dots above the head, row 1, evenly spaced; the first `lit` are bright."""
    return [(x, 1, "I" if k < lit else "i") for k, x in enumerate((5, 8, 11))]


def note(dy=0):
    """A small note held up between the raised claws: 6x4, one line of text, shade on the bottom and left."""
    rows = ["NNNNNn", "NLLLNn", "NNNNNn", "nnnnnn"]
    px = []
    for y, row in enumerate(rows):
        for x, ch in enumerate(row):
            if ch != ".":
                px.append((5 + x, 1 + y + dy, ch))
    return px


def sections():
    frames, secs = [], []

    def add(name, seq):
        start = len(frames)
        frames.extend(seq)
        secs.append({"name": name, "start": start, "end": len(frames) - 1})

    of, os_ = octopus_sections()

    def reuse(name):
        s = next(x for x in os_ if x["name"] == name)
        add(name, of[s["start"]: s["end"] + 1])

    reuse("idle")

    # think: 2 s loop. Dots light one by one above the head, legs sway.
    t = []
    for lit in (0, 1, 2, 3):
        t += [octopus(legs="a" if lit % 2 else "b", dy=1, extra=[(x, 0, c) for x, _, c in dots(lit)])] * 4
    add("think", t)

    # ready: 2 s loop. Arms up holding the note above the head, which bobs one pixel.
    def held(dy):
        return octopus(eyes="happy", arms="lr", dy=1, extra=[(x, y - 1, c) for x, y, c in note(dy)])
    add("ready", [held(0)] * 8 + [held(-1)] * 8)

    reuse("snip")
    reuse("sleep")
    return frames, secs
