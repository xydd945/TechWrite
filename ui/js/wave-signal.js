/* Pure waveform operations, shared by the lab worker and regression tests.
   All vectors are unsigned, little endian; null represents unknown. */
(function(root){
  'use strict';
  const vector=(n,w)=>Array.from({length:w},(_,i)=>Number(n>>BigInt(i)&1n));
  function number(v){
    if(!v || v.some(b=>b!==0&&b!==1)) return null;
    return BigInt('0b'+Array.from(v).reverse().join(''));
  }
  function literal(raw,width){
    let s=String(raw).trim().replaceAll('_','').toLowerCase();
    if(/^[xz]$/.test(s))return Array(width||1).fill(s);
    if(/^0b[01xz]+$/.test(s)){
      const a=Array.from(s.slice(2)).reverse().map(b=>/[xz]/.test(b)?b:Number(b));
      if(width && a.length>width)throw Error('二进制值超出位宽');
      while(a.length<width)a.push(0);
      return a;
    }
    if(!/^(?:0x[0-9a-f]+|0o[0-7]+|[0-9]+)$/.test(s))throw Error('非法常量 '+s);
    const n=BigInt(s);
    if(width && n>>BigInt(width))throw Error('值超出位宽');
    return vector(n,width||Math.max(1,n.toString(2).length));
  }
  const operators=['||','&&','|','^','&','== !=','< <= > >=','<< >>','+ -','* / %'];
  const prec=new Map(operators.flatMap((s,i)=>s.split(' ').map(op=>[op,i+1])));
  const unknown=w=>Array(w).fill('x');
  function binary(op,a,b,w){
    if(['|','^','&'].includes(op)){
      return Array.from({length:w},(_,i)=>{
        const x=i<a.length?a[i]:0,y=i<b.length?b[i]:0;
        if(op==='&' && (x===0||y===0))return 0;
        if(op==='|' && (x===1||y===1))return 1;
        if(![0,1].includes(x)||![0,1].includes(y))return 'x';
        return op==='&'?x&y:op==='|'?x|y:x^y;
      });
    }
    const x=number(a),y=number(b);
    if(op==='&&' && (x===0n||y===0n))return [0];
    if(op==='||' && (x||y))return [1];
    if(x==null||y==null||(!y && (op==='/'||op==='%')))return unknown(w);
    switch(op){
      case '+':return vector(x+y,w);
      case '-':return vector(x-y,w);
      case '*':return vector(x*y,w);
      case '/':return vector(x/y,w);
      case '%':return vector(x%y,w);
      case '<<':return vector(y>=w?0n:x<<y,w);
      case '>>':return vector(y>=w?0n:x>>y,w);
      case '==':return [Number(x===y)];
      case '!=':return [Number(x!==y)];
      case '>':return [Number(x>y)];
      case '<':return [Number(x<y)];
      case '<=':return [Number(x<=y)];
      case '>=':return [Number(x>=y)];
      case '&&':return [Number(!!(x&&y))];
      case '||':return [Number(!!(x||y))];
    }
    throw Error('未知运算符');
  }
  function compile(text,signals){
    const tokens=[],rx=/\s*(?:("[^"\n]+")|([a-zA-Z_$][\w.$]*)|(0x[\da-f_]+|0b[01xz_]+|0o[0-7_]+|[\d_]+)|(<<|>>|&&|\|\||==|!=|>=|<=|[()\[\]:?~!^&|+*/<>%-]))/iy;
    text=text.trim();
    while(rx.lastIndex<text.length){
      const i=rx.lastIndex,m=rx.exec(text);
      if(!m)throw Error('无法识别第 '+(i+1)+' 个字符');
      tokens.push(m[0].trim());
    }
    let pos=0;
    const peek=()=>tokens[pos],take=()=>tokens[pos++];
    function eat(s){if(take()!==s)throw Error('缺少 '+s);}
    const byName=new Map(signals.map(s=>[s.name,s]));
    function expr(min){
      const token=take();
      if(!token)throw Error('缺少信号或常量');
      let a;
      if(token==='('){a=expr(0);eat(')');}
      else if(['~','!','-','+'].includes(token)){
        const v=expr(11);
        a={bits:token==='!'?1:v.bits,get:row=>{
          const x=v.get(row);
          if(token==='~')return x.map(b=>b===0?1:b===1?0:'x');
          const num=number(x);
          return token==='!'?[num==null?'x':Number(!num)]:num==null?unknown(v.bits):vector(token==='-'?-num:num,v.bits);
        }};
      }else if(/^\d/.test(token)){
        const value=literal(token);
        a={bits:value.length,get:()=>value};
      }else{
        const name=token.replace(/^"|"$/g,''),signal=byName.get(name);
        if(!signal)throw Error('未知信号 '+name);
        a={bits:signal.bits,get:row=>row(name)||unknown(signal.bits)};
      }
      while(peek()==='['){
        take();const h=Number(take()),l=peek()===':'?(take(),Number(take())):h;eat(']');
        if(!Number.isInteger(h)||!Number.isInteger(l)||h<l||l<0||h>=a.bits)throw Error('位选超出范围');
        const original=a;
        a={bits:h-l+1,get:r=>original.get(r).slice(l,h+1)};
      }
      while(prec.get(peek())>=min){
        const op=take(),left=a,right=expr(prec.get(op)+1);
        const bits=['==','!=','>','<','>=','<=','||','&&'].includes(op)?1:
          op==='<<'||op==='>>'?left.bits:Math.max(left.bits,right.bits);
        a={bits,get:r=>binary(op,left.get(r),right.get(r),bits)};
      }
      if(!min && peek()==='?'){
        take();const c=a,t=expr(0);eat(':');const f=expr(0),bits=Math.max(t.bits,f.bits);
        a={bits,get:r=>{
          const test=number(c.get(r));
          if(test==null)return unknown(bits);
          const v=(test?t:f).get(r);
          return Array.from({length:bits},(_,i)=>v[i]??0);
        }};
      }
      return a;
    }
    const compiled=expr(0);
    if(pos!==tokens.length)throw Error('多余的符号 '+peek());
    return compiled;
  }
  // One-sided coherent-gain corrected spectrum. Zero padding changes
  // bin spacing, not the sample rate or the time span of the measurement.
  function fft(values,rate,hann=true){
    const count=values.length;
    if(count<4||!Number.isFinite(rate)||rate<=0)throw Error('至少需要 4 个等间隔采样点和正采样率');
    const n=2**Math.ceil(Math.log2(count)),re=new Float64Array(n),im=new Float64Array(n);
    // Separate DC before windowing. Otherwise the mean alone places
    // a large artificial peak in the first non-zero bin of a Hann FFT.
    let gain=0,mean=0;
    for(const value of values){
      if(!Number.isFinite(value))throw Error('选区含 X/Z 或非法数据，请缩小选区');
      mean+=value/count;
    }
    for(let i=0;i<count;i++){
      const weight=hann ? .5-.5*Math.cos(2*Math.PI*i/count):1;
      gain+=weight;re[i]=(values[i]-mean)*weight;
    }
    for(let i=1,j=0;i<n;i++){
      let bit=n>>1;
      for(;j&bit;bit>>=1)j^=bit;
      j^=bit;
      if(i<j)[re[i],re[j]]=[re[j],re[i]];
    }
    for(let m=2;m<=n;m*=2){
      for(let j=0;j<m/2;j++){
        const angle=-Math.PI*2*j/m,wr=Math.cos(angle),wi=Math.sin(angle);
        for(let a=j;a<n;a+=m){
          const b=a+m/2,x=wr*re[b]-wi*im[b],y=wr*im[b]+wi*re[b];
          re[b]=re[a]-x;im[b]=im[a]-y;re[a]+=x;im[a]+=y;
        }
      }
    }
    const bins=new Float64Array(n/2+1);
    let peak=1;
    for(let i=0;i<bins.length;i++){
      bins[i]=Math.hypot(re[i],im[i])*(i===0||i===n/2?1:2)/gain;
      if(i>0 && bins[i]>bins[peak])peak=i;
    }
    bins[0]=Math.abs(mean);
    return {bins,peak,step:rate/n};
  }
  const api={compile,fft,literal,number};
  if(typeof module==='object'&&module.exports)module.exports=api;
  else if(root.document)root.SF.waveSignal=api;
  else root.onmessage=e=>{
    try{
      const result=fft(e.data.samples,e.data.rate,e.data.hann);
      root.postMessage(result,[result.bins.buffer]);
    }catch(error){root.postMessage({error:error.message});}
  };
})(globalThis);
