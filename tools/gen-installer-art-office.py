"""Office 风格安装器位图（150x57 头图 / 164x314 侧栏），4x 超采样。"""
from PIL import Image, ImageDraw, ImageFont
import os

SS = 4
BLUE = (0, 120, 212)      # Office #0078D4
BLUE_D = (16, 110, 190)
INK = (50, 49, 48)        # #323130
SUB = (96, 94, 92)        # #605E5C
FAINT = (161, 159, 157)   # #A19F9D
LINE = (237, 235, 233)    # #EDEBE9
WHITE = (255, 255, 255)


def font(name, size):
    p = f"C:/Windows/Fonts/{name}"
    return ImageFont.truetype(p, size) if os.path.exists(p) else ImageFont.load_default()


def squares(draw, x, y, unit, gap=2):
    """Office 四象限色块的抽象化：四个蓝色系方块。"""
    cols = [BLUE, (43, 136, 216), (16, 110, 190), (94, 160, 239)]
    for i, c in enumerate(cols):
        cx = x + (i % 2) * (unit + gap)
        cy = y + (i // 2) * (unit + gap)
        draw.rectangle([cx, cy, cx + unit, cy + unit], fill=c)


def header():
    w, h = 150 * SS, 57 * SS
    img = Image.new("RGB", (w, h), WHITE)
    d = ImageDraw.Draw(img)
    squares(d, 10 * SS, 17 * SS, 11 * SS, 2 * SS)
    d.text((38 * SS, 12 * SS), "TechWriter", font=font("msyhbd.ttc", 14 * SS), fill=INK)
    d.text((38 * SS, 32 * SS), "FPGA 文档工作台", font=font("msyh.ttc", 8 * SS), fill=SUB)
    d.rectangle([0, h - 2 * SS, w, h], fill=BLUE)
    return img.resize((150, 57), Image.LANCZOS)


def sidebar():
    w, h = 164 * SS, 314 * SS
    img = Image.new("RGB", (w, h), WHITE)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, w, 5 * SS], fill=BLUE)
    squares(d, int(w / 2 - 21 * SS), 34 * SS, 20 * SS, 3 * SS)
    title = font("msyhbd.ttc", 15 * SS)
    bb = d.textbbox((0, 0), "TechWriter", font=title)
    d.text(((w - (bb[2] - bb[0])) / 2, 92 * SS), "TechWriter", font=title, fill=INK)
    sub = font("msyh.ttc", 9 * SS)
    t2 = "FPGA 文档工作台"
    bb = d.textbbox((0, 0), t2, font=sub)
    d.text(((w - (bb[2] - bb[0])) / 2, 116 * SS), t2, font=sub, fill=SUB)
    d.line([(int(w * 0.16), 142 * SS), (int(w * 0.84), 142 * SS)], fill=LINE, width=SS)
    feat = font("msyh.ttc", 8 * SS)
    rows = ["寄存器 / 时序 / 电路仿真", "单文件 HTML 交付", "本地离线 · Git 友好"]
    for i, row in enumerate(rows):
        yy = 162 * SS + i * 16 * SS
        d.ellipse([14 * SS, yy + 3 * SS, 18 * SS, yy + 7 * SS], fill=BLUE)
        d.text((24 * SS, yy), row, font=feat, fill=SUB)
    d.line([(int(w * 0.16), 254 * SS), (int(w * 0.84), 254 * SS)], fill=LINE, width=SS)
    tip = font("msyh.ttc", 7 * SS)
    t3 = "点击「下一步」开始安装"
    bb = d.textbbox((0, 0), t3, font=tip)
    d.text(((w - (bb[2] - bb[0])) / 2, 266 * SS), t3, font=tip, fill=FAINT)
    ver = font("consola.ttf", 8 * SS)
    t4 = "v1.24.7"
    bb = d.textbbox((0, 0), t4, font=ver)
    d.text(((w - (bb[2] - bb[0])) / 2, h - 22 * SS), t4, font=ver, fill=FAINT)
    d.rectangle([0, h - 3 * SS, w, h], fill=BLUE)
    return img.resize((164, 314), Image.LANCZOS)


header().save("src-tauri/icons/installer-header.bmp")
sidebar().save("src-tauri/icons/installer-sidebar.bmp")
print("office art ok")
