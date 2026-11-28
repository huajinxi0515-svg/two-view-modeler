import {compareEvidence} from '../experiments/phase03-1/evidence.mjs';

const tau=2*Math.PI;
const turn=angle=>((angle%tau)+tau)%tau;
const angleEpsilon=1e-10;
const geometryEpsilon=1e-9; // De-duplicate equivalent kernel edges, independently of comparison tolerance.
const visible=kind=>kind!=='hidden';
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const pointValid=point=>Array.isArray(point)&&point.length===2&&point.every(Number.isFinite);

function circleValid({center,radius,startAngle,sweepAngle}){
  return pointValid(center)&&Number.isFinite(radius)&&radius>0&&Number.isFinite(startAngle)&&
    Number.isFinite(sweepAngle)&&sweepAngle>0&&sweepAngle<=tau+angleEpsilon;
}

function intervals({startAngle,sweepAngle}){
  if(sweepAngle>=tau-angleEpsilon)return [[0,tau]];
  const start=turn(startAngle),end=start+sweepAngle;
  return end>tau?[[start,tau],[0,end-tau]]:[[start,end]];
}

function union(ranges){
  const result=[];
  for(const [a,b] of ranges.slice().sort((p,q)=>p[0]-q[0])){
    const last=result.at(-1);
    if(last&&a<=last[1]+angleEpsilon)last[1]=Math.max(last[1],b);
    else result.push([a,b]);
  }
  return result;
}

function subtract(source,against){
  return source.flatMap(([start,end])=>{
    const result=[];
    let cursor=start;
    for(const [a,b] of against){
      if(b<=cursor||a>=end)continue;
      if(a>cursor+angleEpsilon)result.push([cursor,a]);
      cursor=Math.max(cursor,b);
    }
    if(end>cursor+angleEpsilon)result.push([cursor,end]);
    return result;
  });
}

function throughSeam(ranges){
  const last=ranges.at(-1);
  return ranges.length>1&&ranges[0][0]===0&&last[1]===tau?
    [...ranges.slice(1,-1),[last[0],tau+ranges[0][1]]]:ranges;
}

const length=ranges=>ranges.reduce((sum,[a,b])=>sum+b-a,0);
const supportDistance=(a,b)=>distance(a.center,b.center)+Math.abs(a.radius-b.radius);
const circlePoint=({center:[x,y],radius},angle)=>[x+radius*Math.cos(angle),y+radius*Math.sin(angle)];

function arc(group,[start,end],kind,withPoints=false){
  const geometry={kind,geometry:'CIRCLE',center:group.center,radius:group.radius,
    startAngle:turn(start),sweepAngle:end-start};
  if(!withPoints)return geometry;
  const count=Math.max(2,Math.ceil(64*(end-start)/tau));
  return {...geometry,points:Array.from({length:count+1},(_,i)=>circlePoint(group,start+(end-start)*i/count))};
}

function distanceToPath(point,path){
  let nearest=Infinity;
  for(let i=1;i<path.length;i++){
    const [ax,ay]=path[i-1],[bx,by]=path[i];
    const dx=bx-ax,dy=by-ay;
    const length=dx*dx+dy*dy;
    const t=length?Math.max(0,Math.min(1,((point[0]-ax)*dx+(point[1]-ay)*dy)/length)):0;
    nearest=Math.min(nearest,distance(point,[ax+t*dx,ay+t*dy]));
  }
  return nearest;
}

function pathMatches(a,b,tolerance){
  return a.geometry===b.geometry&&a.points.every(point=>distanceToPath(point,b.points)<=tolerance)&&
    b.points.every(point=>distanceToPath(point,a.points)<=tolerance);
}

export function normalizeCurves(curves){
  const circles=[],sampled=[],invalid=[];
  let overlaps=0,visibleOverrides=0;
  for(const curve of curves){
    if(!['edge','outline','hidden'].includes(curve.kind)){
      invalid.push(curve);
      continue;
    }
    if(curve.geometry!=='CIRCLE'){
      if(!curve.points||curve.points.length<2||!curve.points.every(pointValid)||
        !curve.points.some(point=>distance(point,curve.points[0])>0))invalid.push(curve);
      else sampled.push(curve);
      continue;
    }
    if(!circleValid(curve)){
      invalid.push(curve);
      continue;
    }
    let group=circles.find(other=>supportDistance(other,curve)<=geometryEpsilon);
    if(!group){
      group={center:curve.center,radius:curve.radius,edge:[],hidden:[]};
      circles.push(group);
    }
    const kind=visible(curve.kind)?'edge':'hidden',ranges=intervals(curve);
    if(length(subtract(ranges,group[kind]))<length(ranges)-angleEpsilon)overlaps++;
    group[kind]=union([...group[kind],...ranges]);
  }
  for(const group of circles){
    const hidden=subtract(group.hidden,group.edge);
    if(length(hidden)<length(group.hidden)-angleEpsilon)visibleOverrides++;
    group.hidden=hidden;
  }
  const paths=[];
  for(const curve of sampled.sort((a,b)=>Number(visible(b.kind))-Number(visible(a.kind)))){
    const same=paths.find(other=>pathMatches(curve,other,geometryEpsilon));
    if(same){
      if(visible(curve.kind)===visible(same.kind))overlaps++;
      else visibleOverrides++;
    }else paths.push(curve);
  }
  return {circles,sampled:paths,invalid,overlaps,visibleOverrides};
}

export function displayCurves(curves){
  const {circles,sampled}=normalizeCurves(curves);
  // Join fragments through the periodic seam before generating display samples.
  const each=(group,kind)=>throughSeam(group[kind]).map(range=>arc(group,range,kind,true));
  return [...sampled,...circles.flatMap(group=>[...each(group,'edge'),...each(group,'hidden')])];
}

