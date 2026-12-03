"""生成 NSIS 安装器头图与侧栏图（150x57 / 164x314），4x 超采样后缩放。"""
from PIL import Image, ImageDraw, ImageFont
import math, os

SS = 4
NAVY = (10, 22, 42)
NAVY2 = (16, 44, 82)
CYAN = (61, 214, 255)
VIOLET = (122, 92, 255)
WHITE = (242, 247, 255)
DIM = (150, 176, 205)


def font(name, size):
    for path in [f"C:/Windows/Fonts/{name}"]:
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def vgrad(size, top, bottom):
    w, h = size
    img = Image.new("RGB", (w, h))
    d = ImageDraw.Draw(img)
    for y in range(h):
        t = y / max(1, h - 1)
        c = tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3))
        d.line([(0, y), (w, y)], fill=c)
    return img


def dgrad(w, h):
    """对角线渐变：左上靛蓝 → 右下深海军蓝。"""
    img = Image.new("RGB", (w, h))
    px = img.load()
    a = (28, 48, 96)
    b = (8, 16, 34)
    for y in range(h):
        for x in range(w):
            t = (x / max(1, w - 1) * 0.55 + y / max(1, h - 1) * 0.45)
            px[x, y] = tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))
    return img


def grid(draw, w, h, step, fill):
    for x in range(0, w, step):
        draw.line([(x, 0), (x, h)], fill=fill, width=1)
    for y in range(0, h, step):
        draw.line([(0, y), (w, y)], fill=fill, width=1)


def square_wave(draw, x0, x1, y, amp, period, color, width=2):
    pts, x, high = [], x0, True
    step = period // 2
    while x < x1:
        pts.append((x, y - amp if high else y))
        x_next = min(x + step, x1)
        pts.append((x_next, y - amp if high else y))
        high = not high
        x = x_next
    draw.line(pts, fill=color, width=width)


def header():
    w, h = 150 * SS, 57 * SS
    img = dgrad(w, h)
    d = ImageDraw.Draw(img, "RGBA")
    grid(d, w, h, 12 * SS, (255, 255, 255, 10))
    # 右侧波形
    square_wave(d, int(w * 0.42), w - 2 * SS, int(h * 0.70), int(h * 0.16),
                int(w * 0.09), (*CYAN, 200), max(1, SS // 2))
    # 左侧光带
    d.rectangle([0, 0, 3 * SS, h], fill=(*CYAN, 230))
    d.text((9 * SS, 12 * SS), "TechWriter", font=font("msyhbd.ttc", 15 * SS), fill=WHITE)
    d.text((9 * SS, 33 * SS), "FPGA 文档工作台", font=font("msyh.ttc", 9 * SS), fill=DIM)
    return img.resize((150, 57), Image.LANCZOS)


def sidebar():
    w, h = 164 * SS, 314 * SS
    img = dgrad(w, h)
    d = ImageDraw.Draw(img, "RGBA")
    grid(d, w, h, 14 * SS, (255, 255, 255, 12))
    # 顶部徽标：渐变圆环 + TW
    cx, cy, r = w // 2, int(h * 0.16), int(26 * SS)
    ring = Image.new("RGBA", (r * 2 + 8, r * 2 + 8), (0, 0, 0, 0))
    rd = ImageDraw.Draw(ring)
    steps = 120
    for i in range(steps):
        t = i / steps
        col = tuple(int(CYAN[k] + (VIOLET[k] - CYAN[k]) * t) for k in range(3)) + (255,)
        a0, a1 = math.radians(t * 360), math.radians((t + 1.6) * 360)
        rd.arc([4, 4, r * 2 + 4, r * 2 + 4], a0 * 180 / math.pi, a1 * 180 / math.pi, fill=col, width=3 * SS)
    img.paste(ring, (cx - r - 4, cy - r - 4), ring)
    d.ellipse([cx - r + 6 * SS, cy - r + 6 * SS, cx + r - 6 * SS, cy + r - 6 * SS], fill=(12, 26, 48, 255))
    tw = font("msyhbd.ttc", 20 * SS)
    bb = d.textbbox((0, 0), "TW", font=tw)
    d.text((cx - (bb[2] - bb[0]) / 2, cy - (bb[3] - bb[1]) / 2 - 2 * SS), "TW", font=tw,
           fill=(235, 245, 255))
    # 标题
    title = font("msyhbd.ttc", 15 * SS)
    bb = d.textbbox((0, 0), "TechWriter", font=title)
    d.text(((w - (bb[2] - bb[0])) / 2, int(h * 0.30)), "TechWriter", font=title, fill=WHITE)
    sub = font("msyh.ttc", 9 * SS)
    text = "FPGA 文档工作台"
    bb = d.textbbox((0, 0), text, font=sub)
    d.text(((w - (bb[2] - bb[0])) / 2, int(h * 0.30) + 22 * SS), text, font=sub, fill=(150, 200, 235))
    # 分隔线
    y = int(h * 0.42)
    d.line([(int(w * 0.18), y), (int(w * 0.82), y)], fill=(90, 120, 160, 120), width=max(1, SS // 2))
    # 中部波形
    square_wave(d, int(w * 0.14), int(w * 0.86), int(h * 0.55), int(h * 0.035),
                int(w * 0.12), (*CYAN, 190), max(1, SS // 2))
    # 特性行
    feat = font("msyh.ttc", 8 * SS)
    rows = ["寄存器 / 时序 / 电路仿真", "单文件 HTML 交付", "本地离线 · Git 友好"]
    for i, row in enumerate(rows):
        yy = int(h * 0.64) + i * 14 * SS
        d.ellipse([13 * SS, yy + 3 * SS, 17 * SS, yy + 7 * SS], fill=(*CYAN, 200))
        d.text((21 * SS, yy), row, font=feat, fill=DIM)
    # 底部版本
    ver = font("consola.ttf", 8 * SS)
    text = "v1.24.2"
    bb = d.textbbox((0, 0), text, font=ver)
    d.text(((w - (bb[2] - bb[0])) / 2, h - 16 * SS), text, font=ver, fill=(110, 140, 175))
    d.rectangle([0, h - 3 * SS, w, h], fill=(*VIOLET, 180))
    return img.resize((164, 314), Image.LANCZOS)


header().save("src-tauri/icons/installer-header.bmp")
sidebar().save("src-tauri/icons/installer-sidebar.bmp")
print("header", Image.open("src-tauri/icons/installer-header.bmp").size)
print("sidebar", Image.open("src-tauri/icons/installer-sidebar.bmp").size)
