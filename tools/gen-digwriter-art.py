"""生成 DigWriter 品牌资源：应用图标（PNG/ICO）、NSIS 头图与侧栏图。

用法：python tools/gen-digwriter-art.py
输出：src-tauri/icons/icon.png、icon-source.png、icon.ico、
      src-tauri/icons/installer-header.bmp、installer-sidebar.bmp
"""
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import os

HERE = os.path.dirname(os.path.abspath(__file__))
ICONS = os.path.join(HERE, "..", "src-tauri", "icons")
SS = 4
FONT_DIR = "C:/Windows/Fonts"


def font(name, size):
    path = os.path.join(FONT_DIR, name)
    if os.path.exists(path):
        return ImageFont.truetype(path, int(round(size)))
    return ImageFont.load_default()


def diagonal_gradient(w, h, top_left, bottom_right, low_res=256):
    """对角线渐变（低分辨率逐像素生成后放大，足够平滑且快）。"""
    small = Image.new("RGB", (low_res, low_res))
    px = small.load()
    for y in range(low_res):
        for x in range(low_res):
            t = (x / (low_res - 1)) * 0.42 + (y / (low_res - 1)) * 0.58
            px[x, y] = tuple(
                int(top_left[i] + (bottom_right[i] - top_left[i]) * t) for i in range(3)
            )
    return small.resize((w, h), Image.BICUBIC)


def rounded_mask(size, box, radius):
    mask = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(mask)
    d.rounded_rectangle(box, radius=radius, fill=255)
    return mask


def badge(size):
    """DigWriter 徽标：深夜蓝→宝蓝渐变圆角方块，白色 D 字标，字腔内青色数字脉冲，
    右侧琥珀色文本光标。返回 size×size RGBA 图。"""
    S = size * 3
    k = S / 1024.0

    def sc(v):
        return int(round(v * k))

    canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    # 圆角方块底
    badge_box = (sc(32), sc(32), sc(992), sc(992))
    badge_mask = rounded_mask(S, badge_box, sc(216))
    bg = diagonal_gradient(S, S, (9, 16, 44), (37, 99, 235))
    # 右上角冷色辉光
    glow = Image.new("RGBA", (256, 256), (0, 0, 0, 0))
    gp = glow.load()
    cx, cy, rad = 205.0, 48.0, 150.0
    for y in range(256):
        for x in range(256):
            d = ((x - cx) ** 2 + (y - cy) ** 2) ** 0.5
            a = max(0.0, 1.0 - d / rad)
            gp[x, y] = (56, 189, 248, int(96 * a * a))
    glow = glow.resize((S, S), Image.BICUBIC)
    bg = bg.convert("RGBA")
    bg.alpha_composite(glow)
    bg = bg.convert("RGB")
    canvas.paste(bg, (0, 0), badge_mask)

    # 内描边（顶部微亮）
    d = ImageDraw.Draw(canvas, "RGBA")
    d.rounded_rectangle(
        (sc(42), sc(42), sc(982), sc(982)),
        radius=sc(207),
        outline=(255, 255, 255, 38),
        width=max(2, sc(5)),
    )

    # 白色 D 字标：外轮廓 = 圆角直边柱 ∪ 右侧椭圆；内字腔同理
    outer = Image.new("L", (S, S), 0)
    od = ImageDraw.Draw(outer)
    od.rounded_rectangle((sc(196), sc(220), sc(612), sc(806)), radius=sc(66), fill=255)
    od.ellipse((sc(350), sc(220), sc(766), sc(806)), fill=255)
    inner = Image.new("L", (S, S), 0)
    idraw = ImageDraw.Draw(inner)
    idraw.rounded_rectangle((sc(350), sc(354), sc(520), sc(672)), radius=sc(46), fill=255)
    idraw.ellipse((sc(424), sc(354), sc(594), sc(672)), fill=255)
    # 从外轮廓里扣掉字腔
    outer_np = outer.load()
    inner_np = inner.load()
    dm = Image.new("L", (S, S), 0)
    dmp = dm.load()
    px_range = range(S)
    for y in px_range:
        for x in px_range:
            if outer_np[x, y] and not inner_np[x, y]:
                dmp[x, y] = 255
    # D 的轻微纵向明暗渐变（上白下淡蓝）
    white = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    wp = white.load()
    for y in px_range:
        t = y / (S - 1)
        col = (
            int(255 - 12 * t),
            int(255 - 8 * t),
            255,
            255,
        )
        for x in px_range:
            if dm.getpixel((x, y)):
                wp[x, y] = col
    canvas.alpha_composite(white)

    # 字腔内的数字方波（青色）
    wave_w = max(4, sc(26))
    lo, hi = sc(584), sc(440)
    xs = [sc(340), sc(384), sc(384), sc(432), sc(432), sc(482), sc(482), sc(530), sc(530), sc(582)]
    ys = [lo, lo, hi, hi, lo, lo, hi, hi, lo, lo]
    pts = list(zip(xs, ys))
    d.line(pts, fill=(125, 211, 252, 255), width=wave_w, joint="curve")
    for p in pts:
        r = wave_w // 2
        d.ellipse((p[0] - r, p[1] - r, p[0] + r, p[1] + r), fill=(125, 211, 252, 255))

    # 右侧琥珀色文本光标
    d.rounded_rectangle(
        (sc(822), sc(268), sc(872), sc(756)),
        radius=sc(25),
        fill=(251, 146, 60, 255),
    )

    return canvas.resize((size, size), Image.LANCZOS)


