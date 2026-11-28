import {add,sub,dot,mul,cross2} from '../phase03-3d-prototype/solid.mjs';

const visible=line=>line.kind==='outline'||line.kind==='edge';
const length=line=>Math.hypot(...sub(line.to,line.from));
function pieces(line,against,tol,checkKind){
  const n=length(line);
  if(n<=tol)return [];
  const u=mul(sub(line.to,line.from),1/n);
  const matches=against.flatMap(other=>{
    if(length(other)<=tol)return [];
    const d=mul(sub(other.to,other.from),1/length(other));
    if(Math.abs(cross2(u,d))>0.09||
        [other.from,other.to].some(p=>Math.abs(cross2(u,sub(p,line.from)))>tol))return [];
    const [a,b]=[other.from,other.to].map(p=>dot(sub(p,line.from),u)).sort((a,b)=>a-b);
    return b>0&&a<n?[{a:Math.max(0,a),b:Math.min(n,b),same:checkKind(line,other)}]:[];
  });
  const stops=[...new Set([0,n,...matches.flatMap(m=>[m.a,m.b])])].sort((a,b)=>a-b),out=[];
  for(let i=1;i<stops.length;i++){
    const a=stops[i-1],b=stops[i];
    const covering=matches.filter(m=>m.a<=(a+b)/2&&m.b>=(a+b)/2);
    if(covering.some(m=>m.same))continue;
    out.push({kind:line.kind,from:add(line.from,mul(u,a)),to:add(line.from,mul(u,b)),
      wrongVisibility:covering.length>0});
  }
  return out;
}
export function visibleFirst(drawing){
  const solids=drawing.lines.filter(visible);
  return {...drawing,lines:[...solids,...drawing.lines.filter(l=>l.kind==='hidden').flatMap(line=>
    pieces(line,solids,1e-7,()=>true).map(({wrongVisibility,...remaining})=>remaining))]};
}
const box=lines=>[0,1].map(i=>{
  const values=lines.flatMap(l=>[l.from[i],l.to[i]]);
  return [Math.min(...values),Math.max(...values)];
});
export function compareEvidence(input,output,tolerance){
  if(input.view!==output.view||input.unit!==output.unit)throw Error('Incompatible view frames');
  if(!Number.isFinite(tolerance)||tolerance<=0)throw Error('Invalid tolerance');
  const model=visibleFirst(output).lines;
  const known=input.lines.filter(l=>visible(l)||l.kind==='hidden');
  const same=(a,b)=>visible(a)===visible(b);
  const missing=known.flatMap(line=>pieces(line,model,tolerance,same)).filter(l=>length(l)>tolerance);
  const extra=model.flatMap(line=>pieces(line,known,tolerance,same)).filter(l=>length(l)>tolerance&&
    (l.kind!=='hidden'||input.hiddenComplete||l.wrongVisibility));
  const visibility=missing.filter(p=>p.wrongVisibility);
  const outline=missing.filter(p=>p.kind==='outline');
  const expected=box(known.filter(visible)),actual=box(model.filter(visible));
  const bboxError=Math.max(...expected.flatMap((axis,i)=>axis.map((p,j)=>Math.abs(p-actual[i][j]))));
  const score=missing.reduce((sum,l)=>sum+length(l),0)+extra.reduce((sum,l)=>sum+length(l),0)+bboxError;
  return {view:input.view,tolerance,passed:!missing.length&&!extra.length&&bboxError<=tolerance,
    missing,extra,visibility,outline,bboxError,score,hiddenComplete:input.hiddenComplete};
}
