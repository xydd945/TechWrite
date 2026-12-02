/* TechWriter — IEEE-754 浮点位模式工具（纯函数）。
 *
 * 支持 binary16 / bfloat16 / binary32 / binary64：
 *   - 十进制字符串 → 位模式（BigInt 有理数精确舍入，round-to-nearest-even）
 *   - 位模式（0x/0b/十进制）→ 十进制值与符号/阶码/尾数/特殊值
 * 不依赖 Number 的二次舍入，适合 FPGA 位级检查。
 */
window.SF = window.SF || {};
window.SF.floatBits = (function () {
  'use strict';

  var FORMATS = {
    f16: { key: 'f16', label: 'binary16 (half)', exp: 5, mant: 10 },
    bf16: { key: 'bf16', label: 'bfloat16', exp: 8, mant: 7 },
    f32: { key: 'f32', label: 'binary32 (float)', exp: 8, mant: 23 },
    f64: { key: 'f64', label: 'binary64 (double)', exp: 11, mant: 52 }
  };

  function formatOf(key) {
    return FORMATS[key] || FORMATS.f32;
  }
  function totalBits(f) { return 1 + f.exp + f.mant; }
  function biasOf(f) { return (1 << (f.exp - 1)) - 1; }
  function maxExpField(f) { return (1 << f.exp) - 1; }
  function pow2(k) { return 1n << BigInt(k); }
  function bitLen(n) {
    n = n < 0n ? -n : n;
    return n === 0n ? 0 : n.toString(2).length;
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

  /* 十进制字符串 → {sign, num, den}；num/den 为非负 BigInt。 */
  function parseDecimal(text) {
    var s = String(text == null ? '' : text).trim();
    var m = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(s);
    if (!m) throw new Error('不是有效的十进制数：' + text);
    var intPart = m[2] || '';
    var fracPart = m[3] || '';
    if (!intPart && !fracPart) throw new Error('不是有效的十进制数：' + text);
    var sign = m[1] === '-' ? -1 : 1;
    var digits = (intPart + fracPart).replace(/^0+(?=\d)/, '');
    if (digits.length > 400) throw new Error('有效数字过多（上限 400 位）');
    var num = BigInt(digits || '0');
    var den = 1n;
    var exp10 = (parseInt(m[4] || '0', 10) || 0) - fracPart.length;
    if (exp10 > 500) return { sign: sign, num: 1n, den: 1n, overflow: true };
    if (exp10 < -500) return { sign: sign, num: 0n, den: 1n, underflow: true };
    if (exp10 >= 0) num *= 10n ** BigInt(exp10);
    else den *= 10n ** BigInt(-exp10);
    return { sign: sign, num: num, den: den };
  }

  function roundDiv(n, d) {
    var q = n / d;
    var r = n % d;
    var twice = r * 2n;
    if (twice > d || (twice === d && (q & 1n) === 1n)) q += 1n;
    return q;
  }

  function cmpPow2(n, d, k) {
    if (k >= 0) {
      var rhs = d << BigInt(k);
      return n > rhs ? 1 : (n < rhs ? -1 : 0);
    }
    var lhs = n << BigInt(-k);
    return lhs > d ? 1 : (lhs < d ? -1 : 0);
  }

  function floorLog2(n, d) {
    var e = bitLen(n) - bitLen(d);
    while (cmpPow2(n, d, e + 1) >= 0) e++;
    while (cmpPow2(n, d, e) < 0) e--;
    return e;
  }

  function describe(bits, f) {
    var total = totalBits(f);
    bits &= (1n << BigInt(total)) - 1n;
    var sign = Number((bits >> BigInt(total - 1)) & 1n);
    var expField = Number((bits >> BigInt(f.mant)) & ((1n << BigInt(f.exp)) - 1n));
    var frac = bits & ((1n << BigInt(f.mant)) - 1n);
    var bias = biasOf(f);
    var kind;
    var value = 0;
    var exponent = expField - bias;
    var fracVal = Number(frac) / Math.pow(2, f.mant);
    if (expField === maxExpField(f)) {
      kind = frac === 0n ? 'inf' : 'nan';
      value = frac === 0n ? (sign ? -Infinity : Infinity) : NaN;
    } else if (expField === 0) {
      if (frac === 0n) {
        kind = 'zero';
        value = sign ? -0 : 0;
      } else {
        kind = 'subnormal';
        exponent = 1 - bias;
        value = (sign ? -1 : 1) * fracVal * Math.pow(2, exponent);
      }
    } else {
      kind = 'normal';
      value = (sign ? -1 : 1) * (1 + fracVal) * Math.pow(2, exponent);
    }
    var hex = hexPad(bits, total);
    var bin = hexPad(bits, total).split('').map(function (c) {
      return parseInt(c, 16).toString(2).padStart(4, '0');
    }).join('');
    return {
      format: f.key,
      totalBits: total,
      bits: bits,
      sign: sign,
      expField: expField,
      exponent: exponent,
      bias: bias,
      fracHex: hexPad(frac, f.mant),
      frac: frac,
      kind: kind,
      value: value,
      dec: kind === 'nan' ? 'NaN' : (kind === 'inf' ? (sign ? '-Infinity' : 'Infinity') : (kind === 'zero' && sign ? '-0' : String(value))),
      hex: '0x' + hex,
      bin: bin,
      binGrouped: group(bin, 4),
      verilog: total + "'h" + hex,
      signBit: sign ? '1' : '0',
      exponentBits: expField.toString(2).padStart(f.exp, '0'),
      mantissaBits: hexPad(frac, f.mant).split('').map(function (c) {
        return parseInt(c, 16).toString(2).padStart(4, '0');
      }).join('')
    };
  }

  /* 位模式对应的精确有理数值（BigInt 分子/分母），用于计算转换误差。 */
  function exactRational(result, f) {
    if (!result) return null;
    if (result.kind === 'zero') return { num: 0n, den: 1n };
    var m;
    if (result.kind === 'normal') m = (1n << BigInt(f.mant)) | result.frac;
    else if (result.kind === 'subnormal') m = result.frac;
    else return null;
    if (result.sign) m = -m;
    var e2 = result.exponent - f.mant;
    if (e2 >= 0) return { num: m << BigInt(e2), den: 1n };
    return { num: m, den: 1n << BigInt(-e2) };
  }

  /* 十进制输入与落到位模式后的精确值之差；同时给出 ULP 倍数。 */
  function attachError(result, text) {
    var de = window.SF && window.SF.decimalError;
    if (!de || !result || result.kind === 'inf' || result.kind === 'nan') return result;
    var f = formatOf(result.format);
    var exact = exactRational(result, f);
    if (!exact) return result;
    var diff = de.diff(text, exact.num, exact.den);
    if (!diff) return result;
    result.errorText = de.formatSigned(diff.num, diff.den, 6);
    var e2 = result.kind === 'zero'
      ? 1 - result.bias - f.mant
      : result.exponent - f.mant;
    var ulp = de.scale(diff, -e2);
    result.errorUnit = de.formatSigned(ulp.num, ulp.den, 4) + ' ULP';
    return result;
  }

  function encode(text, key) {
    return attachError(encodeCore(text, key), text);
  }

  function encodeCore(text, key) {
    var f = formatOf(key);
    var total = totalBits(f);
    var bias = biasOf(f);
    var emin = 1 - bias;
    var emax = bias;
    var s = String(text == null ? '' : text).trim();
    var lower = s.toLowerCase();
    var sign = lower.charAt(0) === '-' ? 1 : 0;
    if (/^[-+]?inf(inity)?$/.test(lower)) {
      return describe((BigInt(sign) << BigInt(total - 1)) | (BigInt(maxExpField(f)) << BigInt(f.mant)), f);
    }
    if (/^[-+]?nan$/i.test(s)) {
      return describe((BigInt(sign) << BigInt(total - 1)) | (BigInt(maxExpField(f)) << BigInt(f.mant)) |
        (1n << BigInt(f.mant - 1)), f);
    }
    var parsed;
    try { parsed = parseDecimal(s); } catch (e) { throw e; }
    if (parsed.overflow) {
      return describe((BigInt(sign) << BigInt(total - 1)) | (BigInt(maxExpField(f)) << BigInt(f.mant)), f);
    }
    if (parsed.num === 0n) {
      return describe(BigInt(sign) << BigInt(total - 1), f);
    }
    var n = parsed.num;
    var d = parsed.den;
    var e = floorLog2(n, d);
    var expField;
    var frac;
    if (e < emin) {
      /* 次正规：单位 2^(emin - mant) */
      var shift = f.mant - emin;
      var q = shift >= 0 ? roundDiv(n << BigInt(shift), d) : roundDiv(n, d << BigInt(-shift));
      if (q === 0n) {
        return describe(BigInt(sign) << BigInt(total - 1), f);
      }
      if (q >= pow2(f.mant)) {
        expField = 1;
        frac = 0n;
      } else {
        expField = 0;
        frac = q;
      }
    } else {
      var sh = f.mant - e;
      var sig = sh >= 0 ? roundDiv(n << BigInt(sh), d) : roundDiv(n, d << BigInt(-sh));
      if (sig >= pow2(f.mant + 1)) {
        sig >>= 1n;
        e++;
      }
      if (e > emax) {
        expField = maxExpField(f);
        frac = 0n;
      } else {
        expField = e + bias;
        frac = sig - pow2(f.mant);
      }
    }
    var bits = (BigInt(sign) << BigInt(total - 1)) |
      (BigInt(expField) << BigInt(f.mant)) | (frac & ((1n << BigInt(f.mant)) - 1n));
    return describe(bits, f);
  }

  function decodeBits(input, key) {
    var f = formatOf(key);
    var total = totalBits(f);
    var s = String(input == null ? '' : input).trim().replace(/\s+/g, '');
    var bits;
    if (/^0[xX][0-9a-fA-F]+$/.test(s)) bits = BigInt(s);
    else if (/^0[bB][01]+$/.test(s)) bits = BigInt(s);
    else if (/^\d+$/.test(s)) bits = BigInt(s);
    else throw new Error('位模式需为 0x… / 0b… / 十进制整数');
    bits &= (1n << BigInt(total)) - 1n;
    return describe(bits, f);
  }

  return {
    FORMATS: FORMATS,
    formats: Object.keys(FORMATS).map(function (k) { return FORMATS[k]; }),
    encode: encode,
    decodeBits: decodeBits,
    totalBits: function (key) { return totalBits(formatOf(key)); }
  };
})();
