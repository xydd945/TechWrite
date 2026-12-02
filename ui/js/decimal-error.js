/* TechWriter — 十进制 ↔ 二进制转换误差（纯函数）。
 *
 * 输入十进制文本与「实际落到的二进制值」的精确有理数表示，返回：
 *   diff()：输入与实际值之间的有理数差（实际值 − 输入值）；
 *   formatSigned()：带符号的十进制误差（科学计数/定点自适应）；
 *   scale()：有理数乘 2^k，用于把误差换算成 LSB / ULP。
 * 全部用 BigInt，避免 Number 二次舍入把浮点误差吃掉。
 */
window.SF = window.SF || {};
window.SF.decimalError = (function () {
  'use strict';

  /* 返回 { num, den }（可带符号）或 null（不是十进制数 / 指数过大）。 */
  function parse(text) {
    var s = String(text == null ? '' : text).trim();
    var m = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(s);
    if (!m) return null;
    var intPart = m[2] || '';
    var fracPart = m[3] || '';
    if (!intPart && !fracPart) return null;
    var digits = (intPart + fracPart).replace(/^0+(?=\d)/, '');
    if (digits.length > 400) return null;
    var sign = m[1] === '-' ? -1 : 1;
    var num = BigInt(digits || '0');
    var den = 1n;
    var exp10 = (parseInt(m[4] || '0', 10) || 0) - fracPart.length;
    if (exp10 > 500 || exp10 < -500) return null;
    if (exp10 >= 0) num *= 10n ** BigInt(exp10);
    else den = 10n ** BigInt(-exp10);
    return { num: BigInt(sign) * num, den: den };
  }

  function norm(num, den) {
    if (den < 0n) return { num: -num, den: -den };
    return { num: num, den: den };
  }

  /* 实际值（repNum/repDen）与输入十进制文本的差。 */
  function diff(inputText, repNum, repDen) {
    var input = parse(inputText);
    if (!input) return null;
    return norm(repNum * input.den - input.num * repDen, repDen * input.den);
  }

  function multiplyPow2(value, k) {
    if (k === 0) return norm(value.num, value.den);
    if (k > 0) return norm(value.num << BigInt(k), value.den);
    return norm(value.num, value.den << BigInt(-k));
  }

  function digitsOf(value) {
    return String(value < 0n ? -value : value).length;
  }
  function cmpMagnitude(num, den) {
    return num < den ? -1 : (num > den ? 1 : 0);
  }
  function roundDiv(n, d) {
    var q = n / d;
    var r = n % d;
    if (r * 2n >= d) q += 1n;
    return q;
  }

  /* 把有理数格式化成最多 sig 位有效数字的十进制串（负数带 '-'）。 */
  function format(num, den, sig) {
    if (den === 0n) return '—';
    var value = norm(num, den);
    if (value.num === 0n) return '0';
    sig = Math.max(1, Math.min(15, sig || 6));
    var neg = value.num < 0n;
    var abs = neg ? -value.num : value.num;
    var negDen = false;
    var denAbs = value.den;
    if (denAbs < 0n) { denAbs = -denAbs; negDen = true; }
    if (negDen) neg = !neg;

    /* 找到十进制科学计数指数 e：10^e <= abs/denAbs < 10^(e+1)。 */
    var e = digitsOf(abs) - digitsOf(denAbs);
    while (true) {
      var lhs = abs;
      var rhs = denAbs;
      if (e >= 0) rhs = denAbs * 10n ** BigInt(e);
      else lhs = abs * 10n ** BigInt(-e);
      if (cmpMagnitude(lhs, rhs) < 0) e -= 1;
      else break;
    }
    /* 取 sig 位有效数字（四舍五入，只在展示层）。 */
    var shift = sig - 1 - e;
    var q;
    if (shift >= 0) q = roundDiv(abs * 10n ** BigInt(shift), denAbs);
    else q = roundDiv(abs, denAbs * 10n ** BigInt(-shift));
    var s = q.toString();
    if (s.length > sig) {
      s = s.slice(0, sig);
      e += 1;
    }
    while (s.length < sig) s += '0';
    var mant = s.charAt(0) + (s.length > 1 ? '.' + s.slice(1) : '');
    mant = mant.replace(/0+$/, '').replace(/\.$/, '');

    var out;
    if (e >= -4 && e < sig) {
      var digits = s;
      if (e >= 0) {
        var integer = digits.slice(0, e + 1);
        var frac = digits.slice(e + 1);
        while (integer.length < e + 1) integer += '0';
        out = integer + (frac ? '.' + frac : '');
      } else {
        out = '0.' + '0'.repeat(-e - 1) + digits;
      }
      if (out.indexOf('.') >= 0) out = out.replace(/0+$/, '').replace(/\.$/, '');
      if (!out || out === '-') out = '0';
    } else {
      out = mant + 'e' + (e >= 0 ? '+' : '') + e;
    }
    return (neg && out !== '0' ? '-' : '') + out;
  }

  function formatSigned(num, den, sig) {
    if (num === 0n) return '0';
    var text = format(num, den, sig);
    if (text.charAt(0) !== '-') return '+' + text;
    return text;
  }

  return {
    parse: parse,
    diff: diff,
    format: format,
    formatSigned: formatSigned,
    scale: multiplyPow2
  };
})();
