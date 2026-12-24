# -*- coding: utf-8 -*-
"""生成 DigWriter Inno Setup 安装器（Botva2 皮肤）所需图片资源。

设计坐标逻辑尺寸 600x400；主图输出 1200x800（2x），运行时由 Inno 按 DPI 缩放。
按钮素材为 4 态纵向切片（常态 / 悬停 / 按下 / 禁用），
复选与单选卡片为 8 态纵向切片（未选 4 态 + 已选 4 态）。
"""
import os
import sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter

try:
    import numpy as np
except Exception:  # pragma: no cover
    np = None

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "src-tauri", "inno", "assets")
ICON = os.path.join(ROOT, "src-tauri", "icons", "icon.png")
VERSION = "2.3.0"
if len(sys.argv) > 1:
    VERSION = sys.argv[1]
if "--out" in sys.argv:
    OUT = sys.argv[sys.argv.index("--out") + 1]

LOGICAL_W, LOGICAL_H = 600, 400
BG_SCALE = 2          # 背景主图最终像素 = 逻辑尺寸 * 2
SS = 4                # 绘制超采样倍率
FONT_DIR = "C:/Windows/Fonts/"

# 调色板
INK = (8, 21, 48)
TEXT = (19, 38, 72)
MUTED = (108, 125, 153)
ACCENT = (37, 99, 235)
ACCENT_D = (29, 78, 216)
CYAN = (56, 189, 248)
GREEN = (15, 157, 107)
BG = (242, 246, 253)
WHITE = (255, 255, 255)


def F(name, size):
    return ImageFont.truetype(FONT_DIR + name, max(1, int(round(size))))


def rounded_mask(size, radius):
    m = Image.new("L", size, 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, size[0] - 1, size[1] - 1], radius=radius, fill=255)
    return m


def downsample(img, factor):
    w, h = img.size
    return img.resize((max(1, round(w / factor)), max(1, round(h / factor))), Image.LANCZOS)


# ---------------------------------------------------------------------------
# 背景图
# ---------------------------------------------------------------------------

def draw_hero(width, height):
    """画顶部深蓝渐变 Hero（逻辑 600x216，已超采样 SS）。"""
    W, H = width * SS, height * SS
    if np is not None:
        yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
        t = yy / max(1, H - 1)
        c1 = np.array([8, 24, 58], dtype=np.float32)
        c2 = np.array([20, 66, 172], dtype=np.float32)
        arr = c1[None, None, :] + (c2 - c1)[None, None, :] * t[..., None]

        def glow(cx, cy, r, color, strength):
            d = np.sqrt((xx - cx * SS) ** 2 + (yy - cy * SS) ** 2) / (r * SS)
            g = np.clip(1.0 - d, 0.0, 1.0) ** 2 * strength
            return g[..., None] * np.array(color, dtype=np.float32)[None, None, :]

        arr += glow(520, 0, 250, (64, 148, 255), 0.62)
        arr += glow(40, 240, 200, (40, 190, 240), 0.28)
        arr += glow(320, 230, 170, (96, 78, 250), 0.16)
        arr = np.clip(arr, 0, 255).astype("uint8")
        hero = Image.fromarray(arr, "RGB").convert("RGBA")
    else:
        hero = Image.new("RGBA", (W, H), (8, 24, 58, 255))
        d = ImageDraw.Draw(hero)
        for yy in range(H):
            t = yy / max(1, H - 1)
            d.line([(0, yy), (W, yy)], fill=(int(8 + 12 * t), int(24 + 42 * t), int(58 + 114 * t), 255))

    # 装饰统一画在独立透明层上再合成，避免 RGBA 画布上直接覆盖 alpha 产生透明线
    ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    # 细网格
    step = 24 * SS
    for x in range(0, W, step):
        d.line([(x, 0), (x, H)], fill=(255, 255, 255, 9), width=SS)
    for y in range(0, H, step):
        d.line([(0, y), (W, y)], fill=(255, 255, 255, 9), width=SS)
    # 大圆弧装饰
    d.ellipse([470 * SS, 20 * SS, 700 * SS, 250 * SS], outline=(150, 205, 255, 34), width=SS * 2)
    d.ellipse([505 * SS, 55 * SS, 665 * SS, 215 * SS], outline=(150, 205, 255, 26), width=SS * 2)
    # 数字方波（右侧）
    pts = []
    x0, y_hi, y_lo, seg = 330, 118, 140, 11
    x = x0
    level = y_lo
    while x < 615:
        pts.append((x, level))
        x += seg
        pts.append((x, level))
        level = y_hi if level == y_lo else y_lo
    d.line([(px * SS, py * SS) for px, py in pts], fill=(125, 225, 255, 60), width=SS, joint="curve")
    # 节点圆点
    for px, py in pts[1:-1:2]:
        d.ellipse([(px - 2.2) * SS, (py - 2.2) * SS, (px + 2.2) * SS, (py + 2.2) * SS],
                  fill=(150, 235, 255, 120))
    # 正弦波（左侧底部）
    sine = []
    for i in range(0, 241):
        px = 20 + i
        py = 188 + 7 * __import__("math").sin(i / 14.0)
        sine.append((px * SS, py * SS))
    d.line(sine, fill=(90, 200, 255, 40), width=SS, joint="curve")
    return Image.alpha_composite(hero, ov)


