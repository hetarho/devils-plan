"""Build committed nine-slice assets with Pillow.

Each kit supplies a top-left corner, top and left edges, and a middle.
Explicit right/bottom pieces override mirrored pieces. A pair of cap PNGs,
when present, supplies the full left and right columns of the source grid.
The inset is the depth of the visible rim along the middle of each side, in CSS
pixels and read from the drawn art. It is where words may start (ARCH-16).
"""
import argparse
import json
import re
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps

ART = Path(__file__).resolve().parent
SOURCE = ART / "ui"
OUTPUT = ART.parent / "public/assets/ui"
SIDES = ("top", "right", "bottom", "left")


def read_piece(path, size=None):
    with Image.open(path) as source:
        piece = source.convert("RGBA")
    if size is not None and piece.size != size:
        raise ValueError(f"{path}: expected {size}, got {piece.size}")
    return piece


def optional_piece(folder, name, fallback):
    path = folder / name
    return read_piece(path, fallback.size) if path.exists() else fallback


def assemble(folder, slice_px):
    fill = read_piece(folder / "fill.png")
    mid_w, mid_h = fill.size
    square = (slice_px, slice_px)
    top = read_piece(folder / "edge-top.png", (mid_w, slice_px))
    bottom = optional_piece(folder, "edge-bottom.png", ImageOps.flip(top))

    width, height = mid_w + 2 * slice_px, mid_h + 2 * slice_px
    image = Image.new("RGBA", (width, height))
    left_cap = folder / "cap-left.png"
    right_cap = folder / "cap-right.png"
    y_positions = (0, slice_px, height - slice_px)
    if left_cap.exists():
        left = read_piece(left_cap, (slice_px, height))
    else:
        left = Image.new("RGBA", (slice_px, height))
        corner = read_piece(folder / "corner.png", square)
        side = read_piece(folder / "edge-side.png", (slice_px, mid_h))
        base = optional_piece(folder, "corner-bottom.png", ImageOps.flip(corner))
        for y, piece in zip(y_positions, (corner, side, base)):
            left.paste(piece, (0, y))
    right = optional_piece(folder, "cap-right.png", ImageOps.mirror(left))
    if not right_cap.exists():
        names = ("corner-right.png", "edge-right.png", "corner-bottom-right.png")
        for name, y, end in zip(names, y_positions, (*y_positions[1:], height)):
            patch = optional_piece(folder, name, right.crop((0, y, slice_px, end)))
            right.paste(patch, (0, y))
    for y, piece in zip(y_positions, (top, fill, bottom)):
        image.paste(piece, (slice_px, y))
    image.paste(left, (0, 0))
    image.paste(right, (width - slice_px, 0))
    return image


def resize_piece(piece, size):
    return piece.resize(size, Image.Resampling.LANCZOS) if piece.size != size else piece


