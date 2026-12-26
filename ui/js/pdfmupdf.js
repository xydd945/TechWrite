/* DigWriter — MuPDF (WASM) PDF 引擎适配层。
 *
 * 对外暴露 window.SF.pdfMuPdf.open({ url | data }) → 加载任务 { promise, destroy() }，
 * 解析后的文档对象模拟 pdfview.js 使用到的那部分 pdf.js API：
 *   doc.numPages / getPage(1-based) / getOutline() / getDestination(name) /
 *   getPageIndex(ref) / destroy()
 *   page.getViewport({scale}) / page.render({canvasContext, viewport, transform}) /
 *   page.getTextContent() / page.getAnnotations()
 *
 * 与 pdf.js 的坐标约定保持兼容：PDF 用户空间原点在左下角、y 向上；
 * MuPDF 的页面/链接/结构化文本坐标是左上角原点、y 向下，适配层负责翻转。
 * 渲染直接走 MuPDF 的 toPixmap → putImageData，省掉 pdf.js 的 worker/字体/CMap
 * 初始化与逐页 messaging，既快又能即时取消。
 */
(function () {
  'use strict';

  var inWorker = typeof window === 'undefined';
  var scope = inWorker ? self : window;
  var SF = scope.SF = scope.SF || {};
  var MUPDF_URL = 'vendor/mupdf/mupdf.js';
  var enginePromise = null;

  function cancelledError() {
    var err = new Error('Rendering cancelled');
    err.name = 'RenderingCancelledException';
    return err;
  }

  function transferModule() {
    return inWorker && /^https?:\/\/tauri\.localhost\//.test(location.href)
      ? import(new URL('engine-assets.js',location.href).href) : null;
  }

  function loadEngine() {
    if (!enginePromise) {
      var base = inWorker ? new URL('../', location.href) : document.baseURI;
      var url = new URL(MUPDF_URL, base).href;
      // The desktop can stream the bundled WASM into this worker without
      // holding up input on the other workbench panels.
      enginePromise = Promise.resolve(transferModule()).then(function () {return import(url);}).then(function (mod) {
        return mod.default || mod;
      }).catch(function (err) {
        enginePromise = null;
        throw err;
      });
    }
    return enginePromise;
  }

  async function fetchBytes(url, signal, path) {
    if (path && inWorker && /\.pdf$/i.test(path)) {
      var bridge=await transferModule();
      try {
        var data=bridge && await bridge.pdfBytes(path,signal);
        if (data) return data;
      } catch (error) {
        if (signal && signal.aborted) throw cancelledError();
        // Never follow an interrupted snapshot with an unversioned byte fetch.
        var failure=new Error(error.message || String(error));
        failure.name='PdfInputError';
        throw failure;
      }
    }
    if (typeof fetch !== 'function') {
      return Promise.reject(new Error('当前环境不支持 fetch'));
    }
    return fetch(url, {signal:signal}).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.arrayBuffer();
    });
  }

  function makeViewport(baseW, baseH, scale) {
    var s = scale > 0 ? scale : 1;
    return {
      width: baseW * s,
      height: baseH * s,
      scale: s,
      rotation: 0,
      rawDims: { pageWidth: baseW, pageHeight: baseH, pageX: 0, pageY: 0 },
      /* PDF 用户空间（y 向上）→ 视口坐标（y 向下，单位 px） */
      convertToViewportPoint: function (x, y) {
        return [x * s, (baseH - y) * s];
      },
      convertToPdfPoint: function (x, y) {
        return [x / s, baseH - y / s];
      },
      /* rect = [x0, y0, x1, y1]（PDF 用户空间）→ [vx0, vy0, vx1, vy1] */
      convertToViewportRectangle: function (rect) {
        return [rect[0] * s, (baseH - rect[1]) * s, rect[2] * s, (baseH - rect[3]) * s];
      },
      clone: function (opts) {
        var ns = opts && opts.scale != null ? opts.scale : s;
        if (opts && opts.rotation) { /* 旋转未使用 */ }
        return makeViewport(baseW, baseH, ns);
      }
    };
  }

  /* 把 MuPDF pixmap（DeviceRGB 不透明 RGB，或 RGBA）转成 ImageData：逐行打包规避 stride 差异。
     渲染统一走 alpha=false：alpha=true 时 MuPDF 在某些页面会在内容包围盒边缘留下
     一圈浅灰细线（透明组混合的接缝），不透明 RGB 再补 alpha=255 没有这个伪影。 */
  function pixmapToImageData(pix) {
    var w = pix.getWidth();
    var h = pix.getHeight();
    var stride = pix.getStride();
    var comps = pix.getNumberOfComponents();
    var pixels = pix.getPixels();
    if (comps === 4 && stride === w * 4 && pixels.length === w * h * 4) {
      return new ImageData(new Uint8ClampedArray(pixels), w, h);
    }
    var out = new Uint8ClampedArray(w * h * 4);
    if (comps === 3 && (stride === w * 3 || stride === w * 4)) {
      /* 不透明 RGB 快路径：按 32 位整数一次写一个像素（小端：AA BB GG RR）。 */
      var out32 = new Uint32Array(out.buffer);
      for (var yy = 0; yy < h; yy += 1) {
        var srow = yy * stride;
        var drow = yy * w;
        if (stride === w * 3) {
          for (var xx = 0; xx < w; xx += 1) {
            var si = srow + xx * 3;
            out32[drow + xx] = 0xff000000 | (pixels[si + 2] << 16) | (pixels[si + 1] << 8) | pixels[si];
          }
        } else {
          for (var x2 = 0; x2 < w; x2 += 1) {
            var s2 = srow + x2 * 4;
            out32[drow + x2] = 0xff000000 | (pixels[s2 + 2] << 16) | (pixels[s2 + 1] << 8) | pixels[s2];
          }
        }
      }
      return new ImageData(out, w, h);
    }
    for (var y = 0; y < h; y += 1) {
      var src = y * stride;
      var dst = y * w * 4;
      for (var x = 0; x < w; x += 1) {
        var s = src + x * comps;
        out[dst] = pixels[s] || 0;
        out[dst + 1] = comps > 2 ? (pixels[s + 1] || 0) : (pixels[s] || 0);
        out[dst + 2] = comps > 2 ? (pixels[s + 2] || 0) : (pixels[s] || 0);
        out[dst + 3] = comps > 3 ? (pixels[s + 3] == null ? 255 : pixels[s + 3]) : 255;
        dst += 4;
      }
    }
    return new ImageData(out, w, h);
  }

  function createDocument(mupdf, rawDoc) {
    var numPages = rawDoc.countPages();
    var baseSizes = {};
    var pages = {};
    var recentPages = new Set();
    var destroyed = false;
    var outlinePromise = null;

    function baseSize(index) {
      if (baseSizes[index]) return baseSizes[index];
      var p = rawDoc.loadPage(index);
      try {
        var b = p.getBounds();
        var size = {
          width: Math.max(1, (b[2] - b[0]) || 1),
          height: Math.max(1, (b[3] - b[1]) || 1),
          x0: b[0] || 0,
          y0: b[1] || 0
        };
        baseSizes[index] = size;
        return size;
      } finally {
        try { p.destroy(); } catch (err) { /* 已释放 */ }
      }
    }

    /* MuPDF 的 LinkDest（0-based 页、左上角原点 y 向下）→ pdf.js 风格的 dest 数组：
       [pageIndex, { name: 'XYZ'|'FitH'|'FitR'|..., left: x, top: h - y }]。
       这里的 x/y/width/height 已经处于显示页坐标系（CropBox 归一化并应用 Rotate），
       width/height 只在 FitR 时给出，表示目标矩形尺寸（单位同 PDF 用户空间 1:1）。
       pdfview.js 的 destinationScrollOffset 按 PDF 用户空间（y 向上）处理这些坐标，
       同时保留 FitR 的矩形尺寸以便按目标区域居中并放大。 */
    function destArrayFromLinkDest(dest) {
      if (!dest || typeof dest.page !== 'number' || dest.page < 0 || dest.page >= numPages) return null;
      var pageIndex = dest.page;
      var type = dest.type;
      var size = baseSize(pageIndex);
      var h = size.height;
      var x0 = size.x0 || 0;
      var y0 = size.y0 || 0;
      var mode = { name: type };
      if (type === 'XYZ') {
        if (isFinite(dest.x)) mode.left = dest.x - x0;
        if (isFinite(dest.y)) mode.top = h - (dest.y - y0);
        // MuPDF reports a percentage (a PDF /XYZ 1.65 resolves to 165).
        // The viewer accepts a scale factor and preserves higher manual zooms.
        if (isFinite(dest.zoom) && dest.zoom > 0) mode.zoom = dest.zoom / 100;
      } else if (type === 'FitH' || type === 'FitBH') {
        if (isFinite(dest.y)) mode.top = h - (dest.y - y0);
      } else if (type === 'FitV' || type === 'FitBV') {
        if (isFinite(dest.x)) mode.left = dest.x - x0;
      } else if (type === 'FitR') {
        if (isFinite(dest.x)) mode.left = dest.x - x0;
        if (isFinite(dest.y)) mode.top = h - (dest.y - y0);
        if (isFinite(dest.width) && dest.width > 0) mode.width = dest.width;
        if (isFinite(dest.height) && dest.height > 0) mode.height = dest.height;
      }
      return [pageIndex, mode];
    }

    /* 每页原始尺寸（CropBox 归一化后的宽高）：PDF 中常混排不同尺寸页面（如 A4 正文 +
       巨幅原理图），页壳几何与跳转定位必须在首屏排版前就知道每页真实尺寸，
       否则未渲染页会按第一页尺寸计算，跳转落点与高亮框都会错位。分批让出事件循环，
       避免五百页以上的文档一次性卡住界面。 */
    // Only the worker serializes page use. The fallback may have active page handles.
    function trimPages(keep) {
      while (recentPages.size > (keep || 0)) {
        var index = recentPages.values().next().value;
        recentPages.delete(index);
        if (pages[index]) pages[index].destroy();
        delete pages[index];
      }
    }
    function pageSizes(first,end) {
      var sizes = [];
      for (var i=first;i<Math.min(end,numPages);i++) {
        try {
          var size = baseSize(i);
          sizes.push({width:size.width,height:size.height});
        } catch (error) { sizes.push(null); }
      }
      return sizes;
    }
    function getPageSizes() {
      if (destroyed) return Promise.reject(new Error('PDF 文档已销毁'));
      return new Promise(function (resolve) {
        var sizes = new Array(numPages);
        var i = 0;
        function step() {
          if (destroyed) { resolve(sizes); return; }
          var end = Math.min(numPages, i + 64);
          for (; i < end; i += 1) {
            try {
              var s = baseSize(i);
              sizes[i] = { width: s.width, height: s.height };
            } catch (err) {
              sizes[i] = null;
            }
          }
          if (i < numPages) setTimeout(step, 0);
          else resolve(sizes);
        }
        step();
      });
    }

    function resolveUriToDest(uri) {
      if (!uri) return null;
      try {
        var dest = rawDoc.resolveLinkDestination(uri);
        return destArrayFromLinkDest(dest);
      } catch (err) {
        return null;
      }
    }

    function makePage(rawPage, index) {
      var bounds = rawPage.getBounds();
      var x0 = bounds[0] || 0;
      var y0 = bounds[1] || 0;
      var baseW = Math.max(1, (bounds[2] - bounds[0]) || 1);
      var baseH = Math.max(1, (bounds[3] - bounds[1]) || 1);
      var textCache = null;
      var linksCache = null;
      var pageDestroyed = false;
      var displayList = null;

      var labelTargets = null;
      function extractText(targets) {
        if (textCache && !targets) return textCache;
        var stext = null;
        var items = [];
        var styles = {};
        var cur = null;
        try {
          // Use glyph outlines only when resolving a jump. Keep ordinary
          // search and the v1 label cache on their original text metrics.
          stext = rawPage.toStructuredText(targets ?
            'preserve-whitespace,accurate-bboxes' :
            'preserve-whitespace');
          stext.walk({
            beginLine: function (bbox, mode, dir) {
              cur = {
                text: '',
                glyphs: targets ? [] : null,
                left: bbox[0] - x0,
                top: bbox[1] - y0,
                bottom: bbox[3] - y0,
                right: bbox[2] - x0,
                angle: dir ? Math.round(Math.atan2(dir[1], dir[0]) * 180 / Math.PI) : 0,
                size: 0,
                baseline: null
              };
            },
            onChar: function (c, origin, font, size, quad) {
              // MuPDF wraps each borrowed font in a retained JS handle.
              if (font && font.destroy) font.destroy();
              if (!cur) return;
              cur.text += c;
              if (targets && quad) {
                const left=Math.min(quad[0],quad[2],quad[4],quad[6])-x0;
                const top=Math.min(quad[1],quad[3],quad[5],quad[7])-y0;
                const right=Math.max(quad[0],quad[2],quad[4],quad[6])-x0;
                const bottom=Math.max(quad[1],quad[3],quad[5],quad[7])-y0;
                // Match normalized UTF-16 indices even for a ligature.
                const units=c.length===1 && c.charCodeAt(0)<128 ? 1 : c.normalize('NFKC').length;
                for (let i=0;i<units;i++) cur.glyphs.push(left,top,right,bottom);
              }
              if (size > cur.size) cur.size = size;
              if (cur.baseline == null && origin) cur.baseline = origin[1] - y0;
            },
            endLine: function () {
              if (cur && cur.text) {
                var fontSize = cur.size || Math.max(1, cur.bottom - cur.top);
                var top = !cur.angle && cur.baseline != null ? cur.baseline - fontSize * 0.8 : cur.top;
                if (top < cur.top) top = cur.top;
                const item = {
                  str: cur.text,
                  angle: cur.angle,
                  hasEOL: true,
                  fontSize: fontSize,
                  left: cur.left,
                  top: top,
                  width: Math.max(0, cur.right - cur.left),
                  height: Math.max(fontSize, cur.bottom - cur.top),
                  fontName: 'sans'
                };
                if (targets) targets.add(item,cur.glyphs);
                else items.push(item);
              }
              cur = null;
            }
          });
        } finally {
          if (stext) {
            try { stext.destroy(); } catch (err) { /* 已释放 */ }
          }
        }
        styles.sans = { fontFamily: 'sans-serif', ascent: 0.8, descent: -0.2, vertical: false };
        if (!targets) textCache = { items: items, styles: styles };
        return textCache;
      }

      function render(params) {
        var ctx = params && params.canvasContext;
        var viewport = params && params.viewport;
        var transform = params && params.transform;
        var cancelled = false;
        var task = {
          promise: null,
          cancel: function () { cancelled = true; }
        };
        task.promise = new Promise(function (resolve, reject) {
          /* 让出当前调用栈：连续两页渲染时另一页的取消/调度可以先落定。 */
          var schedule = inWorker ? function (fn) { fn(); } : setTimeout;
          schedule(function () {
            if (cancelled || pageDestroyed) { reject(cancelledError()); return; }
            var pix = null;
            try {
              var ratio = transform && transform[0] ? Number(transform[0]) : 1;
              var scale = (viewport && viewport.scale ? viewport.scale : 1) * ratio;
              if (!(scale > 0) || !isFinite(scale)) throw new Error('无效的缩放比例：' + scale);
              var region = params && params.region;
              if (region && region.width > 0 && region.height > 0) {
                /* 局部瓦片：只栅格化页面上一块区域（页基坐标、左上原点）。
                   高倍缩放时整页位图会超出 canvas 尺寸上限被压缩拉伸，按块渲染可保持原生分辨率。 */
                var pixW = Math.max(1, Math.ceil(region.width * scale));
                var pixH = Math.max(1, Math.ceil(region.height * scale));
                pix = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, pixW, pixH], false);
                pix.clear(0xffffff);
                var dev = null;
                try {
                  var ctm = [
                    scale, 0, 0, scale,
                    -x0 * scale - region.x * scale,
                    -y0 * scale - region.y * scale
                  ];
                  dev = new mupdf.DrawDevice(ctm, pix);
                  if (!displayList) displayList = rawPage.toDisplayList(false);
                  displayList.run(dev, mupdf.Matrix.identity);
                } finally {
                  if (dev) {
                    try { dev.close(); } finally { dev.destroy(); }
                  }
                }
                if (cancelled || pageDestroyed) { reject(cancelledError()); return; }
                if (ctx && typeof ctx.putImageData === 'function') {
                  ctx.putImageData(pixmapToImageData(pix), 0, 0);
                }
                resolve();
                return;
              }
              var matrix = mupdf.Matrix.scale(scale, scale);
              pix = rawPage.toPixmap(matrix, mupdf.ColorSpace.DeviceRGB, false, false);
              if (cancelled || pageDestroyed) { reject(cancelledError()); return; }
              if (ctx && typeof ctx.putImageData === 'function') {
                var img = pixmapToImageData(pix);
                ctx.putImageData(img, 0, 0);
              }
              resolve();
            } catch (err) {
              reject(err);
            } finally {
              if (pix) {
                try { pix.destroy(); } catch (err) { /* 已释放 */ }
              }
            }
          }, 0);
        });
        return task;
      }

      function getAnnotations() {
        if (linksCache) return Promise.resolve(linksCache);
        var out = [];
        var links = [];
        try {
          links = rawPage.getLinks() || [];
          for (var i = 0; i < links.length; i += 1) {
            var link = links[i];
            if (!link) continue;
            var uri = '';
            try { uri = link.getURI() || ''; } catch (err) { uri = ''; }
            var b = link.getBounds();
            /* MuPDF 链接框（左上角原点 y 向下）→ PDF 用户空间矩形（y 向上） */
            var rect = [b[0] - x0, baseH - (b[3] - y0), b[2] - x0, baseH - (b[1] - y0)];
            var ann = { subtype: 'Link', rect: rect };
            if (/^(https?:\/\/|mailto:)/i.test(uri)) {
              ann.url = uri;
            } else if (uri.charAt(0) === '#') {
              var dest = resolveUriToDest(uri);
              ann.dest = dest || uri;
            } else {
              continue;
            }
            out.push(ann);
          }
        } catch (err) {
          if (scope.console && console.warn) console.warn('[pdf] 读取链接注解失败：', err);
        } finally {
          for (var j = 0; j < links.length; j += 1) {
            try { if (links[j] && links[j].destroy) links[j].destroy(); } catch (err) { /* 已释放 */ }
          }
        }
        linksCache = out;
        return Promise.resolve(linksCache);
      }

      function destroy() {
        if (pageDestroyed) return;
        pageDestroyed = true;
        textCache = null;
        labelTargets = null;
        linksCache = null;
        if (displayList) { displayList.destroy(); displayList=null; }
        try { rawPage.destroy(); } catch (err) { /* 已释放 */ }
      }

      return {
        index: index,
        getViewport: function (opts) {
          var scale = opts && opts.scale != null ? opts.scale : 1;
          return makeViewport(baseW, baseH, scale);
        },
        render: render,
        getTextContent: function () {
          if (pageDestroyed) return Promise.reject(new Error('PDF page destroyed'));
          return Promise.resolve().then(function () { return extractText(); });
        },
        getLabelTarget: function (query) {
          if (pageDestroyed) return Promise.reject(new Error('PDF page destroyed'));
          if (!labelTargets) {
            const targets=SF.pdfLabels.targetIndex();
            extractText(targets);
            labelTargets=targets;
          }
          return Promise.resolve(labelTargets.locate(query));
        },
        getAnnotations: getAnnotations,
        destroy: destroy
      };
    }

    function buildOutline(items) {
      var out = [];
      if (!items) return out;
      for (var i = 0; i < items.length; i += 1) {
        var it = items[i];
        if (!it) continue;
        var pageIndex = (typeof it.page === 'number' && it.page >= 0 && it.page < numPages) ? it.page : -1;
        var dest = null;
        /* 优先解析 uri 里的命名目标/显式坐标（#nameddest=...、#page=N&view=FitH），
           它们保留页内落点；解析不到再退回页级 Fit。 */
        if (it.uri) dest = resolveUriToDest(it.uri);
        if (!dest && pageIndex >= 0) {
          dest = [pageIndex, { name: 'Fit' }];
        }
        if (!dest && it.uri) {
          try {
            var idx = rawDoc.resolveLink(it.uri);
            if (typeof idx === 'number' && idx >= 0 && idx < numPages) dest = [idx, { name: 'Fit' }];
          } catch (err) { /* 目标无效 */ }
        }
        out.push({
          title: String(it.title || ''),
          dest: dest,
          items: it.down && it.down.length ? buildOutline(it.down) : []
        });
      }
      return out;
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      var keys = Object.keys(pages);
      for (var i = 0; i < keys.length; i += 1) {
        try { pages[keys[i]].destroy(); } catch (err) { /* 已释放 */ }
      }
      pages = {};
      baseSizes = {};
      try { rawDoc.destroy(); } catch (err) { /* 已释放 */ }
    }

    return {
      get numPages() { return numPages; },
      getPageSizes: getPageSizes,
      trimPages: trimPages,
      pageSizes: pageSizes,
      getPage: function (n) {
        if (destroyed) return Promise.reject(new Error('PDF 文档已销毁'));
        var index = (parseInt(n, 10) || 0) - 1;
        if (index < 0 || index >= numPages) {
          return Promise.reject(new Error('页码超出范围：' + n));
        }
        if (!pages[index]) {
          try {
            pages[index] = makePage(rawDoc.loadPage(index), index);
          } catch (err) {
            return Promise.reject(err);
          }
        }
        if (inWorker) {
          recentPages.delete(index);
          recentPages.add(index);
          trimPages(6);
        }
        return Promise.resolve(pages[index]);
      },
      getOutline: function () {
        if (outlinePromise) return outlinePromise;
        outlinePromise = Promise.resolve().then(function () {
          if (destroyed) return [];
          var outline = null;
          try { outline = rawDoc.loadOutline(); } catch (err) { outline = null; }
          return buildOutline(outline);
        }).catch(function (err) {
          if (scope.console && console.warn) console.warn('[pdf] 读取书签失败：', err);
          return [];
        });
        return outlinePromise;
      },
      getDestination: function (name) {
        if (destroyed || typeof name !== 'string') return Promise.resolve(null);
        try {
          var dest = rawDoc.resolveLinkDestination(name);
          return Promise.resolve(destArrayFromLinkDest(dest));
        } catch (err) {
          return Promise.resolve(null);
        }
      },
      getPageIndex: function (ref) {
        if (typeof ref === 'number' && isFinite(ref)) return Promise.resolve(ref);
        if (ref && typeof ref === 'object' && typeof ref.num === 'number') return Promise.resolve(ref.num);
        return Promise.resolve(-1);
      },
      destroy: destroy,
      /* 调试用：确认页面尺寸（不可依赖） */
      _baseSize: baseSize
    };
  }

  function openLocal(opts) {
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var destroyed = false;
    var adapter = null;
    var options = opts || {};
    var task = {
      promise: null,
      destroy: function () {
        destroyed = true;
        if (controller) controller.abort();
        if (adapter) { try { adapter.destroy(); } catch (err) { /* 已释放 */ } adapter = null; }
      }
    };
    var source = options.data != null
      ? Promise.resolve(options.data)
      : fetchBytes(options.url,controller && controller.signal,options.filePath);
    task.promise = Promise.all([source,loadEngine()]).then(function (values) {
        var bytes = values[0], mupdf=values[1];
        var data = (bytes instanceof Uint8Array) ? bytes : new Uint8Array(bytes);
        if (destroyed) throw cancelledError();
        var rawDoc = mupdf.Document.openDocument(data, 'application/pdf');
        try {
          if (rawDoc.needsPassword()) {
            try { rawDoc.destroy(); } catch (err) { /* ignore */ }
            throw new Error('PDF 已加密，暂不支持输入密码');
          }
        } catch (err) {
          if (/加密|password/i.test(String(err && err.message))) throw err;
        }
        try { adapter = createDocument(mupdf, rawDoc); }
        catch (error) { rawDoc.destroy(); throw error; }
        adapter.byteLength = data.byteLength;
        // A cheap extra cache discriminator for in-memory PDFs or coarse timestamps.
        // This is not used as a file integrity check.
        var check = 2166136261;
        for (var part = 0; part < 5; part++) {
          var start = Math.max(0, Math.floor((data.length - 2048) * part / 4));
          var end = Math.min(data.length, start + 2048);
          for (var i = start; i < end; i++) check = Math.imul(check ^ data[i], 16777619);
        }
        adapter.cacheTag = (check >>> 0).toString(36);
        return adapter;
    });
    return task;
  }

  function open(opts) {
    if (!inWorker && SF.pdfWorkers && scope.Worker && !(opts && opts.local)) {
      try { return SF.pdfWorkers.open(opts, makeViewport); }
      catch (error) { console.warn('没有可用的 PDF 工作线程，改用本地引擎', error); }
    }
    return openLocal(opts);
  }
  SF.pdfMuPdf = {open:open, openLocal:openLocal, engineUrl:MUPDF_URL};
})();
