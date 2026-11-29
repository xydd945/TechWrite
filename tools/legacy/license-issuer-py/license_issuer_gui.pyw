"""TechWriter 授权发证台（Python / Tkinter 原生界面）。

不依赖 WebView2、Tauri 或第三方 Python 包；签名核心在 license_core.py。
"""

from __future__ import annotations

import os
import sys
import time
import tkinter as tk
from pathlib import Path
from tkinter import filedialog, messagebox, ttk

import license_core as core

APP_TITLE = "TechWriter 授权发证台"
APP_VERSION = "1.0.0"
FONT = "Microsoft YaHei UI"
BG = "#f4f0e8"
CARD = "#fffdf8"
INK = "#2b2620"
MUTED = "#7a7065"
LINE = "#ddd5c7"
ACCENT = "#7c2333"
ACCENT_DARK = "#5f1a27"
GREEN = "#2f6f4e"
RED = "#a33333"
AMBER = "#8a5a12"
TEXT_SOFT = "#554b40"

TIER_LABELS = {"个人版": "personal", "团队版": "team", "企业版": "enterprise"}
TIER_NAMES = {value: key for key, value in TIER_LABELS.items()}
DURATION_LABELS = ["30 天", "90 天", "180 天", "365 天", "永久", "自定义"]
DURATION_VALUES = {"30 天": 30, "90 天": 90, "180 天": 180, "365 天": 365, "永久": 0}


def short_hex(value: str | None, head: int = 18, tail: int = 10) -> str:
    if not value:
        return "—"
    if len(value) <= head + tail + 1:
        return value
    return f"{value[:head]}…{value[-tail:]}"


def _resource_path(relative: str) -> Path:
    base = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))
    return base / relative


def _text(parent: tk.Misc, text: str, *, size: int = 10, color: str = INK, bg: str = CARD,
          bold: bool = False, wrap: int = 0, justify: str = "left") -> tk.Label:
    return tk.Label(
        parent,
        text=text,
        font=(FONT, size, "bold" if bold else "normal"),
        fg=color,
        bg=bg,
        anchor="w",
        justify=justify,
        wraplength=wrap,
    )


