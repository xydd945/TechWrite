/* TechWriter — FPGA 进制/位运算计算核心（纯函数，便于单测）。
 *
 * 支持：+ - * / % & | ^ ~ << >> >>>、括号、十进制、0x/0b/0o 与
 * Verilog 字面量（32'hDEAD_BEEF、'hFF、8'd10、8'b1010），8/16/32/64 位宽，
 * 无符号/有符号（补码）两种解释；所有中间值按位宽截断。
 * 不支持 x/z/? 位，遇到会给出明确错误。
 */
window.SF = window.SF || {};
window.SF.fpgaCalc = (function () {
  'use strict';

  var WIDTHS = [8, 16, 32, 64];

  function widthOf(value) {
    var n = Number(value);
    return WIDTHS.indexOf(n) >= 0 ? n : 32;
  }
  function maskOf(width) {
    return (1n << BigInt(width)) - 1n;
  }
  function toSigned(value, width) {
    var sign = 1n << BigInt(width - 1);
    return (value & sign) ? value - (1n << BigInt(width)) : value;
  }
  function digitsOf(value, radix, width) {
    var s = value.toString(radix).toUpperCase();
    var need = radix === 16 ? Math.ceil(width / 4) : (radix === 2 ? width : Math.ceil(width / 3));
    while (s.length < need) s = '0' + s;
    return s;
  }
  function group(s, size) {
    var out = [];
    for (var i = s.length; i > 0; i -= size) {
      out.unshift(s.slice(Math.max(0, i - size), i));
    }
    return out.join('_');
  }
  function hexString(value, width) {
    return group(digitsOf(value, 16, width), 4);
  }
  function binString(value, width) {
    return group(digitsOf(value, 2, width), 4);
  }
  function octString(value, width) {
    return group(digitsOf(value, 8, width), 3);
  }

  function parseDigits(digits, radix) {
    var s = String(digits).replace(/_/g, '');
    if (/[xXzZ?]/.test(s)) throw new Error('暂不支持 x/z/? 位');
    if (!s) throw new Error('字面量缺少数字');
    var value = 0n;
    var base = BigInt(radix);
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      var d = parseInt(ch, radix);
      if (!isFinite(d) || isNaN(d) || d < 0 || d >= radix) {
        throw new Error('无效字符 "' + ch + '"');
      }
      value = value * base + BigInt(d);
    }
    return value;
  }

  /* 把源串切成 token：num/op/paren，报错带位置。 */
  function tokenize(src) {
    var tokens = [];
    var i = 0;
    function push(type, value, text) {
      tokens.push({ type: type, value: value, text: text, at: i });
    }
    while (i < src.length) {
      var ch = src.charAt(i);
      if (/\s/.test(ch)) { i++; continue; }
      if (ch === '(' || ch === ')') { push('paren', ch, ch); i++; continue; }
      var rest = src.slice(i);
      var m;
      /* Verilog：可选位宽数字 + ' + 可选 s + 进制 + 数字 */
      m = /^(\d[\d_]*)?'([sS])?([hHdDbBoO])([0-9a-fA-F_xXzZ?]+)/.exec(rest);
      if (m) {
        var raw = m[0];
        var base = m[3].toLowerCase();
        var radix = base === 'h' ? 16 : base === 'b' ? 2 : base === 'o' ? 8 : 10;
        push('num', { value: parseDigits(m[4], radix), width: m[1] ? parseInt(m[1], 10) : 0 }, raw);
        i += raw.length;
        continue;
      }
      if ((m = /^0[xX][0-9a-fA-F_]+/.exec(rest))) {
        push('num', { value: parseDigits(m[0].slice(2), 16), width: 0 }, m[0]);
        i += m[0].length;
        continue;
      }
      if ((m = /^0[bB][01_]+/.exec(rest))) {
        push('num', { value: parseDigits(m[0].slice(2), 2), width: 0 }, m[0]);
        i += m[0].length;
        continue;
      }
      if ((m = /^0[oO][0-7_]+/.exec(rest))) {
        push('num', { value: parseDigits(m[0].slice(2), 8), width: 0 }, m[0]);
        i += m[0].length;
        continue;
      }
      if ((m = /^\d[\d_]*/.exec(rest))) {
        push('num', { value: parseDigits(m[0], 10), width: 0 }, m[0]);
        i += m[0].length;
        continue;
      }
      var ops = ['>>>', '>>', '<<', '&', '|', '^', '~', '+', '-', '*', '/', '%'];
      var matched = '';
      for (var k = 0; k < ops.length; k++) {
        if (rest.slice(0, ops[k].length) === ops[k]) { matched = ops[k]; break; }
      }
      if (matched) {
        push('op', matched, matched);
        i += matched.length;
        continue;
      }
      throw new Error('无法识别的字符 "' + ch + '"（位置 ' + (i + 1) + '）');
    }
    return tokens;
  }

  function evaluate(expr, options) {
    var width = widthOf(options && options.width);
    var signed = !!(options && options.signed);
    var mask = maskOf(width);
    var src = String(expr == null ? '' : expr);
    if (!src.trim()) throw new Error('请输入表达式');
    var tokens = tokenize(src);
    var pos = 0;

    function peek() { return tokens[pos] || null; }
    function eatOp(op) {
      var t = peek();
      if (t && t.type === 'op' && t.value === op) { pos++; return true; }
      return false;
    }
    function maskv(v) { return v & mask; }
    function operand(v) { return signed ? toSigned(maskv(v), width) : maskv(v); }
    function shifted(v, count, arithmetic) {
      if (count < 0n) throw new Error('移位次数不能为负');
      var n = count > 63n ? 64n : count;
      if (arithmetic) return maskv(operand(v) >> n);
      return maskv(maskv(v) >> n);
    }

    function parsePrimary() {
      var t = peek();
      if (!t) throw new Error('表达式不完整');
      if (t.type === 'num') {
        pos++;
        var v = t.value.value;
        if (t.value.width > 0) v = v & maskOf(t.value.width);
        return v;
      }
      if (t.type === 'paren' && t.value === '(') {
        pos++;
        var inner = parseOr();
        var close = peek();
        if (!close || close.type !== 'paren' || close.value !== ')') throw new Error('缺少右括号');
        pos++;
        return inner;
      }
      throw new Error('这里需要数字或左括号，实际是 "' + t.text + '"');
    }
    function parseUnary() {
      if (eatOp('~')) return maskv(~parseUnary());
      if (eatOp('-')) return maskv(-parseUnary());
      if (eatOp('+')) return parseUnary();
      return parsePrimary();
    }
    function parseMul() {
      var v = parseUnary();
      for (;;) {
        var t = peek();
        if (!t || t.type !== 'op' || ['*', '/', '%'].indexOf(t.value) < 0) break;
        pos++;
        var r = parseUnary();
        if (t.value === '*') v = maskv(v * r);
        else if (t.value === '/') {
          var a = operand(v), b = operand(r);
          if (b === 0n) throw new Error('除以零');
          v = maskv(a / b);
        } else {
          var a2 = operand(v), b2 = operand(r);
          if (b2 === 0n) throw new Error('对零取模');
          v = maskv(a2 % b2);
        }
      }
      return v;
    }
    function parseAdd() {
      var v = parseMul();
      for (;;) {
        var t = peek();
        if (!t || t.type !== 'op' || (t.value !== '+' && t.value !== '-')) break;
        pos++;
        var r = parseMul();
        v = maskv(t.value === '+' ? v + r : v - r);
      }
      return v;
    }
    function parseShift() {
      var v = parseAdd();
      for (;;) {
        var t = peek();
        if (!t || t.type !== 'op' || ['<<', '>>', '>>>'].indexOf(t.value) < 0) break;
        pos++;
        var r = parseAdd();
        if (t.value === '<<') v = maskv(v << (r > 63n ? 63n : r));
        else if (t.value === '>>>') v = shifted(v, r, false);
        else v = shifted(v, r, signed);
      }
      return v;
    }
    function parseBitAnd() {
      var v = parseShift();
      while (eatOp('&')) v = maskv(v & parseShift());
      return v;
    }
    function parseBitXor() {
      var v = parseBitAnd();
      while (eatOp('^')) v = maskv(v ^ parseBitAnd());
      return v;
    }
    function parseOr() {
      var v = parseBitXor();
      while (eatOp('|')) v = maskv(v | parseBitXor());
      return v;
    }

    var value = maskv(parseOr());
    if (pos < tokens.length) throw new Error('多余的字符 "' + tokens[pos].text + '"');

    var signedValue = toSigned(value, width);
    var hex = hexString(value, width);
    var bin = binString(value, width);
    var display = signed ? signedValue.toString() : value.toString();
    var bits = [];
    for (var b = width - 1; b >= 0; b--) {
      bits.push({ index: b, value: value & (1n << BigInt(b)) ? 1 : 0 });
    }
    return {
      width: width,
      signed: signed,
      value: value,
      signedValue: signedValue,
      dec: display,
      decUnsigned: value.toString(),
      hex: hex,
      bin: bin,
      oct: octString(value, width),
      hexLiteral: '0x' + hex.replace(/_/g, ''),
      binLiteral: '0b' + bin.replace(/_/g, ''),
      verilog: width + "'" + (signed ? 's' : '') + 'h' + hex.replace(/_/g, ''),
      cLiteral: '0x' + hex.replace(/_/g, '') + (width > 32 ? 'ULL' : 'U'),
      bits: bits
    };
  }

  return { evaluate: evaluate, widthOf: widthOf, WIDTHS: WIDTHS };
})();
