/* One MuPDF WASM runtime per lane. Only serializable page data crosses this boundary.
   The current bitmap never refers to linear memory after delivery. */
'use strict';
importScripts('pdfmupdf.js');
const documents = new Map();

async function execute(op, record, data) {
  const { doc } = record;
  if (op === 'sizes') return doc.pageSizes(data.first,data.end);
  if (op === 'outline') return doc.getOutline();
  if (op === 'destination') return doc.getDestination(data.name);
  if (op === 'trim') { doc.trimPages();return null; }
  if (op === 'size') return doc._baseSize(data.index);
  const page = await doc.getPage(data.index+1);
  if (op === 'links') return page.getAnnotations();
  if (op === 'text') return page.getTextContent();
  if (op === 'target') {
    if (!SF.pdfLabels) importScripts('pdf-labels.js');
    return page.getLabelTarget(data.query);
  }
  if (op === 'labels') {
    if (!SF.pdfLabels) importScripts('pdf-labels.js');
    const {width,height}=page.getViewport({scale:1});
    const content=await page.getTextContent();
    return SF.pdfLabels.detectPage(content.items,{page:data.index+1,width,height});
  }
  if (op === 'compact') {
    const content=await page.getTextContent();
    const parts=[];
    for (const item of content.items) {
      parts.push(item.str);
      if (item.hasEOL) parts.push('\n');
    }
    return parts.join('');
  }
  if (op === 'paint') {
    let result;
    const job = page.render({
      viewport:{scale:data.scale}, region:data.region,
      canvasContext:{putImageData(image) {result=image;}}
    });
    await job.promise;
    if (!result) throw Error('无法生成 PDF 像素');
    return {width:result.width, height:result.height, pixels:result.data};
  }
  throw Error('不支持的 PDF 操作');
}

self.onmessage = async function(event) {
  const {id,key,op,data} = event.data;
  let record = documents.get(key);
  if (op==='abort') {
    if (record && !record.doc) record.task.destroy();
    return;
  }
  try {
    let value;
    if (op === 'open') {
      const task = SF.pdfMuPdf.openLocal(data);
      record = {task,doc:null};
      documents.set(key,record);
      const doc = await task.promise;
      if (documents.get(key) !== record) { doc.destroy(); return; }
      record.doc = doc;
      value = { numPages:doc.numPages, first:doc.numPages ? doc._baseSize(0) : null, bytes:doc.byteLength, cacheTag:doc.cacheTag };
    } else if (op === 'close') {
      documents.delete(key);
      if (record) record.task.destroy();
      value = null;
    } else {
      if (!record || !record.doc) throw Error('PDF 文档已释放');
      value = await execute(op,record,data);
    }
    self.postMessage({id,value}, op === 'paint' ? [value.pixels.buffer] : []);
  } catch (error) {
    if (op === 'open' && record) {
      documents.delete(key);
      record.task.destroy();
    }
    self.postMessage({id,error:{message:String(error.message || error),name:error.name || 'Error'}});
  }
};
