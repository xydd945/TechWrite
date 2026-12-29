/* A data-only expression plan. All words, including X and Z, are held in
   MSB-first notation at the boundary. No eval, dynamic imports or script. */
(function(root,make){
  if(typeof module==='object'&&module.exports)module.exports=make();
  else root.SF.logicPlan=make();
})(globalThis,function(){
  'use strict';
  const integer=(s,sign)=>/[^01]/.test(s)?null:sign?BigInt.asIntN(s.length,BigInt('0b'+s)):BigInt('0b'+s);
  const code=(value,width)=>BigInt.asUintN(width,value).toString(2).padStart(width,'0');
  const unknown=n=>'x'.repeat(n);
  const dim=([a,b])=>Math.abs(a-b)+1;
  const width=shape=>shape.reduce((n,p)=>n*dim(p),1);
  const display=shape=>shape.map(([a,b])=>'['+a+':'+b+']').join('');
  function bits(n){
    if(!Number.isSafeInteger(n)||n<=0||n>1048576)throw Error('表达式位宽无效或展开过大');
    return n;
  }
  function shape(raw,size){
    if(raw==null||raw===''||Array.isArray(raw)&&!raw.length)return [[bits(size)-1,0]];
    let dims=raw;
    if(typeof raw==='string'){
      const t=raw.replace(/\s+/g,'');
      if(!/^(\[-?\d+:-?\d+\])+$/.test(t))throw Error('维度请用 [3:0][1:0][15:0] 形式');
      dims=Array.from(t.matchAll(/\[(-?\d+):(-?\d+)\]/g),m=>[Number(m[1]),Number(m[2])]);
    }
    if(!Array.isArray(dims)||!dims.length||!dims.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isSafeInteger)))throw Error('无效维度');
    if(size!=null&&width(dims)!==size)throw Error('维度共 '+width(dims)+' 位，需要 '+size+' 位');
    bits(width(dims));
    return dims.map(p=>p.slice());
  }
  function select(dims,at,end=at){
    if(!dims.length)throw Error('索引维度过多');
    const [left,right]=dims[0],block=width(dims.slice(1));
    const rel=x=>(x-right)*(left<right?-1:1);
    const inc=at<=end?1:-1,indices=[];
    for(let i=at;;i+=inc){
      if(!Number.isSafeInteger(i)||rel(i)<0||rel(i)>=dim(dims[0]))throw Error('数组索引 '+i+' 越界');
      for(let j=block-1;j>=0;j--)indices.push(rel(i)*block+j);
      if(i===end)break;
    }
    return indices;
  }
  // Destinations are enumerated left-to-right in the user's chosen axis
  // order. Each output bit describes an explicit source LSB index.
  function permutation(dims,axes,flip=[],byteSwap=false){
    const size=bits(width(dims)),order=axes?.length?axes:dims.map((_,i)=>i);
    if(order.length!==dims.length||new Set(order).size!==order.length||!order.every(i=>Number.isInteger(i)&&i>=0&&i<dims.length))throw Error('每个维度必须恰好出现一次');
    const stride=dims.map((_,i)=>width(dims.slice(i+1))),out=[];
    if(byteSwap&&size%8)throw Error('字节序交换需要完整的字节');
    for(let dst=size-1;dst>=0;dst--){
      let cursor=dst,src=0;
      for(let k=order.length-1;k>=0;k--){
        const j=order[k],n=dim(dims[j]),value=cursor%n;
        src+=(flip.includes(j)?n-value-1:value)*stride[j];
        cursor=Math.floor(cursor/n);
      }
      out.push(byteSwap?(size/8-1-Math.floor(src/8))*8+src%8:src);
    }
    return {indices:out,dimensions:order.map(i=>dims[i].slice())};
  }
  const floats=new DataView(new ArrayBuffer(8));
  function fp(value,width=64){
    if(!Number.isFinite(value))return unknown(width);
    if(width===32){floats.setFloat32(0,value);return code(BigInt(floats.getUint32(0)),32);}
    floats.setFloat64(0,value);return code(floats.getBigUint64(0),64);
  }
  function number(s,fmt){
    const n=integer(s,fmt.signed);if(n==null)return NaN;
    if(fmt.float){
      if(s.length===32){floats.setUint32(0,Number(n));return floats.getFloat32(0);}
      floats.setBigUint64(0,BigInt.asUintN(64,n));return floats.getFloat64(0);
    }
    return Number(n)*2**-fmt.fraction;
  }
  const truth=s=>s.includes('1')?'1':s.includes('x')||s.includes('z')?'x':'0';
  const complement=s=>s.replace(/./g,x=>x==='0'?'1':x==='1'?'0':'x');
  function logic(a,b,op){
    if(op==='&'&&(a==='0'||b==='0'))return '0';
    if(op==='|'&&(a==='1'||b==='1'))return '1';
    if(!/^[01]$/.test(a)||!/^[01]$/.test(b))return 'x';
    return op==='&'?String(+a & +b):op==='|'?String(+a | +b):String(+a ^ +b);
  }
  function evaluate(plan,read){
    const data=[];
    for(const i of plan){
      const [l,r,k]=i.args;
      const a=data[l],b=data[r],c=data[k];
      const {op,width:w,signed,indices}=i;
      let value;
      if(op==='pin')value=read(i.name)||unknown(w);
      else if(op==='const')value=i.literal;
      else if(op==='slice')value=indices.map(j=>a[a.length-1-j]).join('');
      else if(op==='join')value=i.args.map(id=>data[id]).join('');
      else if(op==='repl')value=a.repeat(w/a.length);
      else if(op==='cast')value=a.slice(-w).padStart(w,i.extend?a[0]:'0');
      else if(op==='~')value=complement(a);
      else if(op==='!')value=complement(truth(a));
      else if(['<<','>>','>>>'].includes(op)){
        const shift=integer(b,false);
        const k=shift==null?w:shift>=BigInt(w)?w:Number(shift);
        value=shift==null?unknown(w):op==='<<'?a.slice(k).padEnd(w,'0'):a.slice(0,w-k).padStart(w,op==='>>>'&&signed?a[0]:'0');
      }
      else if(op==='&&'||op==='||')value=logic(truth(a),truth(b),op[0]);
      else if(op==='===')value=a===b?'1':'0';
      else if(op==='!==')value=a!==b?'1':'0';
      else if(op==='eq'||op==='ne'){
        value='1';
        for(let j=0;j<a.length;j++){
          if(!/[01]/.test(a[j])||!/[01]/.test(b[j]))value='x';
          else if(a[j]!==b[j]){value='0';break;}
        }
        if(op==='ne')value=complement(value);
      }
      else if(op==='?:'){
        const which=truth(a);
        value=which==='1'?b:which==='0'?c:Array.from(b,(v,j)=>c[j]===v?v:'x').join('');
      }else if(op==='&'||op==='|'||op==='^'){
        if(r==null)value=Array.from(a,x=>'xz'.includes(x)?'x':x).reduce((u,v)=>logic(u,v,op));
        else value=Array.from(a,(x,j)=>logic(x,b[j],op)).join('');
      }else if(op==='float'){
        value=fp(number(a,plan[l]),w);
      }else if(op==='quant'){
        const x=number(a,plan[l])*2**i.fraction;
        value=Number.isFinite(x)?code(BigInt(Math.trunc(x)),w):unknown(w);
      }else if(i.float||i.real){
        const x=number(a,plan[l]),y=b&&number(b,plan[r]);
        let result;
        switch(op){
          case '+':result=x+y;break;
          case '-':result=b==null?-x:x-y;break;
          case '*':result=x*y;break;
          case '/':result=x/y;break;
          case '%':result=x%y;break;
          case 'abs':result=Math.abs(x);break;
          case 'min':result=Math.min(x,y);break;
          case 'max':result=Math.max(x,y);break;
          case '<':result=x<y;break;
          case '<=':result=x<=y;break;
          case '>':result=x>y;break;
          case '>=':result=x>=y;break;
          case '==':result=x===y;break;
          case '!=':result=x!==y;break;
        }
        value=!Number.isFinite(x)||b!=null&&!Number.isFinite(y)?unknown(w):typeof result==='boolean'?String(+result):fp(result,w);
      }else{
        const x=integer(a,plan[l].signed),y=b==null?0n:integer(b,plan[r].signed);
        let v;
        if(x==null||y==null)value=unknown(w);
        else{
          switch(op){
            case '+':v=x+y;break;
            case '-':v=b==null?-x:x-y;break;
            case '*':v=x*y;break;
            case '/':if(y)v=x/y;break;
            case '%':if(y)v=x%y;break;
            case 'abs':v=x<0n?-x:x;break;
            case 'min':v=x<y?x:y;break;
            case 'max':v=x>y?x:y;break;
            case 'align':v=i.shift>0?x<<BigInt(i.shift):x>>BigInt(-i.shift);break;
            case 'sat':{
              const max=(1n<<BigInt(w-(signed?1:0)))-1n,min=signed?-max-1n:0n;
              v=x>max?max:x<min?min:x;
              break;
            }
            case '<':v=BigInt(x<y);break;
            case '<=':v=BigInt(x<=y);break;
            case '>':v=BigInt(x>y);break;
            case '>=':v=BigInt(x>=y);break;
          }
          value=v==null?unknown(w):code(v,w);
        }
      }
      if(typeof value!=='string'||value.length!==w||/[^01xz]/.test(value))throw Error('表达式结果不符合声明位宽');
      data.push(value);
    }
    return data.at(-1);
  }

  const infix=['||','&&','|','^ ~^ ^~','&','== != === !==','< <= > >=','<< >> <<< >>>','+ -','* / %'];
  const precedence=new Map(infix.flatMap((items,j)=>items.split(' ').map(op=>[op,j+1])));
  function literal(value){
    const source=value.toLowerCase().replaceAll('_','');
    if(/^'[01xz]$/.test(source))return {width:1,fill:source[1],literal:source[1]};
    if(/^\d+\.\d/.test(source))return {width:64,float:true,signed:true,literal:fp(Number(source))};
    const m=/^(\d*)'(s?)([bodh])([0-9a-fzx]+)$/.exec(source)||/^0([box])([a-f0-9xz]+)$/.test(source)&&
      [source,'','',source[1]==='x'?'h':source[1],source.slice(2)];
    if(!m){
      if(!/^\d+$/.test(source))throw Error('不支持的数值 '+value);
      const n=BigInt(source),width=bits(Math.max(32,n.toString(2).length+1));
      return {width,signed:true,literal:code(n,width)};
    }
    const [,size,sign,kind,text]=m,unit={b:1,o:3,h:4,d:0}[kind];
    let val;
    if(!unit){
      if(/^[xz]$/.test(text))val=text;
      else if(/^\d+$/.test(text))val=BigInt(text).toString(2);
      else throw Error('十进制常量无效');
    }else{
      val=Array.from(text,c=>{
        if(c==='x'||c==='z')return c.repeat(unit);
        const digit=parseInt(c,2**unit);
        if(!Number.isInteger(digit))throw Error('进制与数字不匹配');
        return digit.toString(2).padStart(unit,'0');
      }).join('');
    }
    const width=bits(size?Number(size):source[0]==='0'&&!source.includes("'")?val.length:Math.max(32,val.length));
    return {width,signed:!!sign,literal:val.slice(-width).padStart(width,/[xz]/.test(val[0])?val[0]:'0'),loss:val.length>width&&/[^0]/.test(val.slice(0,-width))};
  }
  function parse(raw,byName){
    const regex=/\s*("(?:\\.|[^"\r\n])+"|(?:[\d_]+)?'[sS]?[bBoOdDhH][\da-fA-FxXzZ_]+|'[01xXzZ]|0[xX][\da-fA-F_]+|0[bB][01xXzZ_]+|0[oO][0-7_]+|\d[\d_]*\.\d+(?:[eE][+-]?\d+)?|\d[\d_]*|[a-zA-Z_$][\w.$]*|===|!==|>>>|<<<|<<|>>|==|!=|<=|>=|\|\||&&|~\^|\^~|[()\[\]{}:?,+\-*/%~^<>!&|])/gy;
    const text=raw.trim(),tokens=[];
    while(regex.lastIndex<text.length){
      const start=regex.lastIndex,m=regex.exec(text);
      if(!m)throw Error('无法识别第 '+(start+1)+' 个字符');
      tokens.push(m[1]);
    }
    let at=0;
    const take=()=>tokens[at++],peek=()=>tokens[at];
    const require=t=>{if(take()!==t)throw Error('缺少 '+t);};
    function index(){
      const negative=peek()==='-'?(take(),-1):1;
      const value=Number(take());
      if(!Number.isSafeInteger(value))throw Error('位段索引须为常量');
      return value*negative;
    }
    function expression(level=0,depth=0){
      if(depth>192)throw Error('表达式嵌套太深');
      const read=min=>expression(min,depth+1);
      const token=take();
      if(!token)throw Error('缺少操作数');
      let node;
      if(token==='('){node=read(0);require(')');}
      else if(token==='{'){
        if(/^\d+$/.test(peek())&&tokens[at+1]==='{'){
          const n=bits(Number(take()));const child=read(0);require('}');node={op:'repl',n,children:[child]};
        }else{
          const args=[read(0)];while(peek()===','){take();args.push(read(0));}require('}');node={op:'join',children:args};
        }
      }else if(['!','~','+','-','&','|','^'].includes(token))node={op:token,children:[read(11)]};
      else if(/^[\d']/.test(token))node={op:'const',...literal(token)};
      else if(peek()==='('){
        if(!['$signed','$unsigned','signed','unsigned','min','max','abs','float'].includes(token))throw Error('不支持的函数 '+token);
        take();const inputs=[read(0)];
        if(token==='min'||token==='max'){require(',');inputs.push(read(0));}
        require(')');node={op:token.replace('$',''),children:inputs};
      }else{
        const name=token.startsWith('"')?JSON.parse(token):token;
        if(!byName.has(name))throw Error('未知信号 '+name);
        node={op:'pin',name};
      }
      while(peek()==='['){
        take();const a=index(),range=peek()===':';
        const b=range?(take(),index()):a;require(']');
        node={op:'slice',a,b,range,children:[node]};
      }
      while(precedence.has(peek())&&precedence.get(peek())>=level){
        const op=take(),right=read(precedence.get(op)+1);
        node={op,children:[node,right]};
      }
      if(!level&&peek()==='?'){
        take();const yes=read(0);require(':');
        node={op:'?:',children:[node,yes,read(0)]};
      }
      return node;
    }
    const tree=expression();
    if(at!==tokens.length)throw Error('多余的符号 '+peek());
    return tree;
  }

  function compile(expression,signals,options={}){
    if(typeof expression!=='string'||!expression.trim())throw Error('请填写表达式');
    const input=signals instanceof Map?signals:new Map(signals.map(s=>[s.name,s]));
    const dst=Number(options.width||0);
    if(dst)bits(dst);
    const settings=options.mode||'hdl',policy=options.policy||'sv';
    if(!['hdl','dsp'].includes(settings)||!['sv','grow','truncate','saturate'].includes(policy))throw Error('数值模式无效');
    const dsp=settings==='dsp',grow=policy==='grow'||policy==='saturate'||dsp;
    const precision=options.precision||'fixed';
    const floating=dsp&&precision==='float';
    const plan=[],notes=new Set(),sources=new Set();
    const fraction=value=>{
      const k=Number(value??0);if(!Number.isInteger(k)||k<0||k>1048576)throw Error('定点小数位无效');return k;
    };
    function emit(op,list,w,sign=false,extra={}){
      const inst={op,args:list.map(n=>n.pos),width:bits(w),signed:!!sign,float:false,fraction:0,...extra,pos:plan.length};
      plan.push(inst);return inst;
    }
    function cast(a,n,sign,extend=sign&&a.signed){
      if(a.width===n&&sign===a.signed)return a;
      if(a.fill)return emit('const',[],n,sign,{literal:a.fill.repeat(n)});
      return emit('cast',[a],n,sign,{extend,fraction:a.fraction});
    }
    function align(a,f){
      if(f===a.fraction)return a;
      const shift=f-a.fraction;
      if(shift<0)notes.add('右移会舍去低位');
      return emit('align',[a],Math.max(1,a.width+shift),a.signed,{shift,fraction:f});
    }
    const compare=op=>['==','!=','===','!==','<','<=','>','>='].includes(op);
    const arithmetic=op=>['+','-','*','/','%','min','max','abs'].includes(op);
    const bool=op=>['&&','||','!'].includes(op);
    const bitwise=op=>['&','^','|','~','~^','^~'].includes(op);
    const shift=op=>['>>>','>>','<<','<<<'].includes(op);
    const root=parse(expression,input);
    function infer(node){
      const {op}=node;
      const list=(node.children||[]).map(infer),[a,b,c]=list;
      let sign=false,size=1,frac=0,float=false,dimensions;
      if(op==='pin'){
        const signal=input.get(node.name);sources.add(node.name);
        const axes=options.layout?.[node.name]||signal.dimensions;
        size=bits(signal.bits);
        dimensions=shape(axes,size);
        const prefs=options.inputs?.[node.name];
        const type=prefs?.type||options.inputType||'auto';
        sign=type==='signed'||type==='auto'&&(signal.signed===true||signal.encoding==='signed');
        float=dsp&&(type==='float'||type==='auto'&&signal.encoding==='float');
        if(float&&![32,64].includes(size))throw Error(node.name+' 浮点输入须为 32 或 64 位');
        frac=dsp&&!float?fraction(prefs?.fraction??options.inputFraction??signal.fraction):0;
        if(frac>size)throw Error('输入小数位超出 '+node.name+' 的位宽');
      }else if(op==='const'){
        sign=!!node.signed;size=node.width;float=!!node.float;
        if(float&&!dsp)throw Error('浮点常量请在 DSP 模式使用');
        if(node.loss)notes.add('常量已按声明位宽截断');
      }else if(op==='slice'){
        if(a.invalidShape)throw Error('无可选择的位段');
        const indices=select(a.dimensions,node.a,node.b);
        size=indices.length;node.indices=indices;
        dimensions=node.range?[[size-1,0]]:a.dimensions.slice(1);
        if(!dimensions.length)dimensions=[[size-1,0]];
      }else if(op==='repl'){size=a.width*node.n;}
      else if(op==='join'){size=list.reduce((t,x)=>t+x.width,0);}
      else if(op==='signed'||op==='unsigned'){size=a.width;sign=op==='signed';frac=a.fraction;}
      else if(op==='float'){
        if(!dsp)throw Error('请选择 DSP 模式');
        float=true;size=64;sign=true;
      }else if(compare(op)||bool(op)||bitwise(op)&&!b&&op!=='~'){size=1;}
      else if(shift(op)){size=a.width;sign=a.signed;frac=a.fraction;}
      else if(arithmetic(op)||bitwise(op)||op==='?:'){
        const x=c?b:a,y=c||b;
        sign=x.signed&&(!y||y.signed);
        if(dsp&&arithmetic(op)&&(floating||x.float||y?.float)){size=64;float=true;sign=true;}
        else if(!y){size=x.width+(grow&&op==='-'?1:0);frac=x.fraction;}
        else if(op==='*'&&grow){size=x.width+y.width;frac=x.fraction+y.fraction;}
        else{
          frac=Math.max(x.fraction,y.fraction);
          size=Math.max(x.width+frac-x.fraction,y.width+frac-y.fraction);
          if(grow&&['+','-'].includes(op))size++;
          if(dsp&&op==='/'){frac=fraction(options.fraction??Math.max(x.fraction,y.fraction));size=x.width+frac+y.fraction;}
        }
      }else throw Error('运算未定义 '+op);
      return Object.assign(node,{width:bits(size),signed:!!sign,float,fraction:frac,dimensions:dimensions||[[size-1,0]]});
    }
    infer(root);
    function build(node,context=0,forceUnsigned=false){
      const {op,width:w,signed,fraction:f,children=[]}=node;
      const [a,b,c]=children,whole=Math.max(context,w),sign=signed&&!forceUnsigned;
      if(op==='const')return emit('const',[],w,signed,{literal:node.literal,fill:node.fill,float:node.float});
      if(op==='pin')return emit('pin',[],w,signed,{name:node.name,pin:input.get(node.name).id,fraction:f,float:node.float});
      if(op==='slice')return emit('slice',[build(a)],w,false,{indices:node.indices});
      if(op==='join'||op==='repl')return emit(op,children.map(x=>build(x)),w);
      if(op==='signed'||op==='unsigned')return emit('cast',[build(a)],w,signed,{extend:false,fraction:f});
      if(op==='float')return emit('float',[build(a)],64,true,{float:true});
      if(bool(op))return emit(op,children.map(n=>build(n)),1);
      if(bitwise(op)&&!b&&op!=='~')return emit(op,[build(a)],1);
      if(shift(op)){
        const x=cast(build(a,whole,!sign),whole,sign);
        const y=cast(build(b),b.width,false);
        return emit(op==='<<<'?'<<':op,[x,y],whole,sign,{fraction:f});
      }
      if(op==='?:'){
        const x=cast(align(build(b,whole,!sign),f),whole,sign);
        const y=cast(align(build(c,whole,!sign),f),whole,sign);
        return emit(op,[build(a),x,y],whole,sign,{fraction:f});
      }
      if(node.float||compare(op)&&(a.float||b.float)&&!['===','!=='].includes(op)){
        return emit(op,children.map(n=>build(n)),w,signed,{float:node.float,real:true});
      }
      if(!b){
        const x=cast(build(a,whole,!sign),whole,sign);
        if(op==='+')return x;
        if(op==='-'&&policy==='saturate'&&node===root)return emit(op,[x],whole,true,{fraction:f});
        if(op==='-'&&grow&&!sign)notes.add('无符号负值会按位宽回绕');
        return emit(op,[x],whole,sign,{fraction:f});
      }
      const check=compare(op),useSign=check?a.signed&&b.signed:sign;
      const frac=Math.max(a.fraction,b.fraction);
      const common=check?Math.max(a.width+frac-a.fraction,b.width+frac-b.fraction):whole;
      let x=build(a,dsp?0:common,!useSign),y=build(b,dsp?0:common,!useSign);
      if(dsp&&op==='/')x=align(x,f+b.fraction);
      else if(dsp&&op!=='*'){x=align(x,frac);y=align(y,frac);}
      x=cast(x,common,useSign);y=cast(y,common,useSign);
      if(op==='~^'||op==='^~')return emit('~',[emit('^',[x,y],whole,sign)],whole,sign);
      return emit(op==='=='?'eq':op==='!='?'ne':op,[x,y],check?1:whole,sign||op==='-'&&policy==='saturate'&&node===root,{fraction:f});
    }

    let out=build(root,!grow&&dst?dst:0);
    const outputSign=options.outputType==='unsigned'?false:options.outputType==='signed'?true:root.signed;
    if(dsp&&floating){
      const n=dst||64;
      if(![32,64].includes(n))throw Error('浮点结果需要 32 或 64 位');
      out=emit('float',[out],n,true,{float:true});
      if(n===32)notes.add('浮点结果按 IEEE 单精度舍入');
      if(plan.some(x=>x.op==='pin'&&!x.float&&x.width>53))notes.add('超过 53 位的整数转双精度可能舍入');
    }else{
      const frac=dsp?fraction(options.fraction??out.fraction):0;
      if(out.float){
        out=emit('quant',[out],Math.max(dst||32,64,frac+1),outputSign,{fraction:frac});
        notes.add('浮点转整数舍弃小数余量');
      }else if(frac!==out.fraction)out=align(out,frac);
      const size=policy==='grow'?out.width:dst||(policy==='saturate'&&root.children?.length?
        Math.max(...root.children.map(n=>n.width)):out.width);
      if(frac>size)throw Error('结果小数位超出结果位宽');
      if(policy==='saturate'){
        out=emit('sat',[out],size,outputSign,{fraction:frac});
        notes.add('超出结果范围时饱和到最近端点');
      }else{
        if(size<out.width)notes.add('结果仅保留低 '+size+' 位');
        if(!grow&&plan.some(op=>['+','-','*'].includes(op.op)))notes.add('按表达式位宽计算，溢出会回绕');
        if(size!==out.width||outputSign!==out.signed)out=emit('cast',[out],size,outputSign,{extend:out.signed,fraction:frac});
      }
    }
    let dimensions=options.reshape?shape(options.reshape,out.width):
      root.width===out.width?root.dimensions:[[out.width-1,0]];
    if(options.axes?.length||options.flip?.length||options.byteSwap){
      const order=permutation(dimensions,options.axes,options.flip,options.byteSwap);
      dimensions=order.dimensions;
      out=emit('slice',[out],out.width,out.signed,{indices:order.indices,float:out.float,fraction:out.fraction});
    }
    if(plan.reduce((n,s)=>n+s.width,0)>16*1024*1024)throw Error('表达式展开超出临时空间，请拆成多个信号');
    const get=fn=>evaluate(plan,fn);
    return {plan,expression,options,bits:out.width,signed:out.signed,fraction:out.fraction,
      encoding:out.float?'float':out.signed?'signed':'unsigned',dimensions,sources:[...sources],notes:[...notes],read:get,
      get(fn){
        const word=get(name=>{
          const v=fn(name);
          if(typeof v==='string')return v;
          return v&&Array.from(v,x=>x===0||x===1?x:x==='z'?'z':'x').reverse().join('');
        });
        return Array.from(word,x=>x==='0'?0:x==='1'?1:x).reverse();
      }};
  }
  return {shape,display,width,select,permutation,literal,evaluate,compile,integer,number,fp};
});
