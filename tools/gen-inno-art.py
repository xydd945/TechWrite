# -*- coding: utf-8 -*-
"""生成 DigWriter Inno Setup 安装器（Botva2 皮肤）所需图片资源 —— 扁平风格。

设计坐标逻辑尺寸 600x400；主图输出 1200x800（2x），运行时由 Inno 按 DPI 缩放。
按钮素材为 4 态纵向切片（常态 / 悬停 / 按下 / 禁用），
复选与单选卡片为 8 态纵向切片（未选 4 态 + 已选 4 态）。
扁平化约束：纯色块、1px 细边框、无渐变、无投影、无高光、无发光。
"""
import math
import os
import sys
from PIL import Image, ImageDraw, ImageFont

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

# 扁平调色板：纯色，无渐变
NAVY = (14, 42, 84)
NAVY_LINE = (26, 61, 110)
NAVY_WAVE = (44, 92, 168)
NAVY_NODE = (79, 143, 232)
NAVY_CHIP = (30, 66, 120)
TEXT = (20, 36, 63)
MUTED = (100, 116, 139)
MUTED_LIGHT = (148, 163, 184)
ACCENT = (37, 99, 235)
ACCENT_HOVER = (59, 130, 246)
ACCENT_DOWN = (29, 78, 216)
ACCENT_SOFT = (238, 244, 255)
GREEN = (15, 157, 105)
BG = (244, 246, 250)
WHITE = (255, 255, 255)
BORDER = (217, 226, 239)
BORDER_STRONG = (203, 213, 225)
FIELD = (241, 245, 251)
DISABLED_BG = (226, 232, 240)
DISABLED_TEXT = (148, 163, 184)


def F(name, size):
    return ImageFont.truetype(FONT_DIR + name, max(1, int(round(size))))


def downsample(img, factor):
    w, h = img.size
    return img.resize((max(1, round(w / factor)), max(1, round(h / factor))), Image.LANCZOS)


# ---------------------------------------------------------------------------
# 背景主图（纯色块 + 细线，无渐变 / 无投影）
# ---------------------------------------------------------------------------

def draw_hero(d, width, height):
    """顶部深蓝 Hero：纯色底 + 细网格 + 扁平方波。"""
    W, H = width * SS, height * SS
    d.rectangle([0, 0, W, H], fill=NAVY + (255,))
    # 细网格（只在 Hero 区域内）
    step = 24 * SS
    for x in range(0, W + 1, step):
        d.line([(x, 0), (x, H)], fill=NAVY_LINE + (255,), width=SS)
    for y in range(0, H + 1, step):
        d.line([(0, y), (W, y)], fill=NAVY_LINE + (255,), width=SS)
    # 数字方波
    pts = []
    x, y_hi, y_lo, seg = 330, 118, 140, 11
    level = y_lo
    while x < 640:
        pts.append((x, level))
        x += seg
        pts.append((x, level))
        level = y_hi if level == y_lo else y_lo
    d.line([(px * SS, py * SS) for px, py in pts], fill=NAVY_WAVE + (255,), width=int(1.6 * SS), joint="curve")
    for px, py in pts[1:-1:2]:
        r = 2.0 * SS
        d.ellipse([px * SS - r, py * SS - r, px * SS + r, py * SS + r], fill=NAVY_NODE + (255,))


def draw_brand(d):
    """品牌区：应用图标 + 字标 + 标语 + 版本徽标（全部纯色）。"""
    icon_sz = 60
    icon = Image.open(ICON).convert("RGBA").resize((icon_sz * SS, icon_sz * SS), Image.LANCZOS)
    # 图标自带透明圆角，直接贴在纯色 Hero 上
    tmp = Image.new("RGBA", (icon_sz * SS, icon_sz * SS), (0, 0, 0, 0))
    tmp.alpha_composite(icon)

    f_mark = F("seguisb.ttf", 35 * SS)
    d.text((SS * 120, SS * 37), "DigWriter", font=f_mark, fill=WHITE + (255,), anchor="la")
    f_tag = F("msyh.ttc", 13.5 * SS)
    d.text((SS * 122, SS * 86), "FPGA 文档工作台", font=f_tag, fill=(185, 203, 230, 255), anchor="la")

    # 版本徽标：纯色圆角块，无描边无透明叠加
    f_ver = F("seguisb.ttf", 10.5 * SS)
    vtxt = "v" + VERSION
    bbox = d.textbbox((0, 0), vtxt, font=f_ver)
    tw = bbox[2] - bbox[0]
    vx, vy, vh = 122, 108, 22
    vw = (tw / SS) + 22
    d.rounded_rectangle([SS * vx, SS * vy, SS * (vx + vw), SS * (vy + vh)], radius=SS * 6,
                        fill=NAVY_CHIP + (255,))
    d.text((SS * (vx + vw / 2), SS * (vy + vh / 2) - SS * 0.5), vtxt, font=f_ver,
           fill=(220, 232, 250, 255), anchor="mm")
    return tmp, (SS * 40, SS * 44)


