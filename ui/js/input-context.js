/* 输入上下文（v1.32.4）：全局键盘/快捷键必须先判断事件来自哪里。
 *
 * 背景：xterm 的输入是 document 上的普通 keydown（target 是 xterm 的隐藏 textarea），
 * 所有 document/window 级快捷键都会同时收到——例如计算器面板在 document 捕获阶段监听
 * Escape，用户在终端里按 Esc（或 shell 发出的控制键）会把计算器关掉；dock 的 Esc 还会
 * 退出最大化组。这是“终端输入影响其他面板”的结构性原因。
 *
 * 契约：任何「全局」快捷键（改界面/面板/弹窗，而不是输入文本）在入口先调用
 *   if (window.SF && SF.input && !SF.input.allowGlobal(event)) return;
 * 终端内的按键只由 xterm 与 terminal.js 自己处理。
 * 明确要作用于终端的快捷键（Ctrl+`、Ctrl+Shift+`）不经过本守卫，继续由 terminal.js 管理。
 */
window.SF = window.SF || {};

(function () {
  'use strict';

  var TERMINAL_SELECTOR = '#terminal-panel, .xterm, .xterm-helper-textarea, .xterm-screen, .xterm-rows';

  function closest(el, selector) {
    return el && el.closest ? el.closest(selector) : null;
  }

  /* 事件目标或当前焦点在终端里（xterm 的 textarea 可能不是 target，焦点才是）。 */
  function inTerminal(event) {
    if (event && closest(event.target, TERMINAL_SELECTOR)) return true;
    return !!closest(document.activeElement, TERMINAL_SELECTOR);
  }

  function inEditable(event) {
    var el = (event && event.target) || document.activeElement;
    if (!el) return false;
    var tag = el.tagName ? el.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
    if (el.isContentEditable) return true;
    return !!closest(el, '[contenteditable="true"]');
  }

  /* 终端里的按键一律不作为全局快捷键（终端的 Ctrl+C / Esc / 方向键都有自身语义）。 */
  function allowGlobal(event) {
    return !inTerminal(event) && !event?.target?.closest?.('#panel-options[open]');
  }

  /* 需要区分“正在输入”的全局快捷键（如单字母快捷键）：终端与可编辑控件里都不触发。 */
  function allowGlobalUnlessEditable(event) {
    return allowGlobal(event) && !inEditable(event);
  }

  window.SF.input = {
    inTerminal: inTerminal,
    inEditable: inEditable,
    allowGlobal: allowGlobal,
    allowGlobalUnlessEditable: allowGlobalUnlessEditable,
    TERMINAL_SELECTOR: TERMINAL_SELECTOR
  };
})();