function matching(sources,targets,difference,tolerance,exactTolerance=-1){
  const choices=sources.map(source=>targets.map((target,index)=>({index,difference:difference(source,target)}))
    .filter(choice=>choice.difference<=tolerance).sort((a,b)=>a.difference-b.difference));
  const exact=choices.flatMap((items,source)=>items.filter(item=>item.difference<=exactTolerance)
    .map(item=>({...item,source}))).sort((a,b)=>a.difference-b.difference);
  const assigned=new Map(),lockedSources=new Set(),lockedTargets=new Set();
  // Preserve equivalent supports before assigning nearby circles one-to-one.
  for(const {index,source} of exact){
    if(lockedTargets.has(index)||lockedSources.has(source))continue;
    assigned.set(index,source);
    lockedTargets.add(index);
    lockedSources.add(source);
  }
  const match=(source,seen)=>{
    for(const {index} of choices[source]){
      if(lockedTargets.has(index)||seen.has(index))continue;
      seen.add(index);
      if(!assigned.has(index)||match(assigned.get(index),seen)){
        assigned.set(index,source);
        return true;
      }
    }
    return false;
  };
  for(const source of sources.keys())if(!lockedSources.has(source))match(source,new Set());
  return {bySource:new Map([...assigned].map(([target,source])=>[source,target])),byTarget:assigned};
}

function compareArcs(source,target,tolerance,includeUnspecifiedHidden){
  const missing=[],wrongVisibility=[];
  for(const [kind,opposite] of [['edge','hidden'],['hidden','edge']]){
    const gaps=subtract(source[kind],target?.[kind]??[]);
    const incorrect=subtract(gaps,subtract(gaps,target?.[opposite]??[]));
    if(kind==='edge'||includeUnspecifiedHidden){
      // Merge the residual through zero before applying the same distance tolerance.
      for(const range of throughSeam(gaps)){
        if(!target||length([range])*source.radius>tolerance)missing.push(arc(source,range,kind));
      }
    }
    for(const range of throughSeam(incorrect))if(length([range])*source.radius>tolerance)wrongVisibility.push(arc(source,range,kind));
  }
  return {missing,wrongVisibility};
}

function curveDifferences(input,output,tolerance){
  const a=normalizeCurves(input.curves??[]),b=normalizeCurves(output.curves??[]);
  const match=matching(a.circles,b.circles,supportDistance,tolerance,geometryEpsilon);
  const forwards=a.circles.map((circle,i)=>compareArcs(circle,b.circles[match.bySource.get(i)],tolerance,true));
  const backwards=b.circles.map((circle,i)=>compareArcs(circle,a.circles[match.byTarget.get(i)],tolerance,input.hiddenComplete));
  const samples=matching(a.sampled,b.sampled,(p,q)=>pathMatches(p,q,tolerance)?0:Infinity,tolerance);
  const missing=forwards.flatMap(result=>result.missing);
  const extra=backwards.flatMap(result=>result.missing);
  const visibility=forwards.flatMap(result=>result.wrongVisibility);
  for(const [i,curve] of a.sampled.entries()){
    const expected=b.sampled[samples.bySource.get(i)];
    if(!expected)missing.push(curve);
    else if(visible(curve.kind)!==visible(expected.kind))visibility.push(curve);
  }
  for(const [i,curve] of b.sampled.entries())
    if(!samples.byTarget.has(i)&&(visible(curve.kind)||input.hiddenComplete))extra.push(curve);
  return {missing,extra,visibility,invalid:[...a.invalid,...b.invalid],
    overlaps:{input:a.overlaps,output:b.overlaps},visibleOverrides:{input:a.visibleOverrides,output:b.visibleOverrides}};
}

function visibleBounds(drawing){
  const points=drawing.lines.filter(line=>visible(line.kind)).flatMap(line=>[line.from,line.to]);
  for(const curve of drawing.curves??[]){
    if(!visible(curve.kind))continue;
    if(curve.geometry==='CIRCLE'&&circleValid(curve)){
      for(const [a,b] of intervals(curve)){
        const extrema=[0,tau/4,tau/2,3*tau/4,tau].filter(angle=>a<=angle&&angle<=b);
        points.push(...[a,b,...extrema].map(angle=>circlePoint(curve,angle)));
      }
    }else if(curve.geometry!=='CIRCLE')points.push(...(curve.points??[]).filter(pointValid));
  }
  return points.length?[0,1].flatMap(axis=>{
    const values=points.map(point=>point[axis]);
    return [Math.min(...values),Math.max(...values)];
  }):null;
}

export function compareProjection(input,output,tolerance){
  const lines=compareEvidence(input,output,tolerance);
  if(!input.curves?.length&&!output.curves?.length)return lines;
  const curves=curveDifferences(input,output,tolerance);
  const a=visibleBounds(input),b=visibleBounds(output);
  const bboxError=a&&b?Math.max(...a.map((value,i)=>Math.abs(value-b[i]))):a||b?Infinity:0;
  const passed=!lines.missing.length&&!lines.extra.length&&
    !curves.missing.length&&!curves.extra.length&&!curves.visibility.length&&!curves.invalid.length&&bboxError<=tolerance;
  const score=lines.missing.concat(lines.extra).reduce((sum,line)=>sum+distance(line.from,line.to),0)+bboxError+
    curves.missing.concat(curves.extra,curves.visibility).reduce((sum,c)=>sum+
      (c.geometry==='CIRCLE'?c.radius*c.sweepAngle:c.points.slice(1).reduce((n,p,i)=>n+distance(p,c.points[i]),0)),0);
  return {...lines,passed,bboxError,score,curves};
}
