#!/usr/bin/env node
/* HDL 预处理器回归：real'() / real 变量 / $ceil(real 参数) 三种 Yosys 吃不下的写法
 *
 * 这些用例钉的是「折出来的值对不对」，不是「字符串变了没有」——所以每条都断言
 * 改写后的整句，而不是 contains 某个片段。末了再钉几条不改的：带信号的表达式、
 * 注释里的同名字样，都不许动。
 *
 * 用法：node tools/test-hdl-preprocess.js
 */
'use strict';

const path = require('path');
const assert = require('assert');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');
let pass = 0;
let fail = 0;

async function test(name, fn) {
  try {
    await fn();
    pass += 1;
    console.log('  ok   ' + name);
  } catch (e) {
    fail += 1;
    console.log('  FAIL ' + name);
    console.log('       ' + (e && e.message ? e.message : e));
  }
}

const CASES = {
  /* real 参数 + $ceil 算位宽：以前报 Non-constant range */
  'ceil 参数位宽': {
    src: 'module t #(parameter real F = 3.2) (input a, output [ $ceil(F)-1:0 ] y);\n  assign y = 0;\nendmodule\n',
    out: 'module t #(parameter real F = 3.2) (input a, output [ 4-1:0 ] y);\n  assign y = 0;\nendmodule\n'
  },
  /* 两个实参乘除后取整：$ceil(C * T * 1e9) = 1 */
  '参数相乘再取整': {
    src: 'module t #(parameter real C = 0.5, parameter real T = 1e-9) (output [7:0] y);\n  localparam integer K = $ceil(C * T * 1e9);\n  assign y = K;\nendmodule\n',
    out: 'module t #(parameter real C = 0.5, parameter real T = 1e-9) (output [7:0] y);\n  localparam integer K = 1;\n  assign y = K;\nendmodule\n'
  },
  /* $rtoi 是「向零截断」，不是四舍五入；$itor 是恒等。两者都容易被写成 Math.round */
  '$rtoi 向零截断': {
    src: 'module t(output [7:0] y);\n  localparam integer A = $rtoi(3.7);\n  localparam integer B = $rtoi(-3.7);\n  assign y = A + B;\nendmodule\n',
    out: 'module t(output [7:0] y);\n  localparam integer A = 3;\n  localparam integer B = -3;\n  assign y = A + B;\nendmodule\n'
  },
  /* 纯字面量的 $floor / $ceil */
  '字面量折叠': {
    src: 'module t(output [7:0] y);\n  localparam integer N = $floor(2.9) + $ceil(1.1);\n  assign y = N;\nendmodule\n',
    out: 'module t(output [7:0] y);\n  localparam integer N = 2 + 2;\n  assign y = N;\nendmodule\n'
  },
  /* real'() 直接去掉壳 */
  'real 转换': {
    src: 'module t(output [7:0] y);\n  localparam W = 4;\n  assign y = real\'(W);\nendmodule\n',
    out: 'module t(output [7:0] y);\n  localparam W = 4;\n  assign y = (W);\nendmodule\n'
  },
  /* 嵌套 real'( ) 也要能配对 */
  'real 转换嵌套': {
    src: 'module t(output [7:0] y);\n  localparam A = 2;\n  assign y = real\'((A + 1));\nendmodule\n',
    out: 'module t(output [7:0] y);\n  localparam A = 2;\n  assign y = ((A + 1));\nendmodule\n'
  },
  /* real 变量声明改成 integer，初值四舍五入 */
  'real 变量': {
    src: 'module t(input clk, output [7:0] y);\n  real r = 1.5, z;\n  always @(posedge clk) r <= z;\n  assign y = 0;\nendmodule\n',
    out: 'module t(input clk, output [7:0] y);\n  integer r = 2, z;\n  always @(posedge clk) r <= z;\n  assign y = 0;\nendmodule\n'
  },
  /* 参数依赖顺序：后面的参数用了前面的 */
  '参数依赖': {
    src: 'module t(output [7:0] y);\n  localparam B = 3;\n  localparam A = B * 2;\n  localparam integer W = $ceil(A / 2.0);\n  assign y = W;\nendmodule\n',
    out: 'module t(output [7:0] y);\n  localparam B = 3;\n  localparam A = B * 2;\n  localparam integer W = 3;\n  assign y = W;\nendmodule\n'
  },
  /* 带信号的表达式一律不动：那是仿真语义，硬件里没有实数 */
  '非常量不折': {
    src: 'module t(input [7:0] a, output [7:0] y);\n  assign y = $clog2(a);\nendmodule\n',
    out: 'module t(input [7:0] a, output [7:0] y);\n  assign y = $clog2(a);\nendmodule\n'
  },
  /* 注释与字符串里的同名字样不许改 */
  '注释与字符串不动': {
    src: '// real\'(x) 与 $ceil(1.5) 只是注释\nmodule t(output [7:0] y);\n  initial $display("$ceil(1.5)");\n  assign y = 0;\nendmodule\n',
    out: '// real\'(x) 与 $ceil(1.5) 只是注释\nmodule t(output [7:0] y);\n  initial $display("$ceil(1.5)");\n  assign y = 0;\nendmodule\n'
  },
  /* int'(sig) 是 Yosys 支持的写法，保留原样 */
  'int 转换保留': {
    src: 'module t(input [7:0] a, output [7:0] y);\n  assign y = int\'(a) + 1;\nendmodule\n',
    out: 'module t(input [7:0] a, output [7:0] y);\n  assign y = int\'(a) + 1;\nendmodule\n'
  }
};

