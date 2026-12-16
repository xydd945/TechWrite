/* TechWriter · SystemVerilog「real 消解」预处理器
 *
 * Yosys（0.71 / 0.9 系）不认三样常写的东西：
 *
 *   real'(x)          → 语法错误 `unexpected TOK_REAL`
 *   real 变量声明      → 同上
 *   $ceil(real 参数)   → `Non-constant range in declaration`（它其实算不了实数常量）
 *
 * 这三样在 ECSS / 航天类的参数化 RTL 里到处都是：宽度按 $ceil(f * t) 算、
 * 周期按 real 常数给定、算式里再套一层 real'(…)。把 C++ 改掉得重编 75 MB 的
 * wasm，不现实；所以在这里先做一遍**源码级消解**，只动这几类写法，其余原样交给
 * Yosys —— 折出来的每个值都记一条 note，面板日志里能看到「把哪句算成了什么」。
 *
 * 只折**常量**：参数表（parameter/localparam）+ 字面量算得出来的才动；
 * 带信号名的表达式一律不碰（那是仿真语义，硬件里本来也没有实数）。
 */
'use strict';

/* 可折叠的系统函数：实数→整数，或纯数值运算。$clog2 交给 Yosys 自己（它支持），
 * 放进来只是因为参数表里常和 $ceil 混着写，顺手一起算。 */
var FOLD_FN = {
  $ceil: Math.ceil,
  $floor: Math.floor,
  $round: Math.round,
  $rtoi: function (v) { return v < 0 ? Math.ceil(v) : Math.floor(v); },
  $itor: function (v) { return v; },
  $pow: Math.pow,
  $sqrt: Math.sqrt,
  $abs: Math.abs,
  $ln: Math.log,
  $log10: Math.log10 || function (v) { return Math.log(v) / Math.LN10; },
  $exp: Math.exp,
  $min: Math.min,
  $max: Math.max,
  $clog2: function (v) { return v <= 1 ? 0 : Math.ceil(Math.log2(v)); }
};

/* 整数型转换：直接去掉这层壳。Yosys 自己就支持 int'(…)，去掉也不影响语义。 */
var INT_CAST = ['int', 'integer', 'longint', 'shortint', 'byte', 'bit', 'logic', 'signed', 'unsigned'];

function NotConst(reason) { this.reason = reason || '非常量'; }

/* ── 词法 ─────────────────────────────────────────────────────────── */

var NUM_RE = /^(?:\d[\d_]*\.[\d_]*|\.[\d_]+)(?:[eE][+-]?\d+)?|^\d[\d_]*(?:[eE][+-]?\d+)?|^\d*'[sS]?[bodhBODH][0-9a-fA-F_xXzZ?]+/;

function numValue(tok) {
  var t = String(tok).replace(/_/g, '');
  var m = /^(\d*)'([sS]?)([bodhBODH])([0-9a-fA-FxXzZ?]+)$/.exec(t);
  if (m) {
    var digits = m[4];
    if (/[xXzZ?]/.test(digits)) throw new NotConst('含 x/z 的数字');
    var base = { b: 2, o: 8, d: 10, h: 16 }[m[3].toLowerCase()];
    var v = parseInt(digits, base);
    /* 带位宽的 based 字面量按无符号解释，够参数表用 */
    if (isNaN(v)) throw new NotConst('based 数字解析失败');
    return { value: v, real: false };
  }
  if (/[.eE]/.test(t)) return { value: parseFloat(t), real: true };
  var n = parseInt(t, 10);
  if (isNaN(n)) throw new NotConst('数字解析失败');
  return { value: n, real: false };
}

/* ── 表达式求值（只认常量） ───────────────────────────────────────── */