class LicenseIssuerApp:
    def __init__(self, root: tk.Tk) -> None:
        self.root = root
        self.key: dict | None = None
        self.app_source = core.find_app_source()
        self.app_pub_hex = core.app_public_key(self.app_source)
        self.last_license_text = ""
        self.last_license_path: Path | None = None

        self.machine_var = tk.StringVar()
        self.holder_var = tk.StringVar()
        self.id_var = tk.StringVar()
        self.tier_var = tk.StringVar(value="团队版")
        self.duration_var = tk.StringVar(value="365 天")
        self.custom_days_var = tk.StringVar(value="365")
        self.features_var = tk.StringVar(value="export, batch")
        self.note_var = tk.StringVar()
        self.output_var = tk.StringVar(value=str(core.default_output_dir()))
        self.write_log_var = tk.BooleanVar(value=False)
        self.key_path_var = tk.StringVar(value="未加载私钥")
        self.key_pub_var = tk.StringVar(value="—")
        self.app_pub_var = tk.StringVar(value=short_hex(self.app_pub_hex))
        self.key_match_var = tk.StringVar(value="")
        self.issue_status_var = tk.StringVar(value="填写用户机器码后签发")
        self.result_status_var = tk.StringVar(value="等待签发")
        self.result_path_var = tk.StringVar(value="签发后在这里显示文件位置")
        self.result_meta_var = tk.StringVar(value="")
        self.verify_status_var = tk.StringVar(value="粘贴许可证 JSON 或选择文件")
        self.verify_meta_var = tk.StringVar(value="")

        self._configure_style()
        self._build_ui()
        self._bind_events()
        self._load_initial_key()
        self.root.after(120, self._focus_machine)

    # ---------- 外观 ----------

    def _configure_style(self) -> None:
        style = ttk.Style(self.root)
        style.theme_use("clam")
        style.configure("TEntry", fieldbackground="#fffefb", foreground=INK,
                        bordercolor=LINE, lightcolor=LINE, darkcolor=LINE, padding=6)
        style.configure("TCombobox", fieldbackground="#fffefb", foreground=INK, padding=5)
        style.map("TCombobox", fieldbackground=[("readonly", "#fffefb")])
        style.configure("TCheckbutton", background=CARD, foreground=TEXT_SOFT,
                        font=(FONT, 9), focuscolor=CARD)
        style.map("TCheckbutton", background=[("active", CARD)])
        style.configure("Accent.TButton", font=(FONT, 10, "bold"), padding=(16, 9),
                        background=ACCENT, foreground="#ffffff", borderwidth=0,
                        focusthickness=0)
        style.map("Accent.TButton",
                  background=[("disabled", "#c7b8ae"), ("active", ACCENT_DARK), ("pressed", ACCENT_DARK)],
                  foreground=[("disabled", "#ffffff")])
        style.configure("Soft.TButton", font=(FONT, 9), padding=(10, 6),
                        background="#f0ebe1", foreground=TEXT_SOFT, borderwidth=0)
        style.map("Soft.TButton", background=[("active", "#e4dbce"), ("pressed", "#e4dbce")])
        style.configure("Card.TFrame", background=CARD)
        style.configure("TScrollbar", background="#d8cfc1", troughcolor=CARD)

    def _card(self, parent: tk.Misc, *, padx: int = 22, pady: int = 18) -> tk.Frame:
        frame = tk.Frame(parent, bg=CARD, highlightbackground=LINE,
                         highlightcolor=LINE, highlightthickness=1)
        inner = tk.Frame(frame, bg=CARD)
        inner.pack(fill="both", expand=True, padx=padx, pady=pady)
        frame.inner = inner  # type: ignore[attr-defined]
        return frame

    def _section_title(self, parent: tk.Misc, kicker: str, title: str, hint: str = "") -> None:
        _text(parent, kicker, size=8, color=MUTED, bold=True)
        _text(parent, title, size=19, bold=True).pack(anchor="w", pady=(2, 2))
        if hint:
            _text(parent, hint, size=9, color=MUTED).pack(anchor="w", pady=(0, 10))

    # ---------- 布局 ----------

    def _build_ui(self) -> None:
        self.root.title(f"{APP_TITLE} · {APP_VERSION}")
        icon = _resource_path("assets/techwriter.ico")
        if icon.is_file():
            try:
                self.root.iconbitmap(default=str(icon))
            except tk.TclError:
                pass
        self.root.configure(bg=BG)
        self.root.geometry("1180x860")
        self.root.minsize(1040, 720)
        self.root.option_add("*Font", (FONT, 10))

        outer = tk.Frame(self.root, bg=BG)
        outer.pack(fill="both", expand=True, padx=16, pady=14)
        outer.columnconfigure(0, weight=3, minsize=640)
        outer.columnconfigure(1, weight=2, minsize=390)
        outer.rowconfigure(0, weight=1)

        left = self._card(outer)
        left.grid(row=0, column=0, sticky="nsew", padx=(0, 12))
        right = tk.Frame(outer, bg=BG)
        right.grid(row=0, column=1, sticky="nsew")
        right.columnconfigure(0, weight=1)

        self._build_form(left.inner)
        self._build_key_card(right).grid(row=0, column=0, sticky="ew", pady=(0, 10))
        self._build_result_card(right).grid(row=1, column=0, sticky="ew", pady=(0, 10))
        self._build_verify_card(right).grid(row=2, column=0, sticky="nsew")
        right.rowconfigure(2, weight=1)

    def _build_form(self, parent: tk.Frame) -> None:
        self._section_title(parent, "01 · ISSUE", "签发许可证",
                            "输入用户机器码，选择授权等级与时长；许可证导入 TechWriter 后生效。")

        _text(parent, "机器码", size=9, color=TEXT_SOFT, bold=True).pack(anchor="w", pady=(4, 3))
        machine_row = tk.Frame(parent, bg=CARD)
        machine_row.pack(fill="x")
        self.machine_entry = ttk.Entry(
            machine_row, textvariable=self.machine_var, font=(FONT, 11)
        )
        self.machine_entry.pack(side="left", fill="x", expand=True, ipady=3)
        ttk.Button(
            machine_row, text="填入本机", style="Soft.TButton",
            command=self._fill_local_machine,
        ).pack(side="left", padx=(8, 0), ipady=2)
        _text(parent, "32 位十六进制；可粘贴用户提供的机器码，或点「填入本机」使用当前电脑。",
              size=8, color=MUTED).pack(anchor="w", pady=(3, 10))

        two = tk.Frame(parent, bg=CARD)
        two.pack(fill="x", pady=(0, 10))
        two.columnconfigure(0, weight=1, uniform="form")
        two.columnconfigure(1, weight=1, uniform="form")
        holder_box = tk.Frame(two, bg=CARD)
        holder_box.grid(row=0, column=0, sticky="ew", padx=(0, 8))
        _text(holder_box, "授权对象", size=9, color=TEXT_SOFT, bold=True).pack(anchor="w", pady=(0, 3))
        ttk.Entry(holder_box, textvariable=self.holder_var).pack(fill="x")
        id_box = tk.Frame(two, bg=CARD)
        id_box.grid(row=0, column=1, sticky="ew", padx=(8, 0))
        _text(id_box, "许可证编号", size=9, color=TEXT_SOFT, bold=True).pack(anchor="w", pady=(0, 3))
        ttk.Entry(id_box, textvariable=self.id_var).pack(fill="x")
        _text(parent, "编号可留空，自动生成 LIC-日期-机器码前 6 位。", size=8,
              color=MUTED).pack(anchor="w", pady=(2, 10))

        tier_row = tk.Frame(parent, bg=CARD)
        tier_row.pack(fill="x", pady=(0, 10))
        tier_row.columnconfigure(0, weight=1)
        tier_row.columnconfigure(1, weight=1)
        left_tier = tk.Frame(tier_row, bg=CARD)
        left_tier.grid(row=0, column=0, sticky="ew", padx=(0, 8))
        _text(left_tier, "授权等级", size=9, color=TEXT_SOFT, bold=True).pack(anchor="w", pady=(0, 3))
        self.tier_combo = ttk.Combobox(left_tier, textvariable=self.tier_var,
                                       values=list(TIER_LABELS), state="readonly")
        self.tier_combo.pack(fill="x")
        right_days = tk.Frame(tier_row, bg=CARD)
        right_days.grid(row=0, column=1, sticky="ew", padx=(8, 0))
        _text(right_days, "授权时长", size=9, color=TEXT_SOFT, bold=True).pack(anchor="w", pady=(0, 3))
        days_line = tk.Frame(right_days, bg=CARD)
        days_line.pack(fill="x")
        self.duration_combo = ttk.Combobox(days_line, textvariable=self.duration_var,
                                           values=DURATION_LABELS, state="readonly", width=13)
        self.duration_combo.pack(side="left", fill="x", expand=True)
        self.custom_days_entry = ttk.Entry(days_line, textvariable=self.custom_days_var, width=7)
        self.custom_days_entry.pack(side="left", padx=(6, 0))
        self.custom_days_entry.configure(state="disabled")

        _text(parent, "功能位（逗号分隔）", size=9, color=TEXT_SOFT, bold=True).pack(anchor="w", pady=(0, 3))
        ttk.Entry(parent, textvariable=self.features_var).pack(fill="x")
        _text(parent, "个人版默认 export；团队版 export,batch；企业版 export,batch,api。", size=8,
              color=MUTED).pack(anchor="w", pady=(3, 10))

        _text(parent, "发证备注", size=9, color=TEXT_SOFT, bold=True).pack(anchor="w", pady=(0, 3))
        ttk.Entry(parent, textvariable=self.note_var).pack(fill="x", pady=(0, 10))

        out_title = tk.Frame(parent, bg=CARD)
        out_title.pack(fill="x")
        _text(out_title, "输出目录", size=9, color=TEXT_SOFT, bold=True).pack(side="left", anchor="w", pady=(0, 3))
        ttk.Checkbutton(out_title, text="写入发证记录", variable=self.write_log_var).pack(side="right")
        out_line = tk.Frame(parent, bg=CARD)
        out_line.pack(fill="x")
        ttk.Entry(out_line, textvariable=self.output_var).pack(side="left", fill="x", expand=True)
        ttk.Button(out_line, text="浏览…", style="Soft.TButton",
                   command=self._choose_output_dir).pack(side="left", padx=(6, 0))

        actions = tk.Frame(parent, bg=CARD)
        actions.pack(fill="x", pady=(18, 0))
        self.issue_button = ttk.Button(actions, text="签发许可证", style="Accent.TButton",
                                       command=self._issue)
        self.issue_button.pack(side="left")
        _text(actions, "私钥只在本机使用，不会写入许可证。", size=8, color=MUTED).pack(
            side="left", padx=(12, 0), pady=(4, 0))
        self.issue_status = _text(parent, "", size=9, color=MUTED, wrap=560)
        self.issue_status.pack(anchor="w", pady=(8, 0))
        self._set_issue_status(self.issue_status_var.get())

    def _build_key_card(self, parent: tk.Frame) -> tk.Frame:
        card = self._card(parent, padx=16, pady=14)
        box = card.inner
        head = tk.Frame(box, bg=CARD)
        head.pack(fill="x")
        _text(head, "SIGNING KEY", size=8, color=MUTED, bold=True).pack(side="left")
        ttk.Button(head, text="选择…", style="Soft.TButton", command=self._choose_key).pack(side="right")
        ttk.Button(head, text="新建…", style="Soft.TButton", command=self._create_key).pack(side="right", padx=(0, 6))
        _text(box, "发证私钥", size=16, bold=True).pack(anchor="w", pady=(2, 8))
        self.key_path_label = _text(box, "", size=8, color=MUTED, wrap=360)
        self.key_path_label.pack(anchor="w")
        grid = tk.Frame(box, bg=CARD)
        grid.pack(fill="x", pady=(8, 0))
        grid.columnconfigure(1, weight=1)
        _text(grid, "公钥", size=8, color=MUTED).grid(row=0, column=0, sticky="w", pady=2)
        self.key_pub_label = _text(grid, "", size=8, color=TEXT_SOFT)
        self.key_pub_label.grid(row=0, column=1, sticky="w", padx=(8, 0))
        _text(grid, "App 公钥", size=8, color=MUTED).grid(row=1, column=0, sticky="w", pady=2)
        self.app_pub_label = _text(grid, "", size=8, color=TEXT_SOFT)
        self.app_pub_label.grid(row=1, column=1, sticky="w", padx=(8, 0))
        self.match_label = _text(box, "", size=9, bold=True, wrap=360)
        self.match_label.pack(anchor="w", pady=(8, 0))
        self.key_status_label = _text(box, "", size=8, color=MUTED, wrap=360)
        self.key_status_label.pack(anchor="w", pady=(2, 0))
        return card

    def _build_result_card(self, parent: tk.Frame) -> tk.Frame:
        card = self._card(parent, padx=16, pady=14)
        box = card.inner
        head = tk.Frame(box, bg=CARD)
        head.pack(fill="x")
        _text(head, "02 · RESULT", size=8, color=MUTED, bold=True).pack(side="left")
        self.result_badge = tk.Label(head, text="等待签发", font=(FONT, 8), fg=MUTED, bg="#f0ebe1",
                                     padx=8, pady=3)
        self.result_badge.pack(side="right")
        _text(box, "签发结果", size=16, bold=True).pack(anchor="w", pady=(2, 10))
        self.result_path_label = _text(
            box, "签发后在这里显示许可证编号、有效期与文件位置。", size=8, color=MUTED, wrap=360)
        self.result_path_label.pack(anchor="w")
        self.result_meta_label = _text(box, "", size=9, color=TEXT_SOFT, wrap=360)
        self.result_meta_label.pack(anchor="w", pady=(6, 0))
        buttons = tk.Frame(box, bg=CARD)
        buttons.pack(fill="x", pady=(10, 0))
        self.copy_button = ttk.Button(buttons, text="复制 JSON", style="Soft.TButton",
                                      command=self._copy_license)
        self.copy_button.pack(side="left")
        self.open_button = ttk.Button(buttons, text="打开目录", style="Soft.TButton",
                                      command=self._open_output)
        self.open_button.pack(side="left", padx=(6, 0))
        return card

    def _build_verify_card(self, parent: tk.Frame) -> tk.Frame:
        card = self._card(parent, padx=16, pady=14)
        box = card.inner
        head = tk.Frame(box, bg=CARD)
        head.pack(fill="x")
        _text(head, "03 · VERIFY", size=8, color=MUTED, bold=True).pack(side="left")
        ttk.Button(head, text="选择文件…", style="Soft.TButton",
                   command=self._load_license_file).pack(side="right")
        _text(box, "校验许可证", size=16, bold=True).pack(anchor="w", pady=(2, 8))
        self.verify_text = tk.Text(box, height=4, wrap="word", font=("Consolas", 9),
                                   bg="#fffefb", fg=INK, relief="solid", bd=1,
                                   highlightthickness=0, padx=8, pady=6)
        self.verify_text.pack(fill="both", expand=True)
        self.verify_status_label = _text(box, "", size=9, color=MUTED, wrap=360)
        self.verify_status_label.pack(anchor="w", pady=(7, 0))
        self.verify_meta_label = _text(box, "", size=8, color=TEXT_SOFT, wrap=360)
        self.verify_meta_label.pack(anchor="w", pady=(2, 0))
        ttk.Button(box, text="校验签名与有效期", style="Accent.TButton",
                   command=self._verify_text).pack(anchor="w", pady=(9, 0))
        return card

    # ---------- 事件 ----------

    def _bind_events(self) -> None:
        self.tier_combo.bind("<<ComboboxSelected>>", lambda _event: self._on_tier_change())
        self.duration_combo.bind("<<ComboboxSelected>>", lambda _event: self._on_duration_change())
        self.root.bind("<Control-Return>", lambda _event: self._issue())

    def _focus_machine(self) -> None:
        try:
            self.root.focus_force()
        except tk.TclError:
            pass

    def _fill_local_machine(self) -> None:
        try:
            code = core.machine_fingerprint()
        except Exception as exc:  # 注册表异常不应让界面卡死
            messagebox.showerror("无法读取本机机器码", str(exc), parent=self.root)
            return
        self.machine_var.set(code)
        self._set_issue_status("已填入本机机器码，可直接签发", GREEN)

    def _set_issue_enabled(self, enabled: bool) -> None:
        try:
            self.issue_button.configure(state="normal" if enabled else "disabled")
        except tk.TclError:
            pass

    def _set_issue_status(self, text: str, color: str = MUTED) -> None:
        self.issue_status.configure(text=text, fg=color)

    def _set_verify_status(self, text: str, color: str = MUTED) -> None:
        self.verify_status_label.configure(text=text, fg=color)

    def _on_tier_change(self) -> None:
        tier = TIER_LABELS.get(self.tier_var.get(), "team")
        preset = core.TIERS[tier]
        days = preset["days"]
        self.duration_var.set("永久" if days == 0 else f"{days} 天")
        self.custom_days_var.set("0" if days == 0 else str(days))
        self.features_var.set(", ".join(preset["features"]))
        self._on_duration_change()

    def _on_duration_change(self) -> None:
        if self.duration_var.get() == "自定义":
            self.custom_days_entry.configure(state="normal")
        else:
            self.custom_days_entry.configure(state="disabled")

    def _choose_output_dir(self) -> None:
        initial = self.output_var.get().strip() or str(core.default_output_dir())
        chosen = filedialog.askdirectory(title="选择输出目录", initialdir=initial)
        if chosen:
            self.output_var.set(chosen)

    # ---------- 密钥 ----------

    def _load_initial_key(self) -> None:
        path = core.find_key_path()
        if path:
            self._load_key(path)
        else:
            self._set_key_empty("未找到私钥，请点击“选择…”加载。")

    def _set_key_empty(self, message: str) -> None:
        self.key = None
        self.key_path_var.set("未加载私钥")
        self.key_pub_var.set("—")
        self.key_path_label.configure(text="未加载私钥")
        self.key_pub_label.configure(text="—")
        self.app_pub_label.configure(text=short_hex(self.app_pub_hex))
        self.key_match_var.set("")
        self.match_label.configure(text=message, fg=AMBER)
        self.key_status_label.configure(
            text=f"源码：{self._shorten_path(self.app_source)}" if self.app_source
            else "未找到 App 源码，校验时可改用当前私钥公钥。")
        self._set_issue_enabled(False)

    def _load_key(self, path: str | Path) -> bool:
        try:
            key = core.load_key(path)
        except Exception as exc:
            messagebox.showerror("无法加载私钥", str(exc), parent=self.root)
            self._set_issue_status(f"私钥加载失败：{exc}", RED)
            return False
        self.key = key
        self.key_path_var.set(key["path"])
        self.key_pub_var.set(key["public_hex"])
        self.key_path_label.configure(text=self._shorten_path(key["path"]))
        self.key_pub_label.configure(text=short_hex(key["public_hex"]))
        self.app_pub_label.configure(text=short_hex(self.app_pub_hex))
        if self.app_pub_hex:
            match = key["public_hex"].lower() == self.app_pub_hex.lower()
            if match:
                self.key_match_var.set("公钥已匹配")
                self.match_label.configure(text="● 私钥与 App 内置公钥匹配", fg=GREEN)
                self.key_status_label.configure(text=f"源码：{self._shorten_path(self.app_source)}")
            else:
                self.key_match_var.set("公钥不匹配")
                self.match_label.configure(text="● 私钥与 App 内置公钥不匹配", fg=RED)
                self.key_status_label.configure(text="签发的许可证可能无法通过 App 验签；请核对 App 源码或改用正确私钥。")
        else:
            self.key_match_var.set("无法核对")
            self.match_label.configure(text="● 未找到 App 内置公钥", fg=AMBER)
            self.key_status_label.configure(text="将使用当前私钥公钥进行校验；建议确认 App 源码位置。")
        self._set_issue_enabled(True)
        self._set_issue_status("私钥已加载，可以签发。", GREEN)
        return True

    @staticmethod
    def _shorten_path(path: str | Path, limit: int = 58) -> str:
        text = str(path)
        if len(text) <= limit:
            return text
        return text[:18] + "…" + text[-36:]

    def _choose_key(self) -> None:
        initial = str(Path(self.key["path"]).parent) if self.key else str(core.home_dir())
        path = filedialog.askopenfilename(
            parent=self.root,
            title="选择发证私钥",
            initialdir=initial,
            filetypes=[("发证私钥", "*.json"), ("所有文件", "*.*")],
        )
        if path:
            self._load_key(path)

    def _create_key(self) -> None:
        initial = Path(self.key["path"]).parent if self.key else core.home_dir()
        path = filedialog.asksaveasfilename(
            parent=self.root,
            title="新建发证私钥",
            initialdir=str(initial),
            initialfile="issuer-key.json",
            defaultextension=".json",
            filetypes=[("发证私钥", "*.json")],
        )
        if not path:
            return
        try:
            key = core.create_key(path)
        except Exception as exc:
            messagebox.showerror("新建私钥失败", str(exc), parent=self.root)
            return
        self.key = key
        self._load_key(key["path"])
        messagebox.showinfo(
            "私钥已创建",
            "新私钥已生成。请离线备份；如果它与 App 内置公钥不匹配，"
            "需要先更新 App 公钥并重新编译，否则许可证无法导入。",
            parent=self.root,
        )

    # ---------- 签发 ----------

    def _issue(self) -> None:
        if not self.key:
            messagebox.showwarning("未加载私钥", "请先选择或新建发证私钥。", parent=self.root)
            return
        try:
            machine = core.normalize_machine(self.machine_var.get())
        except ValueError as exc:
            messagebox.showerror("机器码有误", str(exc), parent=self.root)
            self.machine_var.set("")
            return
        try:
            days = self._chosen_days()
            features = self._chosen_features()
        except ValueError as exc:
            messagebox.showerror("授权参数有误", str(exc), parent=self.root)
            return
        tier = TIER_LABELS.get(self.tier_var.get(), "team")
        output = Path(self.output_var.get().strip() or core.default_output_dir())
        if self.app_pub_hex and self.key["public_hex"].lower() != self.app_pub_hex.lower():
            if not messagebox.askyesno(
                "公钥不匹配",
                "当前私钥与 App 内置公钥不匹配，签发的许可证很可能无法导入。\n仍要签发吗？",
                parent=self.root,
            ):
                return
        try:
            result = core.issue_license(
                self.key,
                machine=machine,
                holder=self.holder_var.get(),
                tier=tier,
                days=days,
                features=features,
                note=self.note_var.get(),
                output_dir=output,
                license_id=self.id_var.get(),
                write_log=self.write_log_var.get(),
            )
        except Exception as exc:
            messagebox.showerror("签发失败", str(exc), parent=self.root)
            self._set_issue_status(f"签发失败：{exc}", RED)
            return
        self.last_license_text = result["license_text"]
        self.last_license_path = Path(result["path"])
        self._show_result(result)
        self._set_issue_status(f"已签发：{result['id']}", GREEN)
        self._set_verify_meta("")
        self.verify_status_label.configure(text="可把刚签发的 JSON 粘贴到下方复核。", fg=MUTED)

    def _chosen_days(self) -> int:
        label = self.duration_var.get()
        if label == "永久":
            return 0
        if label == "自定义":
            raw = self.custom_days_var.get().strip()
            if not raw:
                raise ValueError("请填写自定义天数")
            try:
                days = int(raw)
            except ValueError as exc:
                raise ValueError("自定义天数必须是整数") from exc
            if days < 0:
                raise ValueError("自定义天数不能为负数")
            return days
        return DURATION_VALUES.get(label, 365)

    def _chosen_features(self) -> list[str]:
        raw = self.features_var.get().replace("，", ",")
        items = [part.strip() for part in raw.split(",") if part.strip()]
        if not items:
            tier = TIER_LABELS.get(self.tier_var.get(), "team")
            items = list(core.TIERS[tier]["features"])
        return items

    def _show_result(self, result: dict) -> None:
        payload = result["payload"]
        path = Path(result["path"])
        meta = (
            f"编号  {payload['id']}\n"
            f"对象  {payload['holder']}    等级  {TIER_NAMES.get(payload['tier'], payload['tier'])}\n"
            f"到期  {core.expiration_label(payload['expires_at'])}    "
            f"机器  {payload['machine']}"
        )
        self.result_status_var.set("已签发")
        self.result_badge.configure(text="已签发", fg=GREEN, bg="#e9f2ec")
        self.result_path_label.configure(text=self._shorten_path(path))
        self.result_meta_label.configure(text=meta)
        self.result_path_label.configure(fg=TEXT_SOFT)
        self.copy_button.configure(state="normal")
        self.open_button.configure(state="normal")

    def _copy_license(self) -> None:
        if not self.last_license_text:
            return
        self.root.clipboard_clear()
        self.root.clipboard_append(self.last_license_text)
        self.root.update()
        self._set_issue_status("许可证 JSON 已复制到剪贴板。", GREEN)

    def _open_output(self) -> None:
        if not self.last_license_path:
            return
        try:
            os.startfile(str(self.last_license_path.parent))  # type: ignore[attr-defined]
        except Exception as exc:
            messagebox.showerror("无法打开目录", str(exc), parent=self.root)

    # ---------- 校验 ----------

    def _load_license_file(self) -> None:
        path = filedialog.askopenfilename(
            parent=self.root,
            title="选择许可证文件",
            initialdir=str(self.last_license_path.parent) if self.last_license_path else str(core.default_output_dir()),
            filetypes=[("许可证", "*.json"), ("所有文件", "*.*")],
        )
        if not path:
            return
        try:
            raw = Path(path).read_text(encoding="utf-8")
        except OSError as exc:
            messagebox.showerror("读取失败", str(exc), parent=self.root)
            return
        self.verify_text.delete("1.0", "end")
        self.verify_text.insert("1.0", raw)
        self._verify_text()

    def _verify_text(self) -> None:
        raw = self.verify_text.get("1.0", "end").strip()
        if not raw:
            messagebox.showwarning("没有内容", "请粘贴许可证 JSON 或选择文件。", parent=self.root)
            return
        public_hex = self.app_pub_hex
        source = "App 内置公钥"
        if not public_hex and self.key:
            public_hex = self.key["public_hex"]
            source = "当前私钥公钥"
        if not public_hex:
            messagebox.showwarning("无法校验", "未找到 App 公钥，也没有加载私钥。", parent=self.root)
            return
        try:
            checked = core.verify_license_text(raw, public_hex)
        except Exception as exc:
            self._set_verify_status(f"校验失败：{exc}", RED)
            self.verify_meta_label.configure(text="")
            return
        payload = checked["payload"]
        if checked["signature_ok"]:
            self._set_verify_status(f"签名有效（{source}）", GREEN)
        else:
            self._set_verify_status("签名无效，文件可能被修改或公钥不匹配", RED)
        if checked["expired"]:
            expiry = f"已过期（{core.expiration_label(checked['expires_at'])}）"
        elif checked["expires_at"]:
            days_left = max(0, int((checked["expires_at"] - time.time()) // 86400))
            expiry = f"有效期至 {core.expiration_label(checked['expires_at'])}（剩余 {days_left} 天）"
        else:
            expiry = "永久有效"
        meta = (
            f"{expiry}\n"
            f"编号  {payload.get('id', '—')}    等级  {TIER_NAMES.get(payload.get('tier'), payload.get('tier', '—'))}\n"
            f"对象  {payload.get('holder', '—')}\n"
            f"机器  {payload.get('machine', '—')}"
        )
        self._set_verify_meta(meta)
        self.verify_status_label.configure(fg=GREEN if checked["signature_ok"] and not checked["expired"] else RED)

    def _set_verify_meta(self, text: str) -> None:
        if hasattr(self, "verify_meta_label"):
            self.verify_meta_label.configure(text=text)


def main() -> None:
    root = tk.Tk()
    app = LicenseIssuerApp(root)

    def on_close() -> None:
        root.destroy()

    root.protocol("WM_DELETE_WINDOW", on_close)
    root.mainloop()


if __name__ == "__main__":
    main()
