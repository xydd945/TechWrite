"""Build the shared DigWriter mark from geometry. No image files are inputs."""
import argparse
from io import BytesIO
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
SIZES = (16, 20, 24, 28, 32, 40, 48, 56, 64, 72, 80, 96, 128, 192, 256)
INK, MINT, WHITE = "#0C2333", "#54F3CE", "#F2FFFD"

# 64-unit icon grid. A logic gate and a single signal entering its left side.
LEFT, X, Y = 12, 32, 32
OUTER, INNER, WALL, GAP = 22, 12, 10, 7
TRACE, PIN, PAD = 6, 7, 6
CORNER = 15


def svg_mark():
    # Keep the cuts true negative space for the title bar and installer.
    path = (f"M{LEFT} {Y-GAP}V{Y-OUTER}H{X}A{OUTER} {OUTER} 0 0 1 {X} {Y+OUTER}"
            f"H{LEFT}V{Y+GAP}H{LEFT+WALL}V{Y+INNER}H{X}A{INNER} {INNER} 0 0 0 {X} {Y-INNER}"
            f"H{LEFT+WALL}V{Y-GAP}Z")
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">\n'
        f'  <rect width="64" height="64" rx="{CORNER}" fill="{INK}"/>\n'
        f'  <path fill="{MINT}" d="{path}"/>\n'
        f'  <path fill="{WHITE}" d="M{PIN} {Y-TRACE//2}H{X}V{Y+TRACE//2}H{PIN}Z"/>\n'
        f'  <circle cx="{X}" cy="{Y}" r="{PAD}" fill="{WHITE}"/>\n'
        '</svg>\n'
    ).encode("ascii")


def badge(size):
    # Each target is drawn directly on its own supersampled grid. Keep both
    # clearances readable when Windows chooses 16px at 100% or 20px at 125%.
    ss = 16 if size <= 64 else 4
    edge = size * ss
    scale = edge / 64
    frame = Image.new("RGBA", (edge, edge))
    draw = ImageDraw.Draw(frame)

    def box(x1, y1, x2, y2):
        return (round(x1*scale), round(y1*scale), round(x2*scale)-1, round(y2*scale)-1)

    def circle(r, fill):
        draw.ellipse(box(X-r, Y-r, X+r, Y+r), fill)

    draw.rounded_rectangle(box(0, 0, 64, 64), round(CORNER*scale), INK)
    # Only the right semicircle belongs to the outside arc of the D.
    for left, r, color in ((LEFT, OUTER, MINT), (LEFT+WALL, INNER, INK)):
        draw.pieslice(box(X-r, Y-r, X+r, Y+r), -90, 90, color)
        draw.rectangle(box(left, Y-r, X, Y+r), color)
    draw.rectangle(box(LEFT, Y-GAP, LEFT+WALL, Y+GAP), INK)
    draw.rectangle(box(PIN, Y-TRACE/2, X, Y+TRACE/2), WHITE)
    circle(PAD, WHITE)
    return frame.resize((size, size), Image.Resampling.LANCZOS)


def assets():
    svg = svg_mark()
    yield 'ui/assets/digwriter.svg', svg
    yield 'site/digwriter.svg', svg
    png = BytesIO()
    badge(1024).save(png, 'PNG', compress_level=9)
    for name in ('icon.png', 'icon-source.png'):
        yield 'src-tauri/icons/'+name, png.getvalue()
    ico = BytesIO()
    frames = [badge(n) for n in SIZES]
    frames[-1].save(ico, format='ICO', append_images=frames[:-1], sizes=[f.size for f in frames])
    packed = ico.getvalue()
    yield 'src-tauri/icons/icon.ico', packed
    # Keep the window and taskbar image byte-identical to the ICO frame.
    entry = 6 + 16 * SIZES.index(64)
    length = int.from_bytes(packed[entry + 8:entry + 12], 'little')
    offset = int.from_bytes(packed[entry + 12:entry + 16], 'little')
    yield 'src-tauri/icons/window.png', packed[offset:offset + length]


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--check", action="store_true", help="Verify generated assets without writing files.")
    args = cli.parse_args()
    for filename, data in assets():
        output = ROOT / filename
        if args.check:
            present = output.read_bytes()
            if filename.endswith('.svg'):
                present = present.replace(b'\r\n', b'\n')
            if data != present:
                raise SystemExit("Out of date: " + filename)
        else:
            output.parent.mkdir(parents=True, exist_ok=True)
            output.write_bytes(data)
        print(f"{filename} ({len(data)} bytes)")