def draw_bg_page(page):
    cv = Image.new("RGBA", (LOGICAL_W * SS, LOGICAL_H * SS), BG + (255,))
    d = ImageDraw.Draw(cv)
    draw_hero(d, LOGICAL_W, 216)

    # 白色内容卡片：纯色填充 + 1px 边框，无投影、无顶部高光
    d.rounded_rectangle([SS * 28, SS * 188, SS * 572, SS * 342], radius=SS * 14,
                        fill=WHITE + (255,), outline=BORDER + (255,), width=int(round(1.2 * SS)))

    icon_tmp, icon_pos = draw_brand(d)
    cv.alpha_composite(icon_tmp, icon_pos)

    f_eyebrow = F("msyhbd.ttc", 10.5 * SS)
    f_title = F("msyhbd.ttc", 23.5 * SS)
    f_desc = F("msyh.ttc", 12 * SS)
    f_small = F("msyh.ttc", 10.5 * SS)
    f_strip = F("msyh.ttc", 10 * SS)

    def text(x, y, s, font, fill, anchor="la"):
        d.text((SS * x, SS * y), s, font=font, fill=fill, anchor=anchor)

    def strip():
        d.rounded_rectangle([SS * 44, SS * 282, SS * 556, SS * 326], radius=SS * 8,
                            fill=FIELD + (255,), outline=BORDER + (255,), width=SS)
        text(56, 288, "安装位置", f_strip, MUTED_LIGHT + (255,))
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
        # 进度区为 32 颗无数字平面 LED 二进制计数器：灯体由 Code.iss 动态点亮
        # 贴图逻辑 14x26，灯体 10x20；摆放 x = 60 + i*15、y = 290。
        f_cap = F("msyh.ttc", 9.8 * SS)
        text(52, 323, "PROGRESS REGISTER  ·  32 位二进制 LED 计数，完成后自动进入下一步", f_cap,
             MUTED_LIGHT + (255,))
    elif page == "finish":
        text(52, 203, "ALL SET  ·  安装完成", f_eyebrow, GREEN + (255,))
        text(52, 217, "一切就绪，开始创作", f_title, TEXT + (255,))
        text(52, 258, "DigWriter " + VERSION + " 已安装到你的电脑。文档与设置只保存在本机。", f_desc, MUTED + (255,))
        strip()
    else:
        raise SystemExit("unknown page " + page)

    out = downsample(cv, SS // BG_SCALE)
    out.save(os.path.join(OUT, "bg_" + page + ".png"))
    return out


# ---------------------------------------------------------------------------
# 按钮 / 复选 / 进度条切片（扁平：纯色 + 细边，无渐变无阴影无高光）
# ---------------------------------------------------------------------------

def make_sprite(name, w, h, draw_state, states=4):
    sheet = Image.new("RGBA", (w * 2, h * 2 * states), (0, 0, 0, 0))
    for i in range(states):
        st = draw_state(i)
        sheet.paste(st, (0, i * h * 2))
    sheet.save(os.path.join(OUT, name + ".png"))
    return sheet


def draw_primary_state(w, h, text, state):
    """逻辑 w x h（1x），超采样 SS。state: 0 常态 / 1 悬停 / 2 按下 / 3 禁用。"""
    W, H = w * SS, h * SS
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, "RGBA")
    if state == 0:
        fill, col = ACCENT, WHITE
    elif state == 1:
        fill, col = ACCENT_HOVER, WHITE
    elif state == 2:
        fill, col = ACCENT_DOWN, WHITE
    else:
        fill, col = DISABLED_BG, DISABLED_TEXT
    d.rounded_rectangle([0, 0, W - 1, H - 1], radius=SS * 8, fill=fill + (255,))
    f = F("msyhbd.ttc", 14.5 * SS)
    d.text((W / 2, H / 2 - SS * 0.4), text, font=f, fill=col + (255,), anchor="mm")
    return downsample(img, SS // 2)


def primary_button(name, text):
    w, h = 172, 40
    make_sprite(name, w, h, lambda st: draw_primary_state(w, h, text, st))


def draw_ghost_state(w, h, text, state):
    W, H = w * SS, h * SS
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, "RGBA")
    if state == 0:
        fill, outline, txt = WHITE, BORDER_STRONG, (71, 85, 105)
    elif state == 1:
        fill, outline, txt = FIELD, MUTED_LIGHT, (30, 41, 59)
    elif state == 2:
        fill, outline, txt = DISABLED_BG, MUTED_LIGHT, (30, 41, 59)
    else:
        fill, outline, txt = (248, 250, 252), DISABLED_BG, DISABLED_TEXT
    d.rounded_rectangle([SS, SS, W - SS, H - SS], radius=SS * 8,
                        fill=fill + (255,), outline=outline + (255,), width=int(round(1.2 * SS)))
    f = F("msyhbd.ttc", 13 * SS)
    d.text((W / 2, H / 2 - SS * 0.4), text, font=f, fill=txt + (255,), anchor="mm")
    return downsample(img, SS // 2)


def ghost_button(name, text):
    w, h = 84, 40
    make_sprite(name, w, h, lambda st: draw_ghost_state(w, h, text, st))


def draw_chrome_state(w, h, kind, state):
    W, H = w * SS, h * SS
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, "RGBA")
    if state == 1:
        bg = (239, 68, 68) if kind == "close" else NAVY_CHIP
        d.rounded_rectangle([0, 0, W - 1, H - 1], radius=SS * 6, fill=bg + (255,))
    elif state == 2:
        bg = (185, 28, 28) if kind == "close" else (22, 50, 92)
        d.rounded_rectangle([0, 0, W - 1, H - 1], radius=SS * 6, fill=bg + (255,))
    icon = (220, 230, 245) if state == 0 else WHITE
    if state == 3:
        icon = (220, 230, 245, 90)
    cx, cy = W / 2, H / 2
    arm = SS * 4.6
    lw = int(round(1.8 * SS))
    if kind == "close":
        d.line([(cx - arm, cy - arm), (cx + arm, cy + arm)], fill=icon + ((255,) if len(icon) == 3 else ()), width=lw)
        d.line([(cx + arm, cy - arm), (cx - arm, cy + arm)], fill=icon + ((255,) if len(icon) == 3 else ()), width=lw)
    else:
        d.line([(cx - SS * 5.2, cy), (cx + SS * 5.2, cy)], fill=icon + ((255,) if len(icon) == 3 else ()), width=lw)
    return downsample(img, SS // 2)


def chrome_button(name, kind):
    w, h = 26, 26
    make_sprite(name, w, h, lambda st: draw_chrome_state(w, h, kind, st))


def draw_checkbox_state(w, h, text, state):
    W, H = w * SS, h * SS
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, "RGBA")
    checked = state >= 4
    sub = state % 4
    box = SS * 16
    by = (H - box) / 2
    bx = SS * 0.8
    if not checked:
        fills = [WHITE, (247, 250, 255), (219, 234, 254), (241, 245, 249)]
        lines = [MUTED_LIGHT, ACCENT, ACCENT, BORDER_STRONG]
    else:
        fills = [ACCENT, ACCENT_HOVER, ACCENT_DOWN, BORDER_STRONG]
        lines = fills
    d.rounded_rectangle([bx, by, bx + box, by + box], radius=SS * 3.5,
                        fill=fills[sub] + (255,), outline=lines[sub] + (255,), width=int(round(1.5 * SS)))
    if checked:
        pts = [(bx + SS * 3.6, by + SS * 8.2), (bx + SS * 6.8, by + SS * 11.2), (bx + SS * 12.4, by + SS * 5.2)]
        d.line(pts, fill=(255, 255, 255, 255) if sub != 3 else (241, 245, 249, 255),
               width=int(round(2.0 * SS)), joint="curve")
    f = F("msyh.ttc", 12 * SS)
    col = (51, 65, 85) if sub != 3 else DISABLED_TEXT
    d.text((SS * 24, H / 2 - SS * 0.3), text, font=f, fill=col + (255,), anchor="lm")
    return downsample(img, SS // 2)


def checkbox(name, text):
    tmp = ImageDraw.Draw(Image.new("RGBA", (10, 10)))
    fnt = F("msyh.ttc", 12 * SS)
    bbox = tmp.textbbox((0, 0), text, font=fnt)
    w = 24 + int((bbox[2] - bbox[0]) / SS) + 4
    h = 22
    make_sprite(name, w, h, lambda st: draw_checkbox_state(w, h, text, st), states=8)


def draw_option_state(w, h, title, sub, state):
    W, H = w * SS, h * SS
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, "RGBA")
    checked = state >= 4
    sub_st = state % 4
    if not checked:
        bgs = [WHITE, (247, 250, 255), (239, 245, 255), (248, 250, 252)]
        borders = [BORDER, (157, 183, 232), ACCENT, DISABLED_BG]
    else:
        bgs = [ACCENT_SOFT, (228, 238, 255), (217, 232, 255), (241, 245, 249)]
        borders = [ACCENT, ACCENT, ACCENT_DOWN, BORDER_STRONG]
    d.rounded_rectangle([SS, SS, W - SS, H - SS], radius=SS * 8, fill=bgs[sub_st] + (255,),
                        outline=borders[sub_st] + (255,),
                        width=int(round((2.0 if checked else 1.2) * SS)))
    # 单选圆点（平面圆环 + 实心圆点）
    ccx, ccy, r = 21, 19, 7.6
    disabled = sub_st == 3
    if not checked:
        ring = BORDER_STRONG if disabled else MUTED_LIGHT
        d.ellipse([SS * (ccx - r), SS * (ccy - r), SS * (ccx + r), SS * (ccy + r)],
                  fill=WHITE + (255,), outline=ring + (255,), width=int(round(1.5 * SS)))
    else:
        ring = BORDER_STRONG if disabled else ACCENT
        d.ellipse([SS * (ccx - r), SS * (ccy - r), SS * (ccx + r), SS * (ccy + r)],
                  fill=WHITE + (255,), outline=ring + (255,), width=int(round(1.8 * SS)))
        d.ellipse([SS * (ccx - 3.6), SS * (ccy - 3.6), SS * (ccx + 3.6), SS * (ccy + 3.6)],
                  fill=ring + (255,))
    tcol = (20, 36, 63) if not disabled else DISABLED_TEXT
    scol = (100, 116, 139) if not disabled else (168, 180, 196)
    d.text((SS * 36, SS * 7.5), title, font=F("msyhbd.ttc", 12.5 * SS), fill=tcol + (255,), anchor="la")
    d.text((SS * 36, SS * 23.5), sub, font=F("msyh.ttc", 9.8 * SS), fill=scol + (255,), anchor="la")
    return downsample(img, SS // 2)


def option(name, title, sub):
    w, h = 250, 38
    make_sprite(name, w, h, lambda st: draw_option_state(w, h, title, sub, st), states=8)


def led_sprite(idx, on):
    """32 位二进制进度寄存器中的一颗平面 LED（无数字；逻辑 14x26，灯体 10x20）。"""
    w, h = 14, 26
    W, H = w * SS, h * SS
    bx0, by0, bx1, by1 = SS * 2, SS * 3, SS * 12, SS * 23
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, "RGBA")
    if on:
        fill, edge = ACCENT, ACCENT
    else:
        fill, edge = (237, 241, 247), (214, 223, 236)
    d.rounded_rectangle([bx0, by0, bx1, by1], radius=SS * 3, fill=fill + (255,))
    if not on:
        d.rounded_rectangle([bx0, by0, bx1, by1], radius=SS * 3, outline=edge + (255,), width=SS)
    img = downsample(img, SS // 2)
    img.save(os.path.join(OUT, "led_%d_%s.png" % (idx, "on" if on else "off")))


def main():
    os.makedirs(OUT, exist_ok=True)
    for f in os.listdir(OUT):
        if f.startswith("led_") and f.endswith(".png"):
            os.remove(os.path.join(OUT, f))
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
    for idx in range(32):
        led_sprite(idx, True)
        led_sprite(idx, False)
    print("Inno art written to", OUT)


if __name__ == "__main__":
    main()
