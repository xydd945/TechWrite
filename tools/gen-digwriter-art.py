"""生成三卡片安装向导与 DigWriter 主程序共用的 SVG、PNG 和 ICO。"""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
ICONS = ROOT / "src-tauri/icons"
SS = 4


# Share the same two contours between the web mark and native icon sizes.
# Each tuple is a straight endpoint or a cubic curve (two controls + endpoint).
MARK = [
    ("#67F6D3", [(18, 12), (37, 12), (50, 12, 58, 20, 56, 32),
                 (54, 44, 44, 52, 30, 52), (22, 52), (25, 42), (31, 42),
                 (39, 42, 44, 38, 45, 32), (46, 26, 42, 22, 36, 22), (15, 22)]),
    ("#F4FFFC", [(14, 26), (25, 26), (17, 52), (6, 52)]),
]


def svg_mark():
    paths = []
    for fill, points in MARK:
        commands = ["M" if i == 0 else "C" if len(p) == 6 else "L"
                    for i, p in enumerate(points)]
        data = "".join(c + " ".join(map(str, p)) for c, p in zip(commands, points))
        paths.append(f'  <path fill="{fill}" d="{data}Z"/>')
    return '\n'.join(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">',
                      '  <rect width="64" height="64" rx="15" fill="#10212B"/>',
                      *paths, '</svg>', ''])


def badge(size):
    scale = size * SS / 64
    image = Image.new("RGBA", (size * SS, size * SS))
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((0, 0, image.width - 1, image.height - 1),
                           radius=round(15 * scale), fill="#10212B")
    for fill, points in MARK:
        contour = []
        for p in points:
            if len(p) == 2:
                contour.append(p)
                continue
            x, y = contour[-1]
            for step in range(1, 129):
                t = step / 128
                u = 1 - t
                contour.append(tuple(u**3 * a + 3*u*u*t*b + 3*u*t*t*c + t**3*d
                                     for a, b, c, d in zip((x, y), p, p[2:], p[4:])))
        draw.polygon([(x * scale, y * scale) for x, y in contour], fill=fill)
    return image.resize((size, size), Image.Resampling.LANCZOS)


def main():
    ICONS.mkdir(parents=True, exist_ok=True)
    (ROOT / "ui/assets/digwriter.svg").write_text(svg_mark(), encoding="utf-8", newline="\n")
    icon = badge(1024)
    icon.save(ICONS / "icon.png")
    icon.save(ICONS / "icon-source.png")
    icon.save(
        ICONS / "icon.ico",
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )


if __name__ == "__main__":
    main()