def draw_brand(img, card_top=188):
    """在背景图上绘制品牌区（图标 + 字标 + 标语 + 版本徽标）。坐标逻辑、超采样 SS。"""
    # 图标（原图 1024，含透明圆角；先贴一层柔光）
    icon_sz = 60
    glow = Image.new("RGBA", (SS * (icon_sz + 40), SS * (icon_sz + 40)), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.rounded_rectangle([SS * 20, SS * 20, SS * (20 + icon_sz), SS * (20 + icon_sz)], radius=SS * 14,
                         fill=(120, 190, 255, 120))
    glow = glow.filter(ImageFilter.GaussianBlur(SS * 9))
    img.alpha_composite(glow, (SS * (40 - 20), SS * (44 - 20)))
    icon = Image.open(ICON).convert("RGBA").resize((icon_sz * SS, icon_sz * SS), Image.LANCZOS)
    img.alpha_composite(icon, (SS * 40, SS * 44))

    ov = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    # 字标
    f_mark = F("seguisb.ttf", 35 * SS)
    d.text((SS * 120, SS * 37), "DigWriter", font=f_mark, fill=(255, 255, 255, 255), anchor="la")
    f_tag = F("msyh.ttc", 13.5 * SS)
    d.text((SS * 122, SS * 86), "FPGA 文档工作台", font=f_tag, fill=(186, 216, 255, 235), anchor="la")

    # 版本徽标
    f_ver = F("seguisb.ttf", 10.5 * SS)
    vtxt = "v" + VERSION
    bbox = d.textbbox((0, 0), vtxt, font=f_ver)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    vx, vy, vh = 122, 108, 22
    vw = (tw / SS) + 22
    d.rounded_rectangle([SS * vx, SS * vy, SS * (vx + vw), SS * (vy + vh)], radius=SS * 11,
                        fill=(255, 255, 255, 26), outline=(160, 205, 255, 86), width=max(1, SS // 2))
    d.text((SS * (vx + vw / 2), SS * (vy + vh / 2) - SS * 0.5), vtxt, font=f_ver,
           fill=(235, 245, 255, 245), anchor="mm")
    img.alpha_composite(ov)


def card_layer(img):
    """白色圆角内容卡片（逻辑 28,188 → 572,342）+ 阴影。"""
    # 阴影
    shadow = Image.new("RGBA", img.size, (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.rounded_rectangle([SS * 28, SS * 193, SS * 572, SS * 347], radius=SS * 18, fill=(12, 36, 86, 64))
    shadow = shadow.filter(ImageFilter.GaussianBlur(SS * 10))
    img.alpha_composite(shadow)
    ov = Image.new("RGBA", img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    d.rounded_rectangle([SS * 28, SS * 188, SS * 572, SS * 342], radius=SS * 16,
                        fill=WHITE + (255,), outline=(224, 233, 247, 255), width=SS)
    img.alpha_composite(ov)
    # 顶部细高光
    hl = Image.new("RGBA", img.size, (0, 0, 0, 0))
    ImageDraw.Draw(hl).line([(SS * 46, SS * 189), (SS * 554, SS * 189)], fill=(255, 255, 255, 180), width=SS)
    img.alpha_composite(hl)


def draw_bg_page(page):
    cv = Image.new("RGBA", (LOGICAL_W * SS, LOGICAL_H * SS), BG + (255,))
    hero = draw_hero(LOGICAL_W, 216)
    cv.alpha_composite(hero, (0, 0))
    card_layer(cv)
    draw_brand(cv)
    ov = Image.new("RGBA", cv.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)

    f_eyebrow = F("msyhbd.ttc", 10.5 * SS)
    f_title = F("msyhbd.ttc", 23.5 * SS)
    f_desc = F("msyh.ttc", 12 * SS)
    f_small = F("msyh.ttc", 10.5 * SS)
    f_strip = F("msyh.ttc", 10 * SS)

    def text(x, y, s, font, fill, anchor="la"):
        d.text((SS * x, SS * y), s, font=font, fill=fill, anchor=anchor)

    def strip():
        d.rounded_rectangle([SS * 44, SS * 282, SS * 556, SS * 326], radius=SS * 10,
                            fill=(241, 246, 255, 255), outline=(222, 233, 250, 255), width=SS)
        text(56, 288, "安装位置", f_strip, (126, 141, 166, 255))
        # 303 以下留给 Inno 动态路径标签

    if page == "welcome":
        text(52, 203, "GETTING STARTED  ·  首次安装", f_eyebrow, ACCENT + (255,))
        text(52, 217, "安装 DigWriter", f_title, TEXT + (255,))
        text(52, 258, "面向 FPGA / 数字电路工程师的本地 Markdown 工作台。", f_desc, MUTED + (255,))
        strip()
    elif page == "manage":
        text(52, 203, "INSTALLED  ·  已安装管理", f_eyebrow, ACCENT + (255,))
        text(52, 217, "管理 DigWriter", f_title, TEXT + (255,))
        # 258 行由 Inno 动态标签填充（已安装 / 安装包版本）
        # 选项卡片由 Botva2 叠加（44,278 / 306,278 → 各 250x38）
        text(52, 322, "卸载完成后安装向导会直接退出，不会重新安装。", f_small, MUTED + (255,))
    elif page == "installing":
        text(52, 203, "INSTALLING  ·  正在安装", f_eyebrow, ACCENT + (255,))
        text(52, 217, "正在安装 DigWriter", f_title, TEXT + (255,))
        text(52, 258, "正在把程序文件与本地资源写入你的电脑。", f_desc, MUTED + (255,))
        # 进度区改为 8 颗 LED 二进制计数器：灯体由 Code.iss 动态点亮
        # 灯体逻辑坐标 x = 60 + i*61、y = 294，占 52x24；贴图 60x32 含 4px 光晕边。
        f_cap = F("msyh.ttc", 9.8 * SS)
        text(52, 323, "PROGRESS REGISTER  ·  8 位二进制 LED 计数，完成后自动进入下一步", f_cap,
             (126, 141, 166, 255))
    elif page == "finish":
        text(52, 203, "ALL SET  ·  安装完成", f_eyebrow, GREEN + (255,))
        text(52, 217, "一切就绪，开始创作", f_title, TEXT + (255,))
        text(52, 258, "DigWriter " + VERSION + " 已安装到你的电脑。文档与设置只保存在本机。", f_desc, MUTED + (255,))
        strip()
    else:
        raise SystemExit("unknown page " + page)

    cv = Image.alpha_composite(cv, ov)
    out = downsample(cv, SS // BG_SCALE)
    out.save(os.path.join(OUT, "bg_" + page + ".png"))
    return out


# ---------------------------------------------------------------------------
# 按钮 / 复选 / 进度条切片
# ---------------------------------------------------------------------------

def vertical_gradient(w, h, top, bottom):
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    for y in range(h):
        t = y / max(1, h - 1)
        c = tuple(int(round(top[i] + (bottom[i] - top[i]) * t)) for i in range(3))
        d.line([(0, y), (w, y)], fill=c + (255,))
    return img


def draw_primary_state(w, h, text, state):
    """逻辑 w x h（1x），超采样 SS。state: 0 常态 / 1 悬停 / 2 按下 / 3 禁用。"""
    W, H = w * SS, h * SS
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    # 阴影
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    dy = SS * (1.6 if state == 2 else 2.6)
    sd.rounded_rectangle([SS * 2, SS * 2 + dy, W - SS * 2, H - SS * 2 + dy], radius=SS * 10,
                         fill=(20, 60, 160, 110 if state != 3 else 40))
    shadow = shadow.filter(ImageFilter.GaussianBlur(SS * 3.2))
    img.alpha_composite(shadow)

    bh = H - SS * 4  # 留出底部阴影
    if state == 0:
        top, bot = (66, 137, 250), (30, 84, 224)
    elif state == 1:
        top, bot = (104, 172, 255), (40, 104, 240)
    elif state == 2:
        top, bot = (30, 70, 186), (24, 62, 176)
    else:
        top, bot = (206, 216, 231), (184, 197, 217)
    grad = vertical_gradient(W, bh, top, bot)
    mask = Image.new("L", (W, bh), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, W - 1, bh - 1], radius=SS * 10, fill=255)
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    layer.paste(grad, (0, 0), mask)
    # 顶部高光
    if state != 3:
        hl = Image.new("RGBA", (W, bh), (0, 0, 0, 0))
        ImageDraw.Draw(hl).rounded_rectangle([SS * 2, SS * 1.4, W - SS * 2, SS * 7], radius=SS * 6,
                                             fill=(255, 255, 255, 26))
        layer.alpha_composite(hl)
    img.alpha_composite(layer)
    d = ImageDraw.Draw(img, "RGBA")
    f = F("msyhbd.ttc", 14.5 * SS)
    color = (255, 255, 255, 255) if state != 3 else (246, 249, 253, 240)
    d.text((W / 2, bh / 2 - SS * 0.4), text, font=f, fill=color, anchor="mm")
    return downsample(img, SS // 2)


def make_sprite(name, w, h, draw_state, states=4):
    sheet = Image.new("RGBA", (w * 2, h * 2 * states), (0, 0, 0, 0))
    for i in range(states):
        st = draw_state(i)
        sheet.paste(st, (0, i * h * 2))
    sheet.save(os.path.join(OUT, name + ".png"))
    return sheet


def primary_button(name, text):
    w, h = 172, 40
    make_sprite(name, w, h, lambda st: draw_primary_state(w, h, text, st))


def draw_ghost_state(w, h, text, state):
    W, H = w * SS, h * SS
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, "RGBA")
    if state == 0:
        fill, outline, txt = (255, 255, 255, 235), (211, 222, 240, 255), (74, 96, 128, 255)
    elif state == 1:
        fill, outline, txt = (238, 245, 255, 255), (151, 185, 240, 255), (37, 99, 235, 255)
    elif state == 2:
        fill, outline, txt = (222, 235, 255, 255), (128, 166, 234, 255), (29, 78, 216, 255)
    else:
        fill, outline, txt = (247, 249, 252, 255), (226, 233, 243, 255), (176, 186, 202, 255)
    d.rounded_rectangle([SS, SS, W - SS, H - SS], radius=SS * 10, fill=fill, outline=outline, width=SS)
    f = F("msyhbd.ttc", 13 * SS)
    d.text((W / 2, H / 2 - SS * 0.4), text, font=f, fill=txt, anchor="mm")
    return downsample(img, SS // 2)


def ghost_button(name, text):
    w, h = 84, 40
    make_sprite(name, w, h, lambda st: draw_ghost_state(w, h, text, st))


def draw_chrome_state(w, h, kind, state):
    W, H = w * SS, h * SS
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, "RGBA")
    if state == 1:
        bg = (239, 68, 68, 235) if kind == "close" else (255, 255, 255, 42)
        d.rounded_rectangle([0, 0, W - 1, H - 1], radius=SS * 7, fill=bg)
    elif state == 2:
        bg = (185, 28, 28, 255) if kind == "close" else (255, 255, 255, 70)
        d.rounded_rectangle([0, 0, W - 1, H - 1], radius=SS * 7, fill=bg)
    icon = (255, 255, 255, 235) if state != 3 else (255, 255, 255, 80)
    if state == 1 and kind == "close":
        icon = (255, 255, 255, 255)
    cx, cy = W / 2, H / 2
    arm = SS * 4.6
    if kind == "close":
        d.line([(cx - arm, cy - arm), (cx + arm, cy + arm)], fill=icon, width=int(round(1.7 * SS)))
        d.line([(cx + arm, cy - arm), (cx - arm, cy + arm)], fill=icon, width=int(round(1.7 * SS)))
        r = SS * 0.85
        for sx in (-arm, arm):
            for sy in (-arm, arm):
                d.ellipse([cx + sx - r, cy + sy - r, cx + sx + r, cy + sy + r], fill=icon)
    else:
        d.line([(cx - SS * 5.2, cy), (cx + SS * 5.2, cy)], fill=icon, width=int(round(1.8 * SS)))
        r = SS * 0.8
        d.ellipse([cx - SS * 5.2 - r, cy - r, cx - SS * 5.2 + r, cy + r], fill=icon)
        d.ellipse([cx + SS * 5.2 - r, cy - r, cx + SS * 5.2 + r, cy + r], fill=icon)
    return downsample(img, SS // 2)


def chrome_button(name, kind):
    w, h = 26, 26
    make_sprite(name, w, h, lambda st: draw_chrome_state(w, h, kind, st))


def checkbox_len(w, text):
    return 24 + w


def draw_checkbox_state(w, h, text, state):
    W, H = w * SS, h * SS
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, "RGBA")
    checked = state >= 4
    sub = state % 4
    box = SS * 16
    by = (H - box) / 2
    if not checked:
        fills = [(255, 255, 255, 255), (244, 249, 255, 255), (228, 240, 255, 255), (242, 245, 250, 255)]
        lines = [(176, 194, 220, 255), (37, 99, 235, 255), (37, 99, 235, 255), (205, 214, 228, 255)]
    else:
        fills = [(37, 99, 235, 255), (59, 130, 246, 255), (29, 78, 216, 255), (168, 186, 220, 255)]
        lines = fills
    d.rounded_rectangle([SS * 0.8, by, SS * 0.8 + box, by + box], radius=SS * 4.2,
                        fill=fills[sub], outline=lines[sub], width=int(round(1.2 * SS)))
    if checked:
        pts = [(SS * 4.0, by + SS * 8.2), (SS * 7.0, by + SS * 11.1), (SS * 12.3, by + SS * 5.2)]
        d.line(pts, fill=(255, 255, 255, 245), width=int(round(1.9 * SS)), joint="curve")
        for (px_, py_) in (pts[0], pts[-1]):
            r = SS * 0.95
            d.ellipse([px_ - r, py_ - r, px_ + r, py_ + r], fill=(255, 255, 255, 245))
    f = F("msyh.ttc", 12 * SS)
    col = (59, 82, 112, 255) if sub != 3 else (170, 180, 196, 255)
    d.text((SS * 24, H / 2 - SS * 0.3), text, font=f, fill=col, anchor="lm")
    return downsample(img, SS // 2)


def checkbox(name, text):
    w, h = 24 + 112, 22  # 占位 w，实际按文本宽度由 make_sprite 固定
    # 按文本宽度计算逻辑宽度
    tmp = ImageDraw.Draw(Image.new("RGBA", (10, 10)))
    fnt = F("msyh.ttc", 12 * SS)
    bbox = tmp.textbbox((0, 0), text, font=fnt)
    w = 24 + int((bbox[2] - bbox[0]) / SS) + 4
    make_sprite(name, w, h, lambda st: draw_checkbox_state(w, h, text, st), states=8)


def draw_option_state(w, h, title, sub, state):
    W, H = w * SS, h * SS
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, "RGBA")
    checked = state >= 4
    sub_st = state % 4
    if not checked:
        bgs = [(255, 255, 255, 255), (246, 250, 255, 255), (234, 243, 255, 255), (248, 250, 253, 255)]
        borders = [(220, 230, 244, 255), (154, 188, 240, 255), (77, 128, 232, 255), (230, 236, 246, 255)]
    else:
        bgs = [(238, 246, 255, 255), (228, 240, 255, 255), (216, 233, 255, 255), (244, 247, 251, 255)]
        borders = [(37, 99, 235, 255), (37, 99, 235, 255), (29, 78, 216, 255), (176, 192, 216, 255)]
    d.rounded_rectangle([SS, SS, W - SS, H - SS], radius=SS * 9, fill=bgs[sub_st],
                        outline=borders[sub_st], width=int(round((1.4 if checked else 1.1) * SS)))
    # 单选圆点
    ccx, ccy, r = 21, 19, 7.6
    disabled = sub_st == 3
    if not checked:
        ring = (190, 202, 220, 255) if disabled else (154, 174, 204, 255)
        d.ellipse([SS * (ccx - r), SS * (ccy - r), SS * (ccx + r), SS * (ccy + r)],
                  fill=(255, 255, 255, 255), outline=ring, width=int(round(1.3 * SS)))
    else:
        ring = (176, 192, 216, 255) if disabled else (37, 99, 235, 255)
        d.ellipse([SS * (ccx - r), SS * (ccy - r), SS * (ccx + r), SS * (ccy + r)],
                  fill=(255, 255, 255, 255), outline=ring, width=int(round(1.6 * SS)))
        d.ellipse([SS * (ccx - 3.6), SS * (ccy - 3.6), SS * (ccx + 3.6), SS * (ccy + 3.6)], fill=ring)
    tcol = (19, 38, 72, 255) if not disabled else (170, 180, 196, 255)
    scol = (108, 125, 153, 255) if not disabled else (186, 194, 206, 255)
    d.text((SS * 36, SS * 7.5), title, font=F("msyhbd.ttc", 12.5 * SS), fill=tcol, anchor="la")
    d.text((SS * 36, SS * 23.5), sub, font=F("msyh.ttc", 9.8 * SS), fill=scol, anchor="la")
    return downsample(img, SS // 2)


def option(name, title, sub):
    w, h = 250, 38
    make_sprite(name, w, h, lambda st: draw_option_state(w, h, title, sub, st), states=8)


def led_sprite(weight, on):
    """8 位二进制进度寄存器中的一颗 LED（逻辑 60x32，灯体 52x24 + 4px 光晕边）。"""
    w, h = 60, 32
    W, H = w * SS, h * SS
    bx0, by0, bx1, by1 = SS * 4, SS * 4, SS * 56, SS * 28
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    if on:
        glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        ImageDraw.Draw(glow).rounded_rectangle([bx0, by0, bx1, by1], radius=SS * 7,
                                               fill=(56, 189, 248, 190))
        glow = glow.filter(ImageFilter.GaussianBlur(SS * 2.0))
        img.alpha_composite(glow)
        top, bottom, edge = (148, 234, 255), (37, 99, 235), (212, 245, 255)
    else:
        top, bottom, edge = (32, 56, 98), (13, 28, 56), (66, 102, 160)
    grad = vertical_gradient(W, H, top, bottom)
    mask = Image.new("L", (W, H), 0)
    ImageDraw.Draw(mask).rounded_rectangle([bx0, by0, bx1, by1], radius=SS * 7, fill=255)
    img.paste(grad, (0, 0), mask)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([bx0, by0, bx1, by1], radius=SS * 7, outline=edge + (255,),
                        width=max(1, SS // 2))
    hl = (255, 255, 255, 150) if on else (255, 255, 255, 36)
    d.rounded_rectangle([bx0 + SS * 4, by0 + SS * 2, bx1 - SS * 4, by0 + SS * 5],
                        radius=SS * 2, fill=hl)
    f_lbl = F("seguisb.ttf", 9.2 * SS)
    cx, cy = SS * 30, SS * 15.5
    if on:
        d.text((cx, cy + SS * 0.8), str(weight), font=f_lbl, fill=(8, 40, 92, 160), anchor="mm")
        d.text((cx, cy), str(weight), font=f_lbl, fill=(255, 255, 255, 255), anchor="mm")
    else:
        d.text((cx, cy), str(weight), font=f_lbl, fill=(124, 149, 196, 255), anchor="mm")
    img = downsample(img, SS // 2)
    img.save(os.path.join(OUT, "led_%d_%s.png" % (weight, "on" if on else "off")))


def main():
    os.makedirs(OUT, exist_ok=True)
    for page in ("welcome", "manage", "installing", "finish"):
        draw_bg_page(page)
    primary_button("btn_install", "立即安装")
    primary_button("btn_reinstall", "重新安装")
    primary_button("btn_uninstall", "卸载 DigWriter")
    primary_button("btn_finish", "完成")
    ghost_button("btn_cancel", "取消")
    chrome_button("btn_close", "close")
    chrome_button("btn_min", "min")
    checkbox("chk_desktop", "创建桌面快捷方式")
    checkbox("chk_run", "立即运行 DigWriter")
    option("opt_reinstall", "重新安装 / 更新", "覆盖程序文件，保留文档与设置")
    option("opt_uninstall", "卸载 DigWriter", "文档与设置默认保留，可随时重装")
    for weight in (128, 64, 32, 16, 8, 4, 2, 1):
        led_sprite(weight, True)
        led_sprite(weight, False)
    print("Inno art written to", OUT)


if __name__ == "__main__":
    main()
