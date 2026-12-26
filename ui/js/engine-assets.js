// YoWASP captures fetch when its module is evaluated. Intercept only the
// bundled binaries, and only inside the dedicated PDF / HDL workers.
const ordinary=globalThis.fetch.bind(globalThis);
const dedicated=typeof DedicatedWorkerGlobalScope!=='undefined' && self instanceof DedicatedWorkerGlobalScope;
const types=new Map([
  ['/vendor/mupdf/mupdf-wasm.wasm','application/wasm'],
  ['/vendor/hdl/yosys/yosys.core.wasm','application/wasm'],
  ['/vendor/hdl/yosys/yosys-resources.0.tar','application/octet-stream']
]);

function transfer(source,offset,version) {
  if (!dedicated) return globalThis.SF?.inputBridge?.read(source,offset,version);
  return new Promise((resolve,reject)=>{
    const {port1,port2}=new MessageChannel();
    const timer=setTimeout(()=>{port1.close();reject(Error('无法接收工作台数据'));},17000);
    port1.onmessage=({data})=>{
      clearTimeout(timer);
      port1.close();
      if (data?.error) reject(Error(data.error));
      else resolve(data);
    };
    self.postMessage({digwriterRead:{source,offset,version}},[port2]);
  });
}

async function reader(source,signal) {
  if (signal?.aborted) throw signal.reason || new DOMException('已取消','AbortError');
  let row=await transfer(source,0,null);
  if (!row) return null;
  const {total,version}=row;
  if (!Number.isSafeInteger(total) || total<=0) throw Error('本地数据长度无效');
  let offset=0;
  return {
    total,
    async next() {
      if (signal?.aborted) throw signal.reason || new DOMException('已取消','AbortError');
      if (!row) row=await transfer(source,offset,version);
      if (signal?.aborted) throw signal.reason || new DOMException('已取消','AbortError');
      if (row?.offset!==offset || row.total!==total || row.version!==version ||
          !row.data?.byteLength || offset+row.data.byteLength>total) throw Error('本地数据块不连续');
      const block=new Uint8Array(row.data);
      offset+=block.length;
      row=null;
      return block;
    }
  };
}

export async function pdfBytes(path,signal) {
  const file=await reader({pdf:path},signal);
  if (!file) return null;
  const first=await file.next();
  if (first.length===file.total) return first;
  // Assemble directly into the final buffer without an extra Response copy.
  const bytes=new Uint8Array(file.total);
  bytes.set(first);
  let offset=first.length;
  while (offset<bytes.length) {
    const block=await file.next();
    bytes.set(block,offset);
    offset+=block.length;
  }
  return bytes;
}

export async function engineFetch(input,options) {
  const url=input instanceof URL ? input :
    typeof input==='string' && /^https?:\/\/tauri\.localhost\//.test(input) ? new URL(input) : null;
  const mime=url && types.get(url.pathname);
  if (!mime || url.search || url.hash ||
      !['http://tauri.localhost','https://tauri.localhost'].includes(url.origin))
    return ordinary(input,options);
  const engine=await reader({engine:url.pathname},options?.signal);
  if (!engine) return ordinary(input,options);
  let left=engine.total;
  const body=new ReadableStream({
    cancel(){left=0;},
    async pull(controller) {
      const block=await engine.next();
      if (!left) return;
      controller.enqueue(block);
      left-=block.byteLength;
      if (left===0) controller.close();
    }
  });
  return new Response(body,{headers:{'Content-Type':mime}});
}

if (dedicated) self.fetch=engineFetch;