def tile_axis(span, natural, repeat):
    """CSS round uses the nearest whole number of tiles, fitted to the span."""
    count = max(1, (2 * span + natural) // (2 * natural)) if repeat else 1
    stops = [round(span * i / count) for i in range(count + 1)]
    return list(zip(stops, stops[1:]))


def draw_box(image, kit, size, density):
    width, height = (axis * density for axis in size)
    corner = kit["corner"] * density
    source_slice = kit["slice"]
    sx = (0, source_slice, image.width - source_slice, image.width)
    sy = (0, source_slice, image.height - source_slice, image.height)
    dx = (0, corner, width - corner, width)
    dy = (0, corner, height - corner, height)
    repeat = kit["edge"] == "round"
    box = Image.new("RGBA", (width, height))
    for row in range(3):
        for col in range(3):
            piece = image.crop((sx[col], sy[row], sx[col + 1], sy[row + 1]))
            natural_w, natural_h = (
                max(1, round(axis * density / kit["scale"])) for axis in piece.size
            )
            xs = tile_axis(dx[col + 1] - dx[col], natural_w, repeat and col == 1)
            ys = tile_axis(dy[row + 1] - dy[row], natural_h, repeat and row == 1)
            for y0, y1 in ys:
                for x0, x1 in xs:
                    if x0 == x1 or y0 == y1:
                        continue
                    tile = resize_piece(piece, (x1 - x0, y1 - y0))
                    box.paste(tile, (dx[col] + x0, dy[row] + y0))
    return box


def draw_sheet(path, manifest, images, ornaments):
    max_border = 2 * max(kit["corner"] for kit in manifest.values())
    tall_height = max(120, max_border + 30)
    wide_width = max(260, max_border + 80)
    row_height = 4 * tall_height + 100
    columns = (20, 3 * (max_border + 32) + 45, 3 * (max_border + 32 + wide_width) + 70)
    sheet_width = columns[-1] + 3 * (max_border + 40) + 20
    sheet = Image.new("RGB", (sheet_width, 45 + row_height * len(manifest)), "#25221f")
    draw = ImageDraw.Draw(sheet)
    draw.text((20, 14), "UI kits | small, wide, tall | 1x and 3x", fill="#fff4df")
    for row, (name, kit) in enumerate(manifest.items()):
        y = 45 + row_height * row
        minimum = 2 * kit["corner"]
        draw.text((20, y), name, fill="#fff4df")
        for column, (shape, size) in enumerate((
            ("small", (minimum + 32, minimum + 12)),
            ("wide", (wide_width, minimum + 12)),
            ("tall", (minimum + 40, tall_height)),
        )):
            x = columns[column]
            for density, dy in ((1, 28), (3, 50 + size[1])):
                draw.text((x, y + dy - 13), f"{shape} {density}x", fill="#fff4df")
                box = draw_box(images[name], kit, size, density)
                for ornament in kit["ornaments"]:
                    art = resize_piece(
                        ornaments[ornament["name"]],
                        (ornament["width"] * density, ornament["height"] * density),
                    )
                    box.alpha_composite(art, (box.width - art.width - 5 * density, 4 * density))
                sheet.paste(box, (x, y + dy), box)
    sheet.save(path)


def positive_int(value):
    return type(value) is int and value > 0


def asset_name(name):
    if not re.fullmatch(r"[a-z][a-z0-9]*(?:-[a-z0-9]+)*", name):
        raise ValueError(f"invalid asset name: {name}")
    return name


def build(sheet):
    manifest, images, ornaments = {}, {}, {}
    rules = []
    for config_path in sorted(SOURCE.glob("*/kit.json")):
        folder = config_path.parent
        name = asset_name(folder.name)
        config = json.loads(config_path.read_text(encoding="utf-8"))
        scale, corner, edge = (config[key] for key in ("scale", "corner", "edge"))
        if not positive_int(scale) or not positive_int(corner) or edge not in ("round", "stretch"):
            raise ValueError(f"{config_path}: invalid scale, corner or edge")
        surface = config.get("surface", "panel")
        if surface not in ("panel", "control"):
            raise ValueError(f"{config_path}: invalid corner surface {surface}")
        inset = config.get("inset")
        if not isinstance(inset, dict) or tuple(inset) != SIDES or not all(
            positive_int(depth) and depth <= corner for depth in inset.values()
        ):
            raise ValueError(f"{config_path}: inset needs {', '.join(SIDES)} from 1 to the corner")
        slice_px = scale * corner
        images[name] = assemble(folder, slice_px)
        kit_file = f"{name}.webp"
        manifest[name] = {
            "file": f"assets/ui/{kit_file}",
            "scale": scale,
            "slice": slice_px,
            "corner": corner,
            "inset": inset,
            "edge": edge,
            "surface": surface,
            "family": asset_name(config.get("family", name)),
            "ornaments": [],
        }
        rules.append(
            f'  --kit-{name}: var(--theme-asset-image, url("/assets/ui/{kit_file}")) '
            f'{slice_px} fill / {corner}px {edge};'
        )
        rules.extend(f"  --inset-{name}-{side}: {inset[side]}px;" for side in SIDES)
        for ornament, (width, height) in sorted(config.get("ornaments", {}).items()):
            asset_name(ornament)
            if ornament in ornaments or not positive_int(width) or not positive_int(height):
                raise ValueError(f"{config_path}: invalid or duplicate ornament {ornament}")
            file = f"orn-{ornament}.webp"
            ornaments[ornament] = read_piece(
                folder / f"orn-{ornament}.png", (width * scale, height * scale)
            )
            manifest[name]["ornaments"].append(
                {"name": ornament, "file": f"assets/ui/{file}", "width": width, "height": height}
            )
            rules.extend((
                f'  --orn-{ornament}: var(--theme-asset-image, url("/assets/ui/{file}"));',
                f"  --orn-{ornament}-width: {width}px;",
                f"  --orn-{ornament}-height: {height}px;",
            ))

    if not manifest:
        raise ValueError(f"no kit sources under {SOURCE}")
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for name, image in images.items():
        image.save(OUTPUT / f"{name}.webp", lossless=True)
    for name, image in ornaments.items():
        image.save(OUTPUT / f"orn-{name}.webp", lossless=True)
    (OUTPUT / "ui-kits.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    # The inherited variable keeps the fallback URL dormant under image-free themes.
    css = "\n".join(("/* Generated by build_ui_kits.py. */", ":root {", *rules, "}", ""))
    (OUTPUT / "ui-kits.css").write_text(css, encoding="utf-8")
    if sheet:
        draw_sheet(sheet, manifest, images, ornaments)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sheet", type=Path, metavar="PNG", help="render a nine-slice contact sheet")
    build(parser.parse_args().sheet)
