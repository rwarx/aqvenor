"""Extract all 80 custom Aqvenor UI icons from the transparent PNG sprite sheet.

Preserves native RGBA pixels without resampling blur:
- Removes only invisible alpha quantization dust (alpha <= 5 out of 255).
- Crops strictly above each row's caption label.
- Optically centers each icon on an even-sized square transparent canvas.
"""

from __future__ import annotations

import math
import os
import sys
from pathlib import Path
from PIL import Image
import numpy as np

# Captions exactly as printed under each cell in the source sheet.
GRID: list[list[str]] = [
    ["chat", "canvas", "graph", "files", "code", "git", "trajectory", "tasks", "search", "settings"],
    ["new-file", "new-folder", "open-file", "save", "download", "upload", "delete", "edit", "copy", "cut"],
    ["paste", "undo", "redo", "run", "stop", "pause", "restart", "terminal", "build", "deploy"],
    ["database", "server", "cloud", "network", "security", "auth", "lock", "unlock", "preview", "hide"],
    ["layout", "split", "panel", "minimize", "maximize", "close", "pin", "unpin", "menu", "more"],
    ["warning", "error", "success", "info", "help", "favorite", "star", "bookmark", "history", "filter"],
    ["layers", "flow", "structure", "extensions", "ai", "models", "tools", "analytics", "console", "profile"],
    ["theme-dark", "theme-light", "display", "mobile", "plugin", "marketplace", "external-link", "share", "import", "export"],
]

# Verified non-overlapping vertical bands strictly above each row's text label
ROW_BANDS: list[tuple[int, int]] = [
    (28, 122),
    (168, 253),
    (298, 388),
    (430, 515),
    (560, 644),
    (686, 760),
    (798, 873),
    (908, 981),
]

COL_CENTERS = [93, 241, 381, 531, 670, 811, 950, 1097, 1270, 1418]
COL_SPLITS = [15] + [(COL_CENTERS[i] + COL_CENTERS[i + 1]) // 2 for i in range(9)] + [1520]

# Optical fill ratios so filled badges, compact symbols, and line glyphs look uniform
COMPACT_ICONS = {"more", "menu", "pause", "minimize", "maximize", "close", "pin", "unpin"}
DENSE_ICONS = {"chat", "canvas", "files", "stop", "error", "success", "info", "favorite", "star", "security", "profile"}


def extract_icons(src_path: Path, out_dir: Path) -> int:
    out_dir.mkdir(parents=True, exist_ok=True)
    im = Image.open(src_path).convert("RGBA")
    arr = np.array(im)

    count = 0
    for r, (y0, y1) in enumerate(ROW_BANDS):
        for c, name in enumerate(GRID[r]):
            x0, x1 = COL_SPLITS[c], COL_SPLITS[c + 1]
            cell = arr[y0:y1, x0:x1].copy()

            # Zero out invisible quantization dust (< 2% opacity)
            cell[cell[:, :, 3] <= 5] = [0, 0, 0, 0]

            vis = cell[:, :, 3] > 10
            ys, xs = np.where(vis)
            if len(xs) == 0:
                raise RuntimeError(f"Empty icon cell at R{r + 1}C{c + 1} ({name})")

            bx0 = max(0, int(xs.min()) - 1)
            bx1 = min(cell.shape[1], int(xs.max()) + 2)
            by0 = max(0, int(ys.min()) - 1)
            by1 = min(cell.shape[0], int(ys.max()) + 2)

            crop = cell[by0:by1, bx0:bx1]
            ch, cw = crop.shape[:2]
            max_dim = max(cw, ch)

            if name in COMPACT_ICONS:
                fill_ratio = 0.76
            elif name in DENSE_ICONS:
                fill_ratio = 0.82
            else:
                fill_ratio = 0.88

            side = int(math.ceil(max_dim / fill_ratio))
            if side % 2 == 1:
                side += 1

            square = np.zeros((side, side, 4), dtype=np.uint8)
            ox = (side - cw) // 2
            oy = (side - ch) // 2
            square[oy : oy + ch, ox : ox + cw] = crop

            Image.fromarray(square, mode="RGBA").save(
                out_dir / f"{name}.png", format="PNG", optimize=True
            )
            count += 1
    return count


if __name__ == "__main__":
    desktop = Path(os.path.expanduser("~")) / "Desktop"
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else desktop / "b7a57698-6b56-49c8-b8ee-42b548ea95b6.png"
    repo_root = Path(__file__).resolve().parent.parent
    dest = repo_root / "electron" / "renderer" / "src" / "assets" / "icons"
    total = extract_icons(src, dest)
    print(f"Extracted {total} icons into {dest}")
