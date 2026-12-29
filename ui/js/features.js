/* Only bundle-local, fixed libraries. A failed load is retryable and shared callers
   await the same operation. Dynamic script tags with async=false retain dependency order. */
window.SF = window.SF || {};
window.SF.features = (function () {
  'use strict';
  var libraries = JSON.parse(document.getElementById('dw-libraries').textContent);
  var pending = new Map();
  function loadAsset(url) {
    if (!/^vendor\/[a-z0-9_./-]+\.js$/i.test(url) || url.indexOf('..') >= 0) {
      return Promise.reject(new Error('无效的本地库'));
    }
    if (pending.has(url)) return pending.get(url);
    var promise = new Promise(function (resolve, reject) {
      var tag = document.createElement('script');
      tag.async = false;
      tag.src = url;
      tag.onload = function () { resolve(); };
      tag.onerror = function () {
        tag.remove();
        pending.delete(url);
        reject(new Error('无法加载 ' + url));
      };
      document.head.appendChild(tag);
    });
    pending.set(url, promise);
    return promise;
  }
  function load(name) {
    if (!Object.prototype.hasOwnProperty.call(libraries, name)) return Promise.reject(new Error('未知模块'));
    const cold=libraries[name].some(url=>!pending.has(url));
    const result=Promise.all(libraries[name].map(function (url, i) {
      var task = loadAsset(url);
      // The core terminal can run even if an optional renderer is unavailable.
      return name === 'terminal' && i > 0 ? task.catch(function (err) { console.warn(err.message); }) : task;
    }));
    if(cold&&window.SF.jobs?.track){
      const label={source:'源码编辑器',codeLanguages:'语言支持',cite:'参考文献',graph:'知识图谱',
        wave:'波形工具',mermaid:'流程图',terminal:'终端'}[name]||name;
      window.SF.jobs.track(result,{title:'加载组件',file:label,independent:true,foreground:false});
    }
    return result;
  }
  function diagrams(source) {
    var tasks = [];
    if (!window.mermaid && /(?:`{3,}|~{3,}|language-)[ \t]*mermaid\b/i.test(source)) tasks.push(load('mermaid'));
    if (!window.WaveDrom && /(?:`{3,}|~{3,}|language-)[ \t]*(?:wavedrom|wavejson)\b/i.test(source)) tasks.push(load('wave'));
    return tasks.length ? Promise.all(tasks).catch(function (err) {
      if (SF.toast) SF.toast(err.message + '，保留图表源码');
    }) : null;
  }
  return {load: load, diagrams: diagrams};
})();
