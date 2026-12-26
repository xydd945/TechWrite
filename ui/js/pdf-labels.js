/* Page-local schematic analysis. Coordinates are PDF points from the top left.
   This file runs in the MuPDF worker, the offline recognizer, and Node tests. */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports=factory();
  else (root.SF=root.SF||{}).pdfLabels=factory();
})(globalThis,function () {
  'use strict';
  const version=1;
  const kinds={ref:'器件',net:'信号',power:'电源',pin:'引脚',note:'标注'};
  const prefixes=new Set(('R C D U L Q T F J P Y X Z S K H W M JP JTAG XTAL OSC XTL XT XU IC MCU CPU GPU FPGA '+
    'RP RN RM RA RB RC RF RT RTH RV VR POT CP CN CM CA CT CMC CR CD CV CK CX CY DC DS DR BR BD FD FL LED LD DIODE TVS ESD ZD ZR '+
    'FB FBEAD FUSE FU FS PT PTC CB BT BAT BTY SW BTN KEY LS SP SPK MIC BZ BZR PS PSU REG TH TR SCR TRIAC TP TEST TESTPOINT PAD '+
    'JMP JN PLUG PWR SK CON CONN HEADER SOCKET FET MOS MOSFET NMOS PMOS REL RLY RELAY ANT LDO USB HDMI SD TF LCD LAN '+
    'MOUNTING_HOLE MH HOLE STANDOFF FID LOGO HS HEATSINK MOTOR FAN').split(' '));
  const simpleRef=/^([A-Z][A-Z_]{0,24})\d{1,10}[A-Z]?$/;
  const power=/^(?:[+-]?(?:\d+(?:\.\d+)?V\d*(?:[_+/-].*)?|V(?:CC|DD|EE|SS|BAT|BUS|REF|IN|OUT|SYS|RTC|CCIO|CORE|CCA|PP|AA|DDA|DDQ|USB)[A-Z0-9_.+-]*|[ADP]?GND(?:[_-]?\d+|[AD]|_.*)?|[ADP]?V(?:CC|DD|SS)(?:[_-].*)?|EARTH|VBUS|VBAT|VSYS))$/;
  const signal=/^(?:CLK|CLOCK|RST|RESET|BOOT|SCL|SDA|TXD?|RXD?|D[PM]|MOSI|MISO|SCK|N?CS|N?EN|IRQ|TCK|TMS|TDI|TDO|SWDIO|SWCLK|SYNC|SSEL|PWM|INT|NMI|CAN|VIN|VOUT|USB|GPIO|SPI|UART|DDR|SDQ|DQS?|DATA|DAT|ADDR|IO|P[A-Z]|ADC|DAC|SDIO|MCLK|LRCK|RXCLK|SCLK|I2C|I2S)(?:\d*[A-Z]?[+#-]?)$/;
  const packagePin=/^([A-Z]{1,2})\d{1,2}$/;
  function plain(s) {return s.normalize('NFKC').replace(/[−–—]/g,'-').toUpperCase();}
  function classify(key) {
    if (/^P[A-Z]\d{1,2}$/.test(key) && !/^P[ST]\d/.test(key)) return 'net';
    const ref=simpleRef.exec(key);
    if (ref && prefixes.has(ref[1])) return 'ref';
    if (power.test(key)) return 'power';
    if (signal.test(key) || /^[A-Z][A-Z0-9_]*\[\d+(?::\d+)?\]$/.test(key) || /^[A-Z][A-Z0-9]*(?:_[A-Z0-9_./+-]+|\[\d+(?::\d+)?\]|[#+-])$/.test(key)) return 'net';
    if (ref || (/^[A-Z+.\d][A-Z\d_/+.:-]*\d[A-Z]?$/.test(key) && /[A-Z]/.test(key) && /[+/_:-]/.test(key))) return 'note';
    return '';
  }
  function area(item,start,end,length) {
    const {angle=0,width:w,height:h,left:x,top:y}=item;
    const rev=angle===-90 || Math.abs(angle)===180;
    const offset=(rev?length-end:start)/length, span=(end-start)/length;
    return Math.abs(angle)===90 ? [x,y+h*offset,w,h*span] : [x+w*offset,y,w*span,h];
  }
  // BGA coordinates share baselines on one edge and a regular pitch. Only
  // demote mixed letter columns with evidence from other ball coordinates.
  function markPins(groups) {
    for(const col of groups.values()) {
      if(col.length<4) continue;
      col.sort((a,b)=>a.pos-b.pos);
      let first=0;
      for(let i=1;i<=col.length;i++){
        if(i<col.length && col[i].pos-col[i-1].pos<=col[i].size*12) continue;
        if(i-first>=4) {
          const block=col.slice(first,i);
          const families=new Set(block.map(x=>x.family));
          const gaps=new Map();
          let peak=0;
          for(let j=1;j<block.length;j++) {
            const gap=Math.round(3*(block[j].pos-block[j-1].pos)/block[j].size);
            if(gap<=1) continue;
            const count=(gaps.get(gap)||0)+1;
            gaps.set(gap,count);
            peak=Math.max(count,peak);
          }
          if((families.size>=3 && (peak>=(block.length-1)*.32 || families.size>=6) &&
              (block.some(b=>!prefixes.has(b.family)) || families.size>=5)) ||
             (families.size<=3 && block.length>=6 && block.every(b=>/^[RGB]\d$/.test(b.row.key)) &&
              block.some(b=>/0$/.test(b.row.key)))) {
            for(const entry of block) entry.row.kind='pin';
          }
        }
        first=i;
      }
    }
  }
  // A name inside an explanation is a mention, not an electrical
  // endpoint. Preserve the token and its slot so user corrections and
  // full-text search remain stable. Do not infer prose from OCR word boxes.
  function inProse(raw) {
    if(!/\s/.test(raw)) return false;
    return (raw.match(/\b[A-Z]?[a-z]{2,}\b/g)||[]).length>=3 ||
      /[\u3400-\u9fff]{4,}/.test(raw) && /[，。；：！？]/.test(raw);
  }

  function detectPage(items,{page=1,width=0,height=0,source='text'}={}) {
    const labels=[], positions=new Map(), columns=new Map();
    let letters=0;
    for(const item of items) {
      if(!item.str || !(item.width>0 && item.height>0)) continue;
      const raw=item.str.normalize('NFKC').replace(/[−–—]/g,'-');
      const size=Math.max(.1,item.fontSize||item.height);
      let prose;
      letters+=raw.replace(/\s/g,'').length;
      // Keep bus ranges, active-low and differential suffixes. Split fields
      // that a PDF producer put on one line (e.g. "R127  4K7").
      const re=/[^\s,;(){}<>"'|=]+/gu;
      let match;
      while((match=re.exec(raw))) {
        const token=match[0].replace(/^[~!/]+|[.,:]+$/g,'');
        if(!token || token.length>160) continue;
        const key=plain(token), kind=classify(key);
        if(!kind) continue;
        const start=match.index+match[0].indexOf(token);
        const [x,y,w,h]=area(item,start,start+token.length,raw.length);
        const cx=x+w/2,cy=y+h/2;
        // Identical overprints are common in plotted or faux-bold text.
        // Do not merge a repeated net name at distinct electrical locations.
        const cell=Math.max(0.5,Math.min(w,h)*.35), gx=Math.floor(cx/cell), gy=Math.floor(cy/cell);
        let used=positions.get(key);
        if(!used) positions.set(key,used=new Map());
        let overlap=false;
        for(let a=gx-1;a<=gx+1 && !overlap;a++) for(let b=gy-1;b<=gy+1;b++) {
          const other=used.get(a+':'+b);
          if(other && Math.abs(other.x-cx)<cell && Math.abs(other.y-cy)<cell) {overlap=true;break;}
        }
        if(overlap) continue;
        used.set(gx+':'+gy,{x:cx,y:cy});
        const row={text:token,key,kind,x,y,w,h};
        if(source==='text' && (kind==='net'||kind==='power') && (prose??=inProse(raw))) {
          row.kind='note';
          row.context='prose';
        }
        if(source==='ocr') row.confidence=Math.round(item.confidence||0);
        labels.push(row);
        const ball=packagePin.exec(key);
        if(!ball) continue;
        const vertical=Math.abs(item.angle)===90;
        const entry={row,size,family:ball[1],pos:vertical?cx:cy};
        const alignment=vertical?[y,y+h,cy]:[x,x+w,cx];
        for(let side=0;side<3;side++) {
          const id=[Math.round(size*10),vertical,side,Math.round(2*alignment[side]/size)].join(':');
          if(!columns.has(id)) columns.set(id,[]);
          columns.get(id).push(entry);
        }
      }
    }
    markPins(columns);
    labels.sort((a,b)=>a.y-b.y || a.x-b.x || a.key.localeCompare(b.key));
    return {page,width,height,labels,source,letters};
  }
  // A PDF bookmark describes a viewport. A label describes a text run.
  // Match the complete electrical token, never a prefix (U2 must not hit U20).
  function targetKey(title) {
    const raw=String(title||'').normalize('NFKC').trim()
      .replace(/^(?:designator|component|net|信号|位号|网络|器件)\s*[:：]\s*/i,'')
      .split(/\s+(?:[-–—:|]|\()|[:：]\s+/u,1)[0];
    const token=plain(raw).replace(/^([A-Z]{1,5})\s+(\d+[A-Z]?)$/,'$1$2')
      .replace(/^[~!/]+|[.,:]+$/g,'');
    if(token.length>160) return '';
    if(classify(token) || /^[A-Z]{1,16}\d{1,12}[A-Z]{0,3}$/.test(token) ||
       (token===raw && /^[A-Z][A-Z0-9_+./-]{1,}$/.test(token))) return token;
    const part=token.split(/\s+/,1)[0];
    return classify(part)==='ref'?part:'';
  }

  // Constructed lazily inside the MuPDF worker, with the same lifetime as the
  // page. Keep only token boxes. Glyph geometry is discarded after each line.
  function targetIndex() {
    const tokens=new Map();
    function add(item,quads) {
      if(!item?.str || !(item.width>0 && item.height>0)) return;
      const raw=item.str.normalize('NFKC').replace(/[−–—]/g,'-');
      const compact=/^[A-Za-z]{1,5}\s+\d+[A-Za-z]?$/.test(raw) && targetKey(raw);
      if(compact) {
        const rect={left:item.left,top:item.top,width:item.width,height:item.height};
        if(!tokens.has(compact)) tokens.set(compact,[]);
        tokens.get(compact).push({rect,hintX:rect.left+rect.width/2,hintY:rect.top+rect.height/2});
      }
      const re=/[^\s,;(){}<>"'|=]+/gu;
      let match;
      while((match=re.exec(raw))) {
        const text=match[0].replace(/^[~!/]+|[.,:]+$/g,'');
        if(!text || text.length>160) continue;
        const key=plain(text);
        if(!/[A-Z]/.test(key)) continue;
        const start=match.index+match[0].indexOf(text),end=start+text.length;
        const [x,y,w,h]=area(item,start,end,raw.length);
        // Keep the original proportional center solely to identify requests
        // from existing v1 caches, including several identical nets per line.
        const entry={hintX:x+w/2,hintY:y+h/2};
        let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
        if(quads && quads.length===raw.length*4) {
          for(let i=start*4;i<end*4;i+=4) {
            left=Math.min(left,quads[i]);
            top=Math.min(top,quads[i+1]);
            right=Math.max(right,quads[i+2]);
            bottom=Math.max(bottom,quads[i+3]);
          }
        }
        entry.rect=right>left && bottom>top && Number.isFinite(left+top+right+bottom) ?
          {left,top,width:right-left,height:bottom-top} : {left:x,top:y,width:w,height:h};
        if(!tokens.has(key)) tokens.set(key,[]);
        tokens.get(key).push(entry);
      }
    }
    function sourceKey(box) {
      let found='', best=Infinity;
      const cx=box.left+box.width/2,cy=box.top+box.height/2;
      for(const [key,items] of tokens) {
        if(!classify(key)) continue;
        for (const {rect:r} of items) {
          const dx=r.left+r.width/2-cx,dy=r.top+r.height/2-cy;
          if(Math.abs(dx)>box.width/2+1 || Math.abs(dy)>box.height/2+1 ||
             r.width*r.height*16<box.width*box.height) continue;
          const d=dx*dx+dy*dy;
          if(d<best) {found=key;best=d;}
        }
      }
      return found;
    }
    function locate({key,rect,point,indexed,source}) {
      if(source) return sourceKey(source);
      const matches=tokens.get(key);
      if(!matches?.length || (!rect && !point && matches.length!==1)) return null;
      const x=rect?rect.left+rect.width/2:point?.x;
      const y=rect?rect.top+rect.height/2:point?.y;
      let best=null, distance=Infinity;
      for(const candidate of matches) {
        const b=candidate.rect;
        const cx=indexed?candidate.hintX:b.left+b.width/2;
        const cy=indexed?candidate.hintY:b.top+b.height/2;
        if(rect && (cx<rect.left-2 || cy<rect.top-2 || cx>rect.left+rect.width+2 || cy>rect.top+rect.height+2)) continue;
        const d=(x==null?0:(cx-x)**2)+(y==null?0:(cy-y)**2);
        if(d<distance) {distance=d;best=b;}
      }
      return best;
    }
    return {add,locate};
  }
  return {version,kinds,plain,classify,detectPage,targetKey,targetIndex};
});
