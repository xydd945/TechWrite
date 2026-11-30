/* 标题编号的纯计算：按层级路径生成编号文本。
   编号不进入正文 DOM（只写 data-sf-heading-no 属性，由 CSS ::before 显示），
   这样回车分裂、选择、复制、输入都不会碰到编号。

   compute(entries, style, skipH1)：
     entries = [{ level, appendix, empty }]
       - appendix：标题文字是「附录 A」时由调用方给出的字母；
       - empty：标题没有任何可见文字/嵌入内容（占位空标题）——不编号也不占号，
         否则一条临时空标题会把后续标题全部顶后一位。
     返回与 entries 等长的编号字符串数组；'' 表示该标题不显示编号。 */
window.SF = window.SF || {};
window.SF.headingNumber = (function () {
  'use strict';

  var CN_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];

  function romanNumber(value) {
    var n = Math.floor(value || 0);
    if (n <= 0) return 'I';
    if (n > 3999) return String(n);
    var pairs = [
      [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'],
      [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'],
      [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']
    ];
    var out = '';
    pairs.forEach(function (pair) {
      while (n >= pair[0]) { out += pair[1]; n -= pair[0]; }
    });
    return out;
  }

  function chineseNumber(value) {
    var n = Math.floor(value || 0);
    if (n <= 0) return '零';
    if (n < 10) return CN_DIGITS[n];
    if (n < 20) return '十' + (n % 10 ? CN_DIGITS[n % 10] : '');
    if (n < 100) return CN_DIGITS[Math.floor(n / 10)] + '十' + (n % 10 ? CN_DIGITS[n % 10] : '');
    return String(n);
  }

  function alphaNumber(value) {
    var n = Math.floor(value || 1);
    var out = '';
    while (n > 0) {
      var r = (n - 1) % 26;
      out = String.fromCharCode(65 + r) + out;
      n = Math.floor((n - 1) / 26);
    }
    return out || 'A';
  }

  function format(style, path) {
    if (style === 'decimal') return path.join('.');
    if (style === 'decimal-dot') return path.join('.') + '.';
    if (style === 'chinese') {
      return path.map(function (n, i) {
        if (i === 0) return chineseNumber(n) + '、';
        if (i === 1) return '（' + chineseNumber(n) + '）';
        if (i === 2) return n + '.';
        return '（' + n + '）';
      }).join('');
    }
    if (style === 'roman') {
      return path.map(function (n, i) {
        if (i === 0) return romanNumber(n) + '.';
        if (i === 1) return alphaNumber(n) + '.';
        return n + '.';
      }).join('');
    }
    return path.join('.');
  }

  /* 标题装饰指纹：标签 + 当前编号 + 是否有正文。
     空标题没有编号（不占号），一旦输入文字指纹就会从 …E 变成 …T，
     渲染层据此触发一次重编号，编号才会出现；删空后又变回 …E 并撤掉编号。 */
  function decorKey(tag, number, hasText) {
    return String(tag) + (number ? '#' + number : '') + (hasText ? 'T' : 'E');
  }

  function compute(entries, style, skipH1) {    var list = entries || [];
    var stack = [];
    var topCount = 0;
    var out = [];
    list.forEach(function (entry) {
      var level = entry.level || 1;
      if (skipH1 && level === 1) { out.push(''); return; }
      if (entry.empty) { out.push(''); return; }
      var appendix = entry.appendix || '';
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      var current;
      if (!stack.length) {
        if (appendix) current = appendix;
        else { topCount += 1; current = topCount; }
      } else {
        var parent = stack[stack.length - 1];
        parent.children += 1;
        current = parent.children;
      }
      var path = stack.map(function (item) { return item.count; });
      path.push(current);
      var numberText = format(style, path);
      if (style !== 'chinese') numberText += ' ';
      /* 附录标题本身已经含“附录 A”，不再重复插一个 A。 */
      if (appendix && level === 2 && !stack.length) numberText = '';
      out.push(numberText);
      stack.push({ level: level, count: current, children: 0 });
    });
    return out;
  }

  return {
    compute: compute,
    decorKey: decorKey,
    format: format,
    roman: romanNumber,
    chinese: chineseNumber,
    alpha: alphaNumber
  };
})();