function makeEvaluator(table) {
  var pos = 0;
  var src = '';

  function skip() { while (pos < src.length && /\s/.test(src[pos])) pos += 1; }
  function peek() { skip(); return src[pos]; }

  function eat(ch) {
    skip();
    if (src[pos] !== ch) return false;
    pos += 1;
    return true;
  }

  function atom() {
    skip();
    if (pos >= src.length) throw new NotConst('表达式不完整');
    var ch = src[pos];

    if (ch === '(') {
      pos += 1;
      var v = expr();
      if (!eat(')')) throw new NotConst('括号没闭合');
      return v;
    }

    if (ch === '$') {
      var m = /^\$[A-Za-z_]\w*/.exec(src.slice(pos));
      if (!m) throw new NotConst('认不出 $ 开头的名字');
      var name = m[0];
      var fn = FOLD_FN[name];
      if (!fn) throw new NotConst('不支持折叠 ' + name);
      pos += name.length;
      if (!eat('(')) throw new NotConst(name + ' 没有参数');
      var args = [];
      if (peek() !== ')') {
        args.push(expr());
        while (eat(',')) args.push(expr());
      }
      if (!eat(')')) throw new NotConst(name + ' 括号没闭合');
      return { value: fn.apply(null, args.map(function (a) { return a.value; })), real: false };
    }

    var num = NUM_RE.exec(src.slice(pos));
    if (num) {
      pos += num[0].length;
      return numValue(num[0]);
    }

    var id = /^[A-Za-z_]\w*/.exec(src.slice(pos));
    if (id) {
      pos += id[0].length;
      var key = id[0];
      if (!Object.prototype.hasOwnProperty.call(table, key)) throw new NotConst('未知标识符 ' + key);
      return { value: table[key], real: false };
    }

    throw new NotConst('认不出的字符 ' + ch);
  }

  function unary() {
    skip();
    if (eat('-')) return { value: -unary().value, real: true };
    if (eat('+')) return unary();
    return atom();
  }

  function power() {
    var base = unary();
    skip();
    if (src.slice(pos, pos + 2) === '**') {
      pos += 2;
      return { value: Math.pow(base.value, power().value), real: false };
    }
    return base;
  }

  function term() {
    var v = power();
    for (;;) {
      skip();
      var c = src[pos];
      if (c !== '*' && c !== '/' && c !== '%') return v;
      pos += 1;
      var r = power().value;
      if ((c === '/' || c === '%') && r === 0) throw new NotConst('除零');
      if (c === '*') v = { value: v.value * r, real: false };
      else if (c === '/') v = { value: v.value / r, real: false };
      else v = { value: v.value % r, real: false };
    }
  }

  function expr() {
    var v = term();
    for (;;) {
      skip();
      var c = src[pos];
      if (c !== '+' && c !== '-') return v;
      pos += 1;
      var r = term().value;
      v = { value: c === '+' ? v.value + r : v.value - r, real: false };
    }
  }

  return function evaluate(text) {
    src = String(text);
    pos = 0;
    var v = expr();
    skip();
    if (pos < src.length) throw new NotConst('表达式尾部还有内容：' + src.slice(pos));
    return v;
  };
}

/* ── 参数表：parameter/localparam NAME = 常量 ──────────────────────── */

/* 一条 parameter/localparam 里可能有好几个声明（`parameter real C = .5, T = 1e-9`），
 * 按顶层逗号切开，每个分别登记。 */