def header():
    w, h = 150 * SS, 57 * SS
    img = Image.new("RGB", (w, h), (255, 255, 255))
    # 以 4x 尺寸渲染图标保证在 BMP 中清晰
    mark_hi = badge(43 * SS)
    img.paste(mark_hi.resize((43 * SS, 43 * SS), Image.LANCZOS), (6 * SS, 7 * SS),
              mark_hi.resize((43 * SS, 43 * SS), Image.LANCZOS))
    d = ImageDraw.Draw(img)
    d.text((55 * SS, 9 * SS), "DigWriter", font=font("segoeuib.ttf", 16 * SS), fill=(15, 23, 42))
    d.text((56 * SS, 32 * SS), "FPGA 文档工作台", font=font("msyh.ttc", 9.5 * SS), fill=(100, 116, 139))
    return img.resize((150, 57), Image.LANCZOS)


def sidebar():
    w, h = 164 * SS, 314 * SS
    img = diagonal_gradient(w, h, (8, 16, 40), (30, 58, 138), low_res=200).convert("RGBA")
    d = ImageDraw.Draw(img, "RGBA")

    mark = badge(46 * SS)
    img.alpha_composite(mark, (16 * SS, 20 * SS))
    d.text((68 * SS, 23 * SS), "DigWriter", font=font("segoeuib.ttf", 17 * SS), fill=(248, 250, 252))
    d.text((69 * SS, 46 * SS), "FPGA 文档工作台", font=font("msyh.ttc", 9 * SS), fill=(148, 170, 205))

    # 分隔线
    d.line([(16 * SS, 88 * SS), ((164 - 16) * SS, 88 * SS)], fill=(255, 255, 255, 36), width=max(1, SS))

    d.text((16 * SS, 104 * SS), "SETUP · 安装向导", font=font("msyhbd.ttc", 9 * SS), fill=(103, 232, 249))

    rows = ["本地写作 · 离线可用", "寄存器 · 时序 · PDF", "单文件 HTML 交付"]
    for i, row in enumerate(rows):
        yy = (132 + i * 21) * SS
        d.ellipse((17 * SS, yy + 4 * SS, 21 * SS, yy + 8 * SS), fill=(251, 146, 60, 255))
        d.text((28 * SS, yy), row, font=font("msyh.ttc", 8.5 * SS), fill=(203, 213, 225))

    d.line([(16 * SS, 224 * SS), ((164 - 16) * SS, 224 * SS)], fill=(255, 255, 255, 30), width=max(1, SS))
    d.text((16 * SS, 240 * SS), "面向 FPGA / 数字电路工程师", font=font("msyh.ttc", 8 * SS), fill=(148, 163, 184))
    d.text((16 * SS, 254 * SS), "的本地文档工作台", font=font("msyh.ttc", 8 * SS), fill=(148, 163, 184))

    d.text((16 * SS, 288 * SS), "github.com/xydd945/TechWrite", font=font("consola.ttf", 7 * SS), fill=(120, 140, 172))
    # 底部细亮线
    d.rectangle([0, h - 3 * SS, w, h], fill=(251, 146, 60, 220))
    return img.convert("RGB").resize((164, 314), Image.LANCZOS)


def main():
    os.makedirs(ICONS, exist_ok=True)
    icon = badge(1024)
    icon.save(os.path.join(ICONS, "icon.png"))
    icon.save(os.path.join(ICONS, "icon-source.png"))
    icon.save(
        os.path.join(ICONS, "icon.ico"),
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    hdr = header()
    hdr.save(os.path.join(ICONS, "installer-header.bmp"))
    sb = sidebar()
    sb.save(os.path.join(ICONS, "installer-sidebar.bmp"))
    print("icon", icon.size, "header", hdr.size, "sidebar", sb.size)


if __name__ == "__main__":
    main()
