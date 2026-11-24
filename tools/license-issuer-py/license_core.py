"""TechWriter 发证核心：纯 Python Ed25519 + 许可证载荷。

不依赖第三方包；签名格式与 src-tauri/src/license.rs、tools/license-issuer 完全一致。
"""

from __future__ import annotations

import base64
import binascii
import csv
import hashlib
import json
import os
import re
import secrets
import sys
import time
from datetime import date, datetime
from pathlib import Path
from typing import Any, Iterable

# ---------- Ed25519 (RFC 8032) ----------

_P = 2**255 - 19
_L = 2**252 + 27742317777372353535851937790883648493
_D = (-121665 * pow(121666, _P - 2, _P)) % _P
_I = pow(2, (_P - 1) // 4, _P)


def _sha512(data: bytes) -> bytes:
    return hashlib.sha512(data).digest()


def _inv(x: int) -> int:
    return pow(x, _P - 2, _P)


def _xrecover(y: int) -> int:
    xx = (y * y - 1) * _inv(_D * y * y + 1) % _P
    x = pow(xx, (_P + 3) // 8, _P)
    if (x * x - xx) % _P != 0:
        x = (x * _I) % _P
    if x & 1:
        x = _P - x
    return x


_BY = 4 * _inv(5) % _P
_BX = _xrecover(_BY)
_B = (_BX, _BY, 1, _BX * _BY % _P)


def _point_add(p: tuple[int, int, int, int], q: tuple[int, int, int, int]) -> tuple[int, int, int, int]:
    x1, y1, z1, t1 = p
    x2, y2, z2, t2 = q
    a = (y1 - x1) * (y2 - x2) % _P
    b = (y1 + x1) * (y2 + x2) % _P
    c = t1 * 2 * _D * t2 % _P
    dd = z1 * 2 * z2 % _P
    e = b - a
    f = dd - c
    g = dd + c
    h = b + a
    return (e * f % _P, g * h % _P, f * g % _P, e * h % _P)


def _point_mul(p: tuple[int, int, int, int], e: int) -> tuple[int, int, int, int]:
    if e == 0:
        return (0, 1, 1, 0)
    q = _point_mul(p, e // 2)
    q = _point_add(q, q)
    if e & 1:
        q = _point_add(q, p)
    return q


def _point_compress(p: tuple[int, int, int, int]) -> bytes:
    x, y, z, _ = p
    zi = _inv(z)
    x = x * zi % _P
    y = y * zi % _P
    return int.to_bytes(y | ((x & 1) << 255), 32, "little")


def _point_decompress(data: bytes) -> tuple[int, int, int, int] | None:
    if len(data) != 32:
        return None
    value = int.from_bytes(data, "little")
    sign = value >> 255
    y = value & ((1 << 255) - 1)
    if y >= _P:
        return None
    xx = (y * y - 1) * _inv(_D * y * y + 1) % _P
    x = pow(xx, (_P + 3) // 8, _P)
    if (x * x - xx) % _P != 0:
        x = (x * _I) % _P
    if (x * x - xx) % _P != 0:
        return None
    if x == 0 and sign == 1:
        return None
    if (x & 1) != sign:
        x = _P - x
    return (x, y, 1, x * y % _P)


def _secret_scalar(digest: bytes) -> int:
    a = int.from_bytes(digest[:32], "little")
    a &= ~7
    a &= ~(1 << 255)
    a |= 1 << 254
    return a


def public_key(seed: bytes) -> bytes:
    if len(seed) != 32:
        raise ValueError("Ed25519 种子必须是 32 字节")
    return _point_compress(_point_mul(_B, _secret_scalar(_sha512(seed))))


def sign(seed: bytes, message: bytes) -> bytes:
    if len(seed) != 32:
        raise ValueError("Ed25519 种子必须是 32 字节")
    digest = _sha512(seed)
    a = _secret_scalar(digest)
    public = _point_compress(_point_mul(_B, a))
    r = int.from_bytes(_sha512(digest[32:64] + message), "little") % _L
    r_point = _point_compress(_point_mul(_B, r))
    k = int.from_bytes(_sha512(r_point + public + message), "little") % _L
    s = (r + k * a) % _L
    return r_point + s.to_bytes(32, "little")


def verify(public: bytes, message: bytes, signature: bytes) -> bool:
    if len(public) != 32 or len(signature) != 64:
        return False
    a = _point_decompress(public)
    r = _point_decompress(signature[:32])
    if a is None or r is None:
        return False
    s = int.from_bytes(signature[32:], "little")
    if s >= _L:
        return False
    k = int.from_bytes(_sha512(signature[:32] + public + message), "little") % _L
    left = _point_mul(_B, s)
    right = _point_add(r, _point_mul(a, k))
    return _point_compress(left) == _point_compress(right)


# ---------- 密钥 / 路径 ----------

TIERS: dict[str, dict[str, Any]] = {
    "personal": {"name": "个人版", "days": 365, "features": ["export"]},
    "team": {"name": "团队版", "days": 365, "features": ["export", "batch"]},
    "enterprise": {"name": "企业版", "days": 0, "features": ["export", "batch", "api"]},
}

KEY_RELATIVE_PATHS = (
    Path("tools/license-issuer/keys/issuer-key.json"),
    Path("license-issuer/keys/issuer-key.json"),
    Path("keys/issuer-key.json"),
)

# App 内置公钥的副本，仅用于 exe 脱离源码目录运行时的“密钥是否匹配”提示。
# 真正的验签始终使用 App 内置公钥，这里不是信任根。
APP_PUBLIC_KEY = "d1c1af33095350c63b912fe1f46327a1e3c0d4beea96d44cfc9d4d26dbe2e78f"


def home_dir() -> Path:
    drive = os.environ.get("HOMEDRIVE", "")
    path = os.environ.get("HOMEPATH", "")
    if drive and path:
        candidate = Path(drive + path)
        if candidate.is_dir():
            return candidate
    profile = os.environ.get("USERPROFILE", "")
    if profile and Path(profile).is_dir():
        return Path(profile)
    return Path.home()


def default_output_dir() -> Path:
    docs = home_dir() / "Documents"
    base = docs if docs.is_dir() else home_dir()
    return base / "TechWriter-Licenses"


def _bases() -> list[Path]:
    here = Path(__file__).resolve().parent
    result: list[Path] = []
    if getattr(sys, "frozen", False):
        # onefile exe：__file__ 在临时解包目录，必须从 exe 所在目录向上找密钥/App 源码。
        result.append(Path(sys.executable).resolve().parent)
    result.extend([here, Path.cwd()])
    for base in list(result):
        result.extend(base.parents)
    seen: set[str] = set()
    unique: list[Path] = []
    for base in result:
        key = str(base).lower()
        if key not in seen:
            seen.add(key)
            unique.append(base)
    return unique


def find_key_path() -> Path | None:
    env = os.environ.get("TECHWRITER_ISSUER_KEY", "").strip()
    if env:
        candidate = Path(env)
        if candidate.is_file():
            return candidate
    for base in _bases():
        for rel in KEY_RELATIVE_PATHS:
            candidate = base / rel
            if candidate.is_file():
                return candidate
    return None


def find_app_source() -> Path | None:
    for base in _bases():
        candidate = base / "src-tauri/src/license.rs"
        if candidate.is_file():
            return candidate
    return None


def app_public_key(source: Path | None = None) -> str | None:
    path = source or find_app_source()
    if not path:
        return APP_PUBLIC_KEY
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return None
    block = re.search(r"fn vendor_public_key\(\)[^{]*\{(.*?)\n\}", text, re.S)
    if not block:
        return None
    parts = re.findall(r'"([0-9a-fA-F]{16})"', block.group(1))
    value = "".join(parts).lower()
    if len(value) != 64:
        return None
    try:
        bytes.fromhex(value)
    except ValueError:
        return None
    return value


def _decode_key_material(value: str, field: str) -> bytes:
    text = (value or "").strip()
    if not text:
        raise ValueError(f"密钥文件缺少 {field}")
    if len(text) == 64:
        try:
            return bytes.fromhex(text)
        except ValueError:
            pass
    try:
        raw = base64.b64decode(text, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError(f"{field} 不是有效的 hex 或 base64") from exc
    if len(raw) not in (32, 64):
        raise ValueError(f"{field} 长度不正确")
    return raw[:32]


def load_key(path: str | Path) -> dict[str, Any]:
    raw = json.loads(Path(path).read_text(encoding="utf-8"))
    seed = _decode_key_material(raw.get("seed", ""), "seed")
    derived = public_key(seed)
    file_public = (raw.get("public_key") or "").strip().lower()
    if file_public:
        try:
            file_public_bytes = bytes.fromhex(file_public)
        except ValueError as exc:
            raise ValueError("public_key 不是有效的 hex") from exc
        if file_public_bytes != derived:
            raise ValueError("密钥文件中的公钥与 seed 不匹配，文件可能已损坏")
    return {
        "path": str(Path(path)),
        "seed": seed,
        "public": derived,
        "public_hex": derived.hex(),
        "created_at": raw.get("created_at"),
        "version": raw.get("version"),
    }


def create_key(path: str | Path) -> dict[str, Any]:
    target = Path(path)
    if target.exists():
        raise FileExistsError("目标密钥文件已存在，未覆盖")
    seed = secrets.token_bytes(32)
    public = public_key(seed)
    data = {
        "version": 1,
        "created_at": int(time.time()),
        "public_key": public.hex(),
        "seed": seed.hex(),
    }
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return load_key(target)


# ---------- 许可证 ----------

def _winreg_value(root: int, path: str, name: str) -> str | None:
    """读取单个 HKLM 字符串值；不存在或类型不符时返回 None。"""
    try:
        import winreg
    except ImportError:
        return None
    try:
        with winreg.OpenKey(root, path, 0, winreg.KEY_READ) as key:
            value, _kind = winreg.QueryValueEx(key, name)
        return value if isinstance(value, str) else None
    except OSError:
        return None


def machine_fingerprint() -> str:
    """与 src-tauri/src/license.rs 的 machine_fingerprint() 保持同一算法。

    CPU 型号 + BIOS 厂商/型号/主板 + 磁盘枚举 + 主机名，按出现顺序用 | 连接，
    取 SHA-256 前 16 字节的十六进制。注册表项缺失时跳过，不抛异常。
    """
    parts: list[str] = []
    if sys.platform == "win32":
        import winreg

        hklm = winreg.HKEY_LOCAL_MACHINE
        cpu = _winreg_value(
            hklm,
            r"HARDWARE\DESCRIPTION\System\CentralProcessor\0",
            "ProcessorNameString",
        )
        if cpu is not None:
            parts.append(cpu.strip())
        for name in ("SystemManufacturer", "SystemProductName", "BaseBoardProduct"):
            value = _winreg_value(hklm, r"HARDWARE\DESCRIPTION\System\BIOS", name)
            if value is not None:
                parts.append(value.strip())
        disk = _winreg_value(
            hklm, r"SYSTEM\CurrentControlSet\Services\Disk\Enum", "0"
        )
        if disk is not None:
            parts.append(disk.strip())
    else:
        try:
            parts.append(Path("/etc/machine-id").read_text(encoding="utf-8").strip())
        except OSError:
            pass
    if "COMPUTERNAME" in os.environ:
        parts.append(os.environ["COMPUTERNAME"].strip())
    digest = hashlib.sha256("|".join(parts).encode("utf-8")).hexdigest()
    return digest[:32]


def normalize_machine(value: str) -> str:
    machine = "".join(ch for ch in (value or "").lower() if ch not in " \t\r\n-")
    if len(machine) != 32 or any(ch not in "0123456789abcdef" for ch in machine):
        raise ValueError("机器码应为 32 位十六进制字符")
    return machine


def selected_days(tier: str, value: int | str) -> int:
    if value == "permanent":
        return 0
    if value == "custom":
        try:
            days = int(value) if isinstance(value, int) else 0
        except (TypeError, ValueError):
            days = 0
        if days < 0:
            raise ValueError("自定义天数不能为负数")
        return days
    days = int(value)
    if days < 0:
        raise ValueError("授权天数不能为负数")
    return days


def _expires_label(timestamp: int | None) -> str:
    if not timestamp:
        return "永久"
    return datetime.fromtimestamp(int(timestamp)).strftime("%Y-%m-%d")


def issue_license(
    key: dict[str, Any],
    *,
    machine: str,
    holder: str,
    tier: str,
    days: int,
    features: Iterable[str],
    note: str,
    output_dir: str | Path,
    license_id: str = "",
    write_log: bool = False,
) -> dict[str, Any]:
    if tier not in TIERS:
        raise ValueError("未知授权等级")
    machine = normalize_machine(machine)
    days = int(days)
    if days < 0:
        raise ValueError("授权天数不能为负数")
    holder = (holder or "").strip() or "未署名"
    notes = (note or "").strip()
    features_list = [item.strip() for item in features if str(item).strip()]
    issued_at = int(time.time())
    expires_at = 0 if days == 0 else issued_at + days * 86400
    license_id = (license_id or "").strip() or f"LIC-{date.today():%Y%m%d}-{machine[:6].upper()}"

    payload = {
        "id": license_id,
        "holder": holder,
        "tier": tier,
        "machine": machine,
        "issued_at": issued_at,
        "expires_at": expires_at,
        "features": features_list,
        "note": notes,
    }
    payload_bytes = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    payload_b64 = base64.b64encode(payload_bytes).decode("ascii")
    signature = sign(key["seed"], payload_b64.encode("ascii"))
    license_text = json.dumps(
        {"payload": payload_b64, "signature": base64.b64encode(signature).decode("ascii")},
        ensure_ascii=False,
        indent=2,
    ) + "\n"

    out_dir = Path(output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    base_name = f"license-{machine[:8]}-{tier}-{date.today():%Y%m%d}"
    target = out_dir / f"{base_name}.json"
    suffix = 2
    while target.exists():
        target = out_dir / f"{base_name}-{suffix}.json"
        suffix += 1
    target.write_text(license_text, encoding="utf-8")

    if write_log:
        log_path = Path(key["path"]).parent / "issuance-log.csv"
        new_file = not log_path.exists()
        with log_path.open("a", newline="", encoding="utf-8-sig") as handle:
            writer = csv.writer(handle)
            if new_file:
                writer.writerow(["issued_at", "id", "holder", "tier", "machine", "expires_at", "path"])
            writer.writerow([issued_at, license_id, holder, tier, machine, expires_at, str(target)])

    return {
        "path": target,
        "id": license_id,
        "payload": payload,
        "license_text": license_text,
        "expires_at": expires_at,
    }


def verify_license_text(raw: str, public_hex: str) -> dict[str, Any]:
    data = json.loads(raw)
    payload_b64 = str(data.get("payload", "")).strip()
    signature_b64 = str(data.get("signature", "")).strip()
    if not payload_b64 or not signature_b64:
        raise ValueError("许可证缺少 payload 或 signature")
    try:
        public = bytes.fromhex(public_hex)
    except ValueError as exc:
        raise ValueError("校验公钥不是有效的 hex") from exc
    try:
        signature = base64.b64decode(signature_b64)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("签名不是有效的 base64") from exc
    try:
        payload_bytes = base64.b64decode(payload_b64)
        payload = json.loads(payload_bytes)
    except (binascii.Error, ValueError, json.JSONDecodeError) as exc:
        raise ValueError("载荷不是有效的 base64 JSON") from exc
    signature_ok = verify(public, payload_b64.encode("ascii"), signature)
    expires_at = int(payload.get("expires_at") or 0)
    expired = bool(expires_at and expires_at < time.time())
    return {
        "signature_ok": signature_ok,
        "payload": payload,
        "expires_at": expires_at,
        "expired": expired,
        "valid": signature_ok and not expired,
    }


def expiration_label(timestamp: int) -> str:
    return _expires_label(timestamp)