function splitDecls(body) {
  var out = [];
  var depth = 0;
  var cur = '';
  for (var i = 0; i < body.length; i += 1) {
    var c = body[i];
    if (c === '(' || c === '[' || c === '{') depth += 1;
    else if (c === ')' || c === ']' || c === '}') depth -= 1;
    if (c === ',' && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) out.push(cur);
  return out.map(function (x) { return x.trim(); }).filter(Boolean);
}

function paramTable(source) {
  var table = Object.create(null);
  var decls = [];
  var re = /\b(?:localparam|parameter)\s+/g;
  var m;
  while ((m = re.exec(source))) {
    /* 参数表可能写在 #( … ) 里：一路读到深度归零的 ')' 或语句结束的 ';' */
    var start = m.index + m[0].length;
    var depth = 0;
    var end = start;
    for (; end < source.length; end += 1) {
      var ch = source[end];
      if (ch === '(' || ch === '[' || ch === '{') depth += 1;
      else if (ch === ')') { if (depth === 0) break; depth -= 1; }
      else if (ch === ';' && depth === 0) break;
      else if (ch === ']' || ch === '}') depth -= 1;
    }
    m = [m[0], source.slice(start, end)];
    re.lastIndex = Math.max(re.lastIndex, end);
    splitDecls(m[1]).forEach(function (d) {
      var dm = /^(?:(?:parameter|localparam)\s+)?(?:(?:integer|int|real|realtime|signed|unsigned|shortint|longint|byte|time|logic|bit)\s+)*([A-Za-z_]\w*)\s*=\s*([\s\S]+)$/.exec(d);
      if (dm) decls.push({ name: dm[1], expr: dm[2].trim() });
    });
  }
  /* 反复扫到不动为止：后面的参数可以用前面的参数 */
  var changed = true;
  while (changed) {
    changed = false;
    for (var i = 0; i < decls.length; i += 1) {
      if (decls[i].name in table) continue;
      try {
        var v = makeEvaluator(table)(decls[i].expr);
        table[decls[i].name] = v.value;
        changed = true;
      } catch (e) { /* 还依赖没算出来的参数，下一轮再说 */ }
    }
  }
  return table;
}

/* ── 改写 ─────────────────────────────────────────────────────────── */

function fmt(v) {
  if (!isFinite(v)) return null;
  if (Math.abs(v - Math.round(v)) < 1e-9) return String(Math.round(v));
  return String(v);
}

/* 从 open 位置（指向 '('）找出配对的 ')'，跳过字符串与注释 */
function matchParen(text, open) {
  var depth = 0;
  for (var i = open; i < text.length; i += 1) {
    var c = text[i];
    if (c === '"') {
      i += 1;
      while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
      continue;
    }
    if (c === '/' && text[i + 1] === '/') { i = text.indexOf('\n', i); if (i < 0) return -1; continue; }
    if (c === '/' && text[i + 1] === '*') { i = text.indexOf('*/', i); if (i < 0) return -1; i += 1; continue; }
    if (c === '(') depth += 1;
    else if (c === ')') { depth -= 1; if (depth === 0) return i; }
  }
  return -1;
}

/* 注释与字符串要跳过，别把里面的字改掉 */
function maskNonCode(text) {
  var out = text.split('');
  var i = 0;
  while (i < text.length) {
    if (text[i] === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') { out[i] = ' '; i += 1; }
      continue;
    }
    if (text[i] === '/' && text[i + 1] === '*') {
      out[i] = ' '; out[i + 1] = ' ';
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) { out[i] = ' '; i += 1; }
      if (i + 1 < text.length) { out[i] = ' '; out[i + 1] = ' '; i += 2; }
      continue;
    }
    if (text[i] === '"') {
      out[i] = ' ';
      i += 1;
      while (i < text.length && text[i] !== '"') { out[i] = ' '; i += text[i] === '\\' ? 2 : 1; }
      if (i < text.length) out[i] = ' ';
      i += 1;
      continue;
    }
    i += 1;
  }
  return out.join('');
}

