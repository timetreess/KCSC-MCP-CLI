#!/usr/bin/env python3
"""Render an asciinema v2 cast to an animated GIF with pyte + Pillow.

    python3 demo/render_gif.py demo/kcsc-demo.cast demo/kcsc-demo.gif

Needs: pip install pyte pillow, a monospace Latin font and a font with Hangul
(defaults: Liberation Mono + WenQuanYi Zen Hei Mono; override with --latin-font /
--cjk-font, e.g. D2Coding or Noto Sans Mono CJK).
"""
import argparse
import json
import unicodedata

import pyte
from PIL import Image, ImageDraw, ImageFont

BG = (24, 26, 32)
FG = (220, 223, 228)
NAMED = {
    "black": (40, 44, 52), "red": (224, 108, 117), "green": (152, 195, 121),
    "brown": (229, 192, 123), "yellow": (229, 192, 123), "blue": (97, 175, 239),
    "magenta": (198, 120, 221), "cyan": (86, 182, 194), "white": (220, 223, 228),
}


def color(value, default):
    if value in ("default", None):
        return default
    if value in NAMED:
        return NAMED[value]
    if len(value) == 6:
        try:
            return tuple(int(value[i:i + 2], 16) for i in (0, 2, 4))
        except ValueError:
            pass
    return default


def is_wide(ch):
    return unicodedata.east_asian_width(ch) in ("W", "F")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("cast")
    parser.add_argument("gif")
    parser.add_argument("--latin-font", default="/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf")
    parser.add_argument("--latin-bold-font", default="/usr/share/fonts/truetype/liberation/LiberationMono-Bold.ttf")
    parser.add_argument("--cjk-font", default="/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc")
    parser.add_argument("--cjk-index", type=int, default=2, help="face index in a .ttc (2 = WenQuanYi Zen Hei Mono)")
    parser.add_argument("--size", type=int, default=15)
    parser.add_argument("--fps", type=float, default=12)
    parser.add_argument("--last-frame", type=float, default=6.0, help="seconds to hold the final frame")
    args = parser.parse_args()

    with open(args.cast, encoding="utf-8") as handle:
        header = json.loads(handle.readline())
        events = [json.loads(line) for line in handle if line.strip()]
    cols, rows = header["width"], header["height"]

    latin = ImageFont.truetype(args.latin_font, args.size)
    latin_bold = ImageFont.truetype(args.latin_bold_font, args.size)
    cjk = ImageFont.truetype(args.cjk_font, round(args.size * 1.1), index=args.cjk_index)
    cell_w = round(latin.getlength("M"))
    ascent, descent = latin.getmetrics()
    cell_h = ascent + descent + 3
    pad = 14
    size = (cols * cell_w + pad * 2, rows * cell_h + pad * 2)

    screen = pyte.Screen(cols, rows)
    stream = pyte.Stream(screen)

    def snapshot():
        image = Image.new("RGB", size, BG)
        draw = ImageDraw.Draw(image)
        for y in range(rows):
            line = screen.buffer[y]
            for x in range(cols):
                char = line[x]
                if not char.data or char.data == " ":
                    continue
                font = cjk if is_wide(char.data) or ord(char.data[0]) > 0x2E80 else (latin_bold if char.bold else latin)
                fill = color(char.fg, FG)
                draw.text((pad + x * cell_w, pad + y * cell_h + 1), char.data, font=font, fill=fill)
        return image

    step = 1.0 / args.fps
    frames, durations = [], []
    clock = 0.0
    index = 0
    end = events[-1][0] if events else 0.0
    while clock <= end + step:
        while index < len(events) and events[index][0] <= clock:
            if events[index][1] == "o":
                stream.feed(events[index][2])
            index += 1
        frame = snapshot()
        if frames and frame.tobytes() == frames[-1].tobytes():
            durations[-1] += step
        else:
            frames.append(frame)
            durations.append(step)
        clock += step
    durations[-1] += args.last_frame

    palette_frames = [frame.convert("P", palette=Image.Palette.ADAPTIVE, colors=64) for frame in frames]
    palette_frames[0].save(
        args.gif,
        save_all=True,
        append_images=palette_frames[1:],
        duration=[round(d * 1000) for d in durations],
        loop=0,
        optimize=True,
        disposal=1,
    )
    print(f"{args.gif}: {len(frames)} frames, {sum(durations):.1f}s, {size[0]}x{size[1]}")


if __name__ == "__main__":
    main()
