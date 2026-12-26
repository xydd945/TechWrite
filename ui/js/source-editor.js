/* A single source surface for commands, paste, context menus and find/replace.
   The textarea stays usable in the browser demo and when the local bundle fails to load. */
window.SF = window.SF || {};
window.SF.sourceEditor = (function () {
  'use strict';
  function create(native, options = {}) {
    if (!native || !SF.features || !window.ResizeObserver || !window.Range ||
        !Range.prototype.getClientRects) return native;
    var host = document.createElement('div');
    var editor, loading, failed;
    native.parentNode.insertBefore(host, native);
    host.id = native.id;
    host.className = 'source-host';
    native.id = host.id + '-native';
    host.appendChild(native);
    var scrollNode = function () { return editor ? editor.scroll : native; };
    function onScroll() { host.dispatchEvent(new Event('scroll')); }
    function onInput(from) {
      host.dispatchEvent(options.code ? new CustomEvent('input',{bubbles:true,detail:{from:from}}) :
        new Event('input',{bubbles:true}));
    }
    function onSelect() { host.dispatchEvent(new Event('select')); }
    native.addEventListener('scroll',onScroll,{passive:true});
    host.addEventListener('focusout',function (event) {
      if (!host.contains(event.relatedTarget)) host.dispatchEvent(new Event('blur'));
    });
    function select(a,b,dir) {
      if (editor) editor.range(a,b,dir);
      else native.setSelectionRange(a,b,dir);
    }
    Object.defineProperties(host,{
      value:{
        get:function () { return editor ? editor.value : native.value; },
        set:function (s) { if (editor) editor.value=s; else native.value=s; }
      },
      selectionStart:{
        get:function () { return editor ? editor.selection.from : native.selectionStart; },
        set:function (n) { select(n,Math.max(n,host.selectionEnd)); }
      },
      selectionEnd:{
        get:function () { return editor ? editor.selection.to : native.selectionEnd; },
        set:function (n) { select(Math.min(host.selectionStart,n),n); }
      },
      scrollTop:{
        get:function () { return scrollNode().scrollTop; },
        set:function (n) { scrollNode().scrollTop=n; }
      },
      scrollLeft:{
        get:function () { return scrollNode().scrollLeft; },
        set:function (n) { scrollNode().scrollLeft=n; }
      },
      scrollHeight:{get:function () { return scrollNode().scrollHeight; }},
      scrollWidth:{get:function () { return scrollNode().scrollWidth; }},
      editor:{get:function () { return editor; }}
    });
    host.focus = function (opts) { if (editor) editor.focus(); else native.focus(opts); };
    host.setSelectionRange = select;
    host.select = function () { select(0,host.value.length); };
    host.setRangeText = function (text,start,end,mode) {
      if (editor) editor.replace(text,start,end,mode);
      else native.setRangeText.apply(native,arguments);
    };
    host.prepare = async function () {
      if (editor || failed) return;
      if (!loading) loading = Promise.all([
        SF.features.load('source'),
        options.code && SF.features.load('codeLanguages')
      ]).then(function () {
        editor = window.DigWriterSource.mount(host,onInput,onSelect,options);
        editor.scroll.addEventListener('scroll',onScroll,{passive:true});
        host.closest('.source-wrap')?.classList.add('virtual-source');
        native.hidden = true;
        native.value = '';
      }).catch(function () {
        failed = true;
        if (SF.toast) SF.toast('源码增强组件暂不可用，已切换到基础编辑器');
      });
      await loading;
    };
    return host;
  }
  return {create:create};
})();