export function preprocessSource(source, opts) {
  var text = String(source == null ? '' : source);
  var notes = [];
  var table = paramTable(text);
  var evalConst = makeEvaluator(table);

  /* ① real 声明 → integer（硬件的「实数」只能落在整数寄存器里） */
  var masked = maskNonCode(text);
  var declRe = /(^|[;\n({])([ \t]*)real\s+([^;\n]+);/g;
  var replacements = [];
  var m;
  while ((m = declRe.exec(masked))) {
    var body = text.substr(m.index + m[0].length - m[3].length - 1, m[3].length);
    var converted = splitDecls(body).map(function (d) {
      var dm = /^([A-Za-z_]\w*)(\s*=\s*[\s\S]+)?$/.exec(d.trim());
      if (!dm) return d.trim();
      if (!dm[2]) return dm[1];
      var val = dm[2].replace(/^\s*=\s*/, '');
      try {
        var v = evalConst(val).value;
        /* integer 变量收到 real 初值时按四舍五入落地（SV 语义） */
        var iv = Math.round(v);
        return dm[1] + (isFinite(iv) ? ' = ' + iv : dm[2]);
      } catch (e) {
        return dm[1] + dm[2];
      }
    }).join(', ');
    replacements.push({ start: m.index + m[1].length, end: m.index + m[0].length, text: m[2] + 'integer ' + converted + ';' });
    notes.push('real 声明改成 integer：' + m[3].trim().split(',')[0]);
  }
  replacements.sort(function (a, b) { return b.start - a.start; });
  replacements.forEach(function (r) { text = text.slice(0, r.start) + r.text + text.slice(r.end); });

  /* ② real'(x) → (x)：这个转换在 RTL 里没有意义，Yosys 却直接当成语法错 */
  masked = maskNonCode(text);
  var castRe = /\breal\s*'\s*\(/g;
  var spans = [];
  while ((m = castRe.exec(masked))) {
    var open = m.index + m[0].length - 1;
    var close = matchParen(masked, open);
    if (close < 0) continue;
    spans.push({ start: m.index, end: close + 1, inner: text.slice(open + 1, close) });
  }
  spans.sort(function (a, b) { return b.start - a.start; });
  spans.forEach(function (s) {
    text = text.slice(0, s.start) + '(' + s.inner + ')' + text.slice(s.end);
    notes.push("real'(…) 去掉转换");
  });

  /* ③ 整数型转换：Yosys 支持，但不支持嵌在 real 里的写法；统一拍平成括号 */
  INT_CAST.forEach(function (t) {
    var re = new RegExp('\\b' + t + "\\s*'\\s*\\(", 'g');
    for (;;) {
      var mk = re.exec(maskNonCode(text));
      if (!mk) break;
      var o = mk.index + mk[0].length - 1;
      var c = matchParen(maskNonCode(text), o);
      if (c < 0) break;
      var inner = text.slice(o + 1, c);
      /* 只有能证明是常量时才删壳：int'(sig) 也支持，留着更保险 */
      text = text.slice(0, mk.index) + (t === 'int' || t === 'integer' ? text.slice(mk.index, c + 1) : '(' + inner + ')') + text.slice(c + 1);
      if (t === 'int' || t === 'integer') break;
      notes.push(t + "'(…) 去掉转换");
    }
  });

  /* ④ $ceil/$floor/… 常量折叠（含参数表里的值） */
  for (;;) {
    var mask2 = maskNonCode(text);
    var fnRe = /\$(?:ceil|floor|round|rtoi|itor|pow|sqrt|abs|ln|log10|exp|min|max|clog2)\s*\(/g;
    var hit = null;
    var mm;
    while ((mm = fnRe.exec(mask2))) {
      var oo = mm.index + mm[0].length - 1;
      var cc = matchParen(mask2, oo);
      if (cc < 0) continue;
      try {
        var vv = evalConst(text.slice(mm.index, cc + 1));
        hit = { start: mm.index, end: cc + 1, value: fmt(vv.value), call: text.slice(mm.index, cc + 1) };
        break;
      } catch (e) {
        /* 非常量：可能是信号，留给 Yosys */
        continue;
      }
    }
    if (!hit || hit.value === null) break;
    text = text.slice(0, hit.start) + hit.value + text.slice(hit.end);
    notes.push(hit.call + ' = ' + hit.value);
  }

  return { text: text, notes: notes, changed: text !== String(source == null ? '' : source) };
}

export { paramTable, makeEvaluator };

/* ── SV package 诊断（1.44.0 D.1-C） ─────────────────────────────────────
 * 当前 Yosys 前端不认 SystemVerilog 的 `package …; endpackage`，遇到时只会
 * 抛出与真实原因无关的语法错。这里只做一件事：把「行首是 package 声明」的
 * 源文件找出来，让综合 Worker 能把原因写进错误信息与日志。
 * 注释、字符串里的同名文本要先遮掉；`endpackage`、`module package_foo`
 * 这类行不算。 */
export function findSvPackages(sources) {
  var out = [];
  if (!Array.isArray(sources)) return out;
  var pkgRe = /^\s*package\s+(?:automatic\s+)?[A-Za-z_][A-Za-z0-9_$]*\s*;\s*$/;
  /* 行号要按源文件数：maskNonCode 会把块注释里的 '\n' 也涂成空格（preprocessSource
   * 依赖这一行为，不能动它），所以这里只在遮蔽结果上把原文本的 '\n' 放回原位，
   * 保证 split('\n') 与源文件行一一对应（1.44.0 QF-01 修复）。 */
  function maskKeepingLines(text) {
    var masked = maskNonCode(text);
    var chars = masked.split('');
    for (var k = 0; k < text.length; k += 1) {
      if (text[k] === '\n') chars[k] = '\n';
    }
    return chars.join('');
  }
  sources.forEach(function (src, i) {
    if (!src) return;
    var rel = String(src.rel || src.name || ('source' + i)).replace(/\\/g, '/').replace(/^\/+/, '');
    var lines = maskKeepingLines(String(src.text == null ? '' : src.text)).split('\n');
    for (var n = 0; n < lines.length; n += 1) {
      if (pkgRe.test(lines[n])) out.push({ rel: rel, line: n + 1 });
    }
  });
  return out;
}

export function svPackageHint(packages) {
  var list = Array.isArray(packages) ? packages : [];
  if (!list.length) return '';
  var shown = list.slice(0, 5).map(function (p) {
    return p.rel + ' 第 ' + p.line + ' 行';
  }).join('、');
  if (list.length > 5) shown += ' 等 ' + list.length + ' 处';
  return 'SystemVerilog package 未被当前 Yosys 前端接受：' + shown +
    '（请从 HDL 工程移出' + (list.length > 1 ? '这些文件' : '该文件') + '后重试）';
}
