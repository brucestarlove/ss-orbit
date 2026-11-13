"""Side-by-side renders: the baseline on the left, the new build on the right.

    python3 e2e/support/compare.py <before folder> <after folder> <out folder>

For every PNG name in both folders, one image: a label strip on top, then the
two renders with a gap between them, quantized like the renders. A name in
only one folder is listed and skipped.
"""

import sys
from pathlib import Path

from PIL import Image, ImageDraw

GAP = 16
STRIP = 28


def side_by_side(left: Path, right: Path, out: Path) -> None:
    with Image.open(left) as a, Image.open(right) as b:
        a, b = a.convert("RGB"), b.convert("RGB")
        width = a.width + GAP + b.width
        height = STRIP + max(a.height, b.height)
        sheet = Image.new("RGB", (width, height), (128, 128, 128))
        sheet.paste(a, (0, STRIP))
        sheet.paste(b, (a.width + GAP, STRIP))
    draw = ImageDraw.Draw(sheet)
    draw.text((8, 8), f"before: {left.parent.name}/{left.name}", fill=(0, 0, 0))
    draw.text((a.width + GAP + 8, 8), f"after: {right.parent.name}/{right.name}", fill=(0, 0, 0))
    sheet = sheet.quantize(colors=256, method=Image.Quantize.FASTOCTREE, kmeans=3, dither=Image.Dither.FLOYDSTEINBERG)
    sheet.save(out, optimize=True)


def main(before: Path, after: Path, out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    names_before = {p.name for p in before.glob("*.png")}
    names_after = {p.name for p in after.glob("*.png")}
    for name in sorted(names_before & names_after):
        side_by_side(before / name, after / name, out / name)
    for name in sorted(names_before ^ names_after):
        print(f"only in {'before' if name in names_before else 'after'}: {name}")
    print(f"{len(names_before & names_after)} pairs → {out}")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]))
