/* TechWriter — 定点数 Qm.n 工具（纯函数）。
 *
 * 自定义整数位 m（有符号时含符号位）与小数位 n，总位宽 m+n（1..64）。
 * 支持十进制 ↔ 原始位模式双向换算，截断/四舍五入/就近偶数舍入，
 * 溢出回绕或饱和；输出 Q 记法、分辨率、范围与 Verilog 字面量。
 */
window.SF = window.SF || {};
window.SF.fixedPoint = (function () {
  'use strict';

  function normalizeConfig(m, n, signed) {
    m = Number(m);
    n = Number(n);
    if (!isFinite(m) || !isFinite(n) || Math.floor(m) !== m || Math.floor(n) !== n) {
      throw new Error('m / n 必须是整数');
    }
    if (m < 0 || n < 0) throw new Error('m / n 不能为负');
    var total = m + n;
    if (total < 1 || total > 64) throw new Error('总位宽 m+n 必须在 1..64 之间');
    if (signed && m < 1) throw new Error('有符号定点整数位 m 至少为 1（含符号位）');
    if (n > 63) throw new Error('小数位 n 不能超过 63');
    return { m: m, n: n, total: total, signed: !!signed };
  }

  function pow2(k) { return 1n << BigInt(k); }
  function maskOf(bits) { return pow2(bits) - 1n; }
  function toSigned(raw, bits) {
    var sign = 1n << BigInt(bits - 1);
    return (raw & sign) ? raw - pow2(bits) : raw;
  }
  function hexPad(value, bits) {
    var s = value.toString(16).toUpperCase();
    while (s.length < Math.ceil(bits / 4)) s = '0' + s;
    return s;
  }
  function group(s, size) {
    var out = [];
    for (var i = s.length; i > 0; i -= size) out.unshift(s.slice(Math.max(0, i - size), i));
    return out.join(' ');
  }
  function binPad(value, bits) {
    var s = value.toString(2);
    while (s.length < bits) s = '0' + s;
    return s;
  }

  function parseDecimal(text) {
    var s = String(text == null ? '' : text).trim();
    var m = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(s);
    if (!m) throw new Error('不是有效的十进制数：' + text);
    var intPart = m[2] || '';
    var fracPart = m[3] || '';
    if (!intPart && !fracPart) throw new Error('不是有效的十进制数：' + text);
    var digits = (intPart + fracPart).replace(/^0+(?=\d)/, '');
    if (digits.length > 400) throw new Error('有效数字过多（上限 400 位）');
    var sign = m[1] === '-' ? -1 : 1;
    var num = BigInt(digits || '0');
    var den = 1n;
    var exp10 = (parseInt(m[4] || '0', 10) || 0) - fracPart.length;
    if (exp10 > 500) return { sign: sign, num: 1n, den: 1n, overflow: true };
    if (exp10 < -500) return { sign: sign, num: 0n, den: 1n, underflow: true };
    if (exp10 >= 0) num *= 10n ** BigInt(exp10);
    else den *= 10n ** BigInt(-exp10);
    return { sign: sign, num: num, den: den };
  }

  function roundDiv(n, d, mode) {
    var q = n / d;
    var r = n % d;
    if (mode === 'trunc') return q;
    var twice = r * 2n;
    if (twice > d) q += 1n;
    else if (twice === d) {
      if (mode === 'half') q += 1n;
      else if ((q & 1n) === 1n) q += 1n; /* even */
    }
    return q;
  }

  function formatScaled(raw, n) {
    var neg = raw < 0n;
    var abs = neg ? -raw : raw;
    var intPart = abs >> BigInt(n);
    var fracMask = n > 0 ? (pow2(n) - 1n) : 0n;
    var frac = n > 0 ? (abs & fracMask) : 0n;
    var out = intPart.toString();
    if (n > 0) {
      /* frac / 2^n = (frac * 5^n) / 10^n */
      var fracStr = (frac * (5n ** BigInt(n))).toString().padStart(n, '0').replace(/0+$/, '');
      if (fracStr) out += '.' + fracStr;
    }
    return (neg ? '-' : '') + out;
  }

  function resolutionString(n) {
    if (n === 0) return '1';
    var digits = (5n ** BigInt(n)).toString().padStart(n, '0');
    return '0.' + digits;
  }

  function rangeOf(cfg) {
    var minRaw, maxRaw;
    if (cfg.signed) {
      minRaw = -pow2(cfg.total - 1);
      maxRaw = pow2(cfg.total - 1) - 1n;
    } else {
      minRaw = 0n;
      maxRaw = pow2(cfg.total) - 1n;
    }
    return {
      minRaw: minRaw,
      maxRaw: maxRaw,
      min: formatScaled(minRaw, cfg.n),
      max: formatScaled(maxRaw, cfg.n)
    };
  }

  function build(rawBits, cfg, note) {
    var mask = maskOf(cfg.total);
    rawBits &= mask;
    var signedRaw = cfg.signed ? toSigned(rawBits, cfg.total) : rawBits;
    var hex = hexPad(rawBits, cfg.total);
    var bin = binPad(rawBits, cfg.total);
    var range = rangeOf(cfg);
    return {
      totalWidth: cfg.total,
      m: cfg.m,
      n: cfg.n,
      signed: cfg.signed,
      q: 'Q' + cfg.m + '.' + cfg.n,
      raw: rawBits,
      rawSigned: signedRaw,
      rawHex: '0x' + hex,
      rawBin: '0b' + bin,
      rawBinGrouped: group(bin, 4),
      rawDec: rawBits.toString(),
      rawSignedDec: signedRaw.toString(),
      value: formatScaled(signedRaw, cfg.n),
      resolution: resolutionString(cfg.n),
      min: range.min,
      max: range.max,
      minRaw: range.minRaw.toString(),
      maxRaw: range.maxRaw.toString(),
      verilog: cfg.total + "'h" + hex,
      note: note || ''
    };
  }

  /* 十进制输入与量化后精确值之差；同时给出 LSB 倍数。 */
  function attachError(result, text, cfg) {
    var de = window.SF && window.SF.decimalError;
    if (!de || !result) return result;
    var diff = de.diff(text, result.rawSigned, 1n << BigInt(cfg.n));
    if (!diff) return result;
    result.errorText = de.formatSigned(diff.num, diff.den, 6);
    var lsb = de.scale(diff, cfg.n);
    result.errorUnit = de.formatSigned(lsb.num, lsb.den, 4) + ' LSB';
    return result;
  }

  function encode(text, cfgInput, options) {
    var cfg = normalizeConfig(cfgInput.m, cfgInput.n, cfgInput.signed);
    return attachError(encodeCore(text, cfg, options), text, cfg);
  }

  function encodeCore(text, cfgInput, options) {
    var cfg = normalizeConfig(cfgInput.m, cfgInput.n, cfgInput.signed);
    var opts = options || {};
    var mode = opts.rounding === 'half' || opts.rounding === 'even' ? opts.rounding : 'trunc';
    var parsed = parseDecimal(text);
    if (parsed.overflow) {
      var overflowRaw = parsed.sign < 0 ? rangeOf(cfg).minRaw : rangeOf(cfg).maxRaw;
      return build(overflowRaw & maskOf(cfg.total), cfg, '数值超出范围，已饱和');
    }
    var scale = pow2(cfg.n);
    var q = roundDiv(parsed.num * scale, parsed.den, mode);
    var signedRaw = parsed.sign < 0 ? -q : q;
    var range = rangeOf(cfg);
    var note = '';
    if (signedRaw > range.maxRaw || signedRaw < range.minRaw) {
      if (opts.overflow === 'wrap') {
        var wrapped = signedRaw & maskOf(cfg.total);
        note = '溢出，已按位宽回绕';
        return build(wrapped, cfg, note);
      }
      signedRaw = signedRaw < range.minRaw ? range.minRaw : range.maxRaw;
      note = '溢出，已饱和到 ' + formatScaled(signedRaw, cfg.n);
    }
    return build(signedRaw & maskOf(cfg.total), cfg, note);
  }

  function decodeRaw(text, cfgInput) {
    var cfg = normalizeConfig(cfgInput.m, cfgInput.n, cfgInput.signed);
    var s = String(text == null ? '' : text).trim().replace(/\s+/g, '');
    var raw;
    if (/^0[xX][0-9a-fA-F]+$/.test(s)) raw = BigInt(s);
    else if (/^0[bB][01]+$/.test(s)) raw = BigInt(s);
    else if (/^-?\d+$/.test(s)) raw = BigInt(s);
    else throw new Error('原始值需为 0x… / 0b… / 十进制整数');
    var bits = raw & maskOf(cfg.total);
    return build(bits, cfg, '');
  }

  return {
    normalizeConfig: normalizeConfig,
    encode: encode,
    decodeRaw: decodeRaw,
    formatScaled: formatScaled,
    resolutionString: resolutionString
  };
})();
