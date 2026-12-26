/* Presentation helpers for the bundled DigitalJS models. Never rename an
   instance, a net, a port or a module in the synthesized design. */
(function(root,factory){
  'use strict';
  if(typeof module==='object' && module.exports)module.exports=factory();
  else (root.SF=root.SF||{}).hdlDisplay=factory();
})(globalThis,function(){
  'use strict';
  function caption(raw) {
    if(typeof raw!=='string'||!raw.startsWith('$paramod'))return raw;
    const fields=raw.split('\\'),prefix=fields.shift(),name=fields.shift();
    if(!name || !/^\$paramod(?:\$[0-9a-f]+)?$/i.test(prefix))return raw;
    const values=[];
    for(const item of fields){
      const m=/^([\w$]+)=(s?)(\d+)'([01]+)$/.exec(item);
      if(!m || m[4].length!==Number(m[3]) || m[4].length>64)return name;
      const literal=BigInt('0b'+m[4]);
      values.push(m[1]+'='+(m[2]?BigInt.asIntN(m[4].length,literal):literal));
    }
    if(!values.length)return name;
    const text=name+' · '+values.join(', ');
    return text.length>48?name+' · '+values.length+' 参数':text;
  }

  function prepare(prototype) {
    if(!prototype || prototype.__dwPorts || typeof prototype.initialize!=='function' ||
        typeof prototype._preprocessPorts!=='function')return;
    prototype.__dwPorts=true;
    const initialize=prototype.initialize,configure=prototype._preprocessPorts;
    prototype._preprocessPorts=function(ports) {
      configure.apply(this,arguments);
      let digits=0;
      for(const port of ports)if(port.bits>1)digits=Math.max(digits,String(port.bits).length);
      this.__dwMargin=digits?8*digits+7:5;
      for(const port of ports) if(port.attrs?.iolabel)
        port.attrs.iolabel.refX=(port.group==='in'?1:-1)*this.__dwMargin;
    };
    prototype.initialize=function(){
      initialize.apply(this,arguments);
      const raw=this.get('celltype'),label=caption(raw);
      if(raw && raw!==label)this.attr('type',{text:label,title:raw,'aria-label':raw});
      const size=this.get('size');
      if(size?.height)this.set('size',{...size,height:Math.ceil(size.height*1.35)});
    };
  }
  function alignInputs(cells){
    const attrs=cells.Input?.prototype?.defaults?.attrs;
    if (!attrs?.valinput)return;
    // Do not depend on measuring a hidden foreignObject to center its input.
    // Leave the right-hand side free for the bit count.
    const value=attrs.valinput={...attrs.valinput,refX:4,refY:4,refWidth:-34,refHeight:-8};
    delete value.xAlignment;
    delete value.yAlignment;
  }
  function width(view,natural){
    if(view.model?.get?.('type')==='Input' && view.model.get('mode')===2)return natural+28;
    const pad=view.model?.__dwMargin;
    if(!pad || !Number.isFinite(natural))return natural;
    const name=view.el?.querySelector?.('text.type');
    const label=name?.getBBox?.()?.width || 0;
    return Math.ceil(Math.max(label+24,natural+2*(pad-5)+10));
  }
  // The browser reports zero-size bounding boxes and identity world
  // matrices for display:none SVG. The port transforms, however, are
  // already present in local coordinates before the tab is shown.
  function localPin(pin,root) {
    let x=pin.cx?.baseVal?.value||0,y=pin.cy?.baseVal?.value||0;
    for(let node=pin;node!==root;node=node.parentElement){
      if (!node) return null;
      const list=node.transform?.baseVal;
      if(!list)continue;
      for(let i=list.numberOfItems-1;i>=0;i--){
        const m=list.getItem(i).matrix;
        [x,y]=[m.a*x+m.c*y+m.e,m.b*x+m.d*y+m.f];
      }
    }
    return {x,y};
  }
  function usePinAnchors(paper) {
    const options=paper?.options,original=options?.defaultAnchor;
    if (original?.name!=='center' || typeof options.anchorNamespace?.center!=='function')return;
    const center=options.anchorNamespace.center;
    // Draw wire labels above the routes. This is a native JointJS layer,
    // so zoom, pan and SVG export continue to use one transform.
    if(paper.getLayerView?.('labels')){
      options.labelsLayer=true;
      for(const wire of paper.model.getLinks()){
        const link=paper.findViewByModel(wire);
        if(link?.options)link.options.labelsLayer='labels';
      }
    }
    options.defaultAnchor=function(view,magnet,reference,args,end,link){
      const port=link?.model?.get?.(end)?.port;
      const pin=port!=null && view.findPortNode?.(port)?.querySelector?.('circle.port');
      if(pin && !view.model.angle?.()){
        const relative=localPin(pin,view.el);
        if(relative) {
          const point=view.model.getBBox().center(),position=view.model.position();
          point.x=position.x+relative.x;
          point.y=position.y+relative.y;
          return point;
        }
      }
      return center.call(this,view,magnet,reference,original.args||args,end,link);
    };
  }
  return {caption,prepare,alignInputs,width,localPin,usePinAnchors};
});
