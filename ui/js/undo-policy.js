/* Ctrl+Z 归属策略：应用撤销栈（Markdown/标注/图谱快照）与浏览器原生撤销的分工。
   纯函数实现，便于 Node 回归测试；app.js 只负责提供状态并执行动作。

   背景：应用命令（插入图表、改锚点、删图谱节点等）会把“改动前快照”压栈；文字输入
   走浏览器原生撤销。过去只要焦点不在文本里就优先应用撤销，导致“先输入、再点一下
   工具栏/侧栏、按 Ctrl+Z”会直接回退到很早的应用快照，丢掉中间输入的全部内容。
   现在只有“刚执行过应用命令（armed=true）”时才允许应用撤销。 */
window.SF = window.SF || {};
window.SF.undoPolicy = (function () {
  'use strict';

  /* 返回值：
     - 'native'：不拦截，交给浏览器原生撤销；
     - 'app'：拦截并执行应用级撤销；
     - 'skip'：栈顶是与当前状态相同的空记录，弹出后同样交给原生撤销。 */
  function decide(ctx) {
    var stack = (ctx && ctx.stack) || [];
    if (!stack.length) return 'native';
    if (!ctx.currentPath) return 'native';
    /* 没有刚发生过的应用命令（例如之后输入过文字，或只是点了别的面板）：
       应用快照比当前内容旧，回退它会吞掉输入，必须让原生撤销处理。 */
    if (!ctx.armed) return 'native';
    var top = stack[stack.length - 1];
    if (top.path && top.path !== ctx.currentPath) return 'native';
    if (typeof ctx.sameAsTop === 'function' && ctx.sameAsTop(top)) return 'skip';
    return 'app';
  }

  /* 连续弹出“与当前状态相同”的空记录（侧栏 pointerdown 等会留下这种记录）。
     返回弹出的条数；调用方据此决定是否把这次按键交还原生撤销。 */
  function dropNoopEntries(stack, sameAsTop) {
    var dropped = 0;
    while (stack.length && sameAsTop(stack[stack.length - 1])) {
      stack.pop();
      dropped += 1;
    }
    return dropped;
  }

  return {
    decide: decide,
    dropNoopEntries: dropNoopEntries
  };
})();