(async function main() {
  const mod = await import(pathToFileURL(path.join(ROOT, 'ui/js/hdl-preprocess.js')).href);
  const { preprocessSource } = mod;

  for (const [name, c] of Object.entries(CASES)) {
    await test('改写：' + name, function () {
      const r = preprocessSource(c.src);
      assert.strictEqual(r.text, c.out, '改写结果不对：\n' + r.text);
    });
  }

  await test('notes：折了哪句就记哪句', function () {
    const r = preprocessSource(CASES['字面量折叠'].src);
    assert.strictEqual(r.notes.length, 2, 'notes 条数不对：' + JSON.stringify(r.notes));
    assert.ok(r.notes.indexOf('$floor(2.9) = 2') >= 0, 'notes 里没记 $floor：' + JSON.stringify(r.notes));
    assert.ok(r.notes.indexOf('$ceil(1.1) = 2') >= 0, 'notes 里没记 $ceil：' + JSON.stringify(r.notes));
  });

  await test('changed：没改的源码报 false（避免无谓地重写源文件）', function () {
    assert.strictEqual(preprocessSource('module t; endmodule\n').changed, false);
    assert.strictEqual(preprocessSource(CASES['real 转换'].src).changed, true);
  });

  await test('参数表：同一行多个参数、重复 parameter 关键字都能认', function () {
    const t = mod.paramTable('module t #(parameter real A = 2.5, parameter integer B = 3) ();endmodule');
    assert.strictEqual(t.A, 2.5, 'A 没算出来：' + JSON.stringify(t));
    assert.strictEqual(t.B, 3, 'B 没算出来：' + JSON.stringify(t));
  });

  await test('除零与 x/z 不折：交给 Yosys 报错，别在这里编造一个值', function () {
    const r = preprocessSource('module t(output [7:0] y);\n  localparam N = $ceil(1.0 / 0.0);\n  assign y = N;\nendmodule\n');
    assert.ok(r.text.indexOf('$ceil(1.0 / 0.0)') >= 0, '除零被折成了值：' + r.text);
  });

  console.log('\n通过 ' + pass + '，失败 ' + fail);
  process.exit(fail ? 1 : 0);
})();
