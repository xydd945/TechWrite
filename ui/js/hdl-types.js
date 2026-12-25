const baseBits=new Map([['bit',1],['wire',1],['logic',1],['reg',1],['byte',8],['shortint',16],
  ['int',32],['integer',32],['longint',64],['time',64],['shortreal',32],['real',64]]);
export const clean=v=>String(v??'').replace(/^\d+\s+/, '');
export function packedBits(type, aliases=new Map()) {
  let raw=String(type||'');
  const used=new Set();
  for (;;) {
    const ref=/^(\d+)\s+/.exec(raw)?.[1];
    if (!ref || used.has(ref) || !aliases.has(ref)) break;
    used.add(ref);
    raw=aliases.get(ref);
    if (typeof raw!=='string') return null;
  }
  // Preserve the exact type in the UI for structs, unpacked arrays, enums
  // and opaque interfaces. Never infer a scalar width from an unknown type.
  raw=raw.replace(/\b(?:signed|unsigned)\b/g,'').replace(/\s+/g,'');
  const base=/^(\w+)((?:\[-?\d+:-?\d+\])*)$/.exec(raw);
  let width=base && baseBits.get(base[1]);
  if (!width) return null;
  for (const match of base[2].matchAll(/\[(-?\d+):(-?\d+)\]/g)) {
    width*=Math.abs(Number(match[1])-Number(match[2]))+1;
    if (!Number.isSafeInteger(width)) return null;
  }
  return width;
}

const ops={Add:'+',Subtract:'-',Multiply:'*',Divide:'/',BinaryAnd:'&',BinaryOr:'|',BinaryXor:'^',
  LogicalAnd:'&&',LogicalOr:'||',Equality:'==',Inequality:'!=',LogicalNot:'!',BitwiseNot:'~',
  UnaryMinus:'-',UnaryPlus:'+',LessThan:'<',GreaterThan:'>',LogicalShiftLeft:'<<',LogicalShiftRight:'>>'};

// Use elaborated connections (positional, implicit and .* included). Unknown
// expression kinds keep their name instead of inventing a net to jump to.
export function connectionText(e) {
  if (!e) return '';
  switch(e.kind) {
    case 'NamedValue': case 'HierarchicalValue': return clean(e.symbol);
    case 'Assignment': return connectionText(e.left);
    case 'Conversion': return connectionText(e.operand);
    case 'RangeSelect': {
      const sep=e.selectionKind==='IndexedUp'?'+:':e.selectionKind==='IndexedDown'?'-:':':';
      return connectionText(e.value)+'['+connectionText(e.left)+sep+connectionText(e.right)+']';
    }
    case 'MemberAccess': return connectionText(e.value)+'.'+clean(e.member);
    case 'ElementSelect': return connectionText(e.value)+'['+connectionText(e.selector)+']';
    case 'Concatenation': return '{'+(e.operands||[]).map(connectionText).join(', ')+'}';
    case 'BinaryOp': return '('+connectionText(e.left)+' '+(ops[e.op]||e.op)+' '+connectionText(e.right)+')';
    case 'UnaryOp': return (ops[e.op]||e.op)+connectionText(e.operand);
    case 'EmptyArgument': return '';
    default: return String(e.constant??(typeof e.value!=='object'?e.value:null)??e.kind??'');
  }
}
