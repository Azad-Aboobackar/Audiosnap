"""Generate AudioSnap extension icons (16/32/48/128 PNG).

Design: rounded indigo→violet gradient tile with five white waveform bars.
Rendered at 4x supersampling for crisp anti-aliased edges.
"""
from PIL import Image, ImageDraw

OUT = "public/icons"
SIZES = (16, 32, 48, 128)
TOP = (99, 102, 241)      # indigo-500
BOTTOM = (139, 92, 246)   # violet-500
BAR_HEIGHTS = (0.34, 0.62, 0.92, 0.62, 0.34)  # fraction of bar area height


def rounded_mask(size, radius):
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=255)
    return mask


def make_icon(size):
    scale = 4
    big = size * scale
    img = Image.new("RGBA", (big, big), (0, 0, 0, 0))

    # Vertical gradient background.
    gradient = Image.new("RGBA", (1, big))
    for y in range(big):
        t = y / (big - 1)
        rgb = tuple(round(TOP[i] + (BOTTOM[i] - TOP[i]) * t) for i in range(3))
        gradient.putpixel((0, y), rgb + (255,))
    img.paste(gradient.resize((big, big)), (0, 0))

    # Five rounded "capsule" bars centered in the tile.
    draw = ImageDraw.Draw(img)
    area = big * 0.62
    top = (big - area) / 2
    bar_w = big * 0.10
    gap = (big * 0.68 - bar_w * 5) / 4
    x = (big - (bar_w * 5 + gap * 4)) / 2
    for frac in BAR_HEIGHTS:
        h = area * frac
        y0 = top + (area - h) / 2
        draw.rounded_rectangle([x, y0, x + bar_w, y0 + h], radius=bar_w / 2, fill=(255, 255, 255, 255))
        x += bar_w + gap

    # Apply rounded corners, then downsample with high-quality filter.
    mask = rounded_mask(big, big * 0.22)
    img.putalpha(mask)
    return img.resize((size, size), Image.LANCZOS)


import os
os.makedirs(OUT, exist_ok=True)
for size in SIZES:
    make_icon(size).save(f"{OUT}/icon{size}.png")
    print(f"wrote {OUT}/icon{size}.png")
