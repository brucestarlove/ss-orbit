"""Cut renders to 256 colours before they're committed (PNG size, same look).

    python3 e2e/support/quantize.py .tmp/renders

Each PNG is rewritten in place, skipping any already in palette mode.
"""

import sys
from pathlib import Path

from PIL import Image


def quantize(folder: Path) -> None:
    for path in sorted(folder.glob("*.png")):
        with Image.open(path) as img:
            if img.mode == "P":
                continue
            out = img.convert("RGB").quantize(colors=256, method=Image.Quantize.FASTOCTREE, kmeans=3, dither=Image.Dither.FLOYDSTEINBERG)
        out.save(path, optimize=True)


if __name__ == "__main__":
    quantize(Path(sys.argv[1] if len(sys.argv) > 1 else ".tmp/renders"))
