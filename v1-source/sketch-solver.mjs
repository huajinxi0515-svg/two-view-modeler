// Small 2D sketches. Distances use drawing units and angles use radians.
const sub=(a,b)=>a.map((x,i)=>x-b[i]);
const dot=(a,b)=>a.reduce((sum,x,i)=>sum+x*b[i],0);
const cross=(a,b)=>a[0]*b[1]-a[1]*b[0];
const norm=a=>Math.hypot(...a);
const tau=2*Math.PI;
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
const positive=a=>(a%tau+tau)%tau;
const angle=(u,v)=>Math.atan2(cross(u,v),dot(u,v));
const unit=v=>v.map(x=>x/Math.max(norm(v),1e-12));

export function intersectLines(a,b,c,d,tolerance=1e-9){
  const u=sub(b,a),v=sub(d,c),gap=sub(c,a),det=cross(u,v);
  if(!norm(u)||!norm(v))return {kind:'degenerate'};
  if(Math.abs(det)<=tolerance*norm(u)*norm(v))
    return {kind:Math.abs(cross(gap,unit(u)))<=tolerance?'collinear':'parallel'};
  const t=cross(gap,v)/det,s=cross(gap,u)/det;
  return {kind:'intersection',point:a.map((x,i)=>x+t*u[i]),t,s,
    onSegments:[t,s].every(x=>x>=-tolerance&&x<=1+tolerance)};
}

function jacobian(fn,values){
  const rows=fn(values).map(()=>[]);
  values.forEach((value,i)=>{
    const h=1e-6*Math.max(1,Math.abs(value)),a=values.slice(),b=values.slice();
    a[i]+=h;b[i]-=h;
    const plus=fn(a),minus=fn(b);
    rows.forEach((row,j)=>row.push((plus[j]-minus[j])/(2*h)));
  });
  return rows;
}

function independent(rows,basis=[]){
  for(const row of rows){
    const length=norm(row);
    if(length<1e-9)continue;
    let remaining=row.map(x=>x/length);
    for(let pass=0;pass<2;pass++)for(const axis of basis){
      const along=dot(remaining,axis);
      remaining=remaining.map((x,i)=>x-along*axis[i]);
    }
    const size=norm(remaining);
    if(size>1e-6)basis.push(remaining.map(x=>x/size));
  }
  return basis;
}

function linearStep(jacobian,residual,lambda,n){
  const a=Array.from({length:n},(_,i)=>Array.from({length:n+1},(_,j)=>j===i?lambda:0));
  for(const [k,row] of jacobian.entries())for(let i=0;i<n;i++){
    for(let j=0;j<n;j++)a[i][j]+=row[i]*row[j];
    a[i][n]-=row[i]*residual[k];
  }
  for(let i=0;i<n;i++){
    let pivot=i;
    for(let j=i+1;j<n;j++)if(Math.abs(a[j][i])>Math.abs(a[pivot][i]))pivot=j;
    [a[i],a[pivot]]=[a[pivot],a[i]];
    if(Math.abs(a[i][i])<1e-17)return null;
    for(let j=i+1;j<n;j++){
      const weight=a[j][i]/a[i][i];
      for(let k=i;k<=n;k++)a[j][k]-=weight*a[i][k];
    }
  }
  const delta=new Array(n).fill(0);
  for(let i=n-1;i>=0;i--)delta[i]=(a[i][n]-dot(a[i].slice(0,n),delta))/a[i][i];
  return delta;
}

function minimize(fn,start,tolerance){
  let values=start.slice(),residual=fn(values),lambda=1e-3;
  if(!values.length)return {values,residual,iterations:0};
  let iterations=0;
  for(;iterations<60&&residual.some(r=>Math.abs(r)>tolerance);iterations++){
    const delta=linearStep(jacobian(fn,values),residual,lambda,values.length);
    if(!delta||norm(delta)<1e-11)break;
    const candidate=values.map((x,i)=>x+delta[i]), next=fn(candidate);
    if(dot(next,next)<dot(residual,residual)){
      values=candidate;residual=next;lambda=Math.max(1e-10,lambda/4);
    }else lambda=Math.min(1e10,lambda*8);
  }
  return {values,residual,iterations};
}

function prepare(sketch){
  const {points=[],segments=[],circles=[],arcs=[],constraints=[]}=sketch;
  if(points.length>48||segments.length+circles.length+arcs.length>48||constraints.length>72)
    throw Error('Sketch exceeds the local solver limit.');
  const stocks=[...points,...segments,...circles,...arcs];
  if(stocks.some(e=>typeof e.id!=='string'||!e.id)||new Set(stocks.map(e=>e.id)).size!==stocks.length)
    throw Error('Geometry IDs must be unique.');
  const pt=new Map(points.map(p=>[p.id,p]));
  const ln=new Map(segments.map(s=>[s.id,s]));
  const cr=new Map([...circles,...arcs].map(c=>[c.id,c]));
  const get=(map,id)=>{if(!map.has(id))throw Error(`Unknown or incompatible entity: ${id}`);return map.get(id)};
  const isPoint=p=>Array.isArray(p)&&p.length===2&&p.every(x=>Number.isFinite(x)&&Math.abs(x)<=1e9);
  if(points.some(p=>!isPoint(p.xy))||circles.some(c=>!Number.isFinite(c.radius)||c.radius<=0||c.radius>1e9))
    throw Error('Invalid point or circle radius.');
  for(const s of segments){get(pt,s.start);get(pt,s.end);}
  circles.forEach(c=>get(pt,c.center));
  for(const arc of arcs){
    [arc.center,arc.start,arc.end].forEach(id=>get(pt,id));
    if(!['cw','ccw'].includes(arc.direction))throw Error('Arc direction must be cw or ccw.');
  }
  const origin=points[0]?.xy??[0,0];
  const scale=Math.max(1e-6,...points.map(p=>norm(sub(p.xy,origin))),...circles.map(c=>c.radius));
  const variables=[];
  const pointSlots=new Map(),radiusSlots=new Map();
  for(const p of points)if(!p.fixed){
    pointSlots.set(p.id,variables.length);
    variables.push({id:p.id,key:'x',initial:(p.xy[0]-origin[0])/scale},
      {id:p.id,key:'y',initial:(p.xy[1]-origin[1])/scale});
  }
  for(const c of circles)if(!c.fixedRadius){
    radiusSlots.set(c.id,variables.length);
    variables.push({id:c.id,key:'radius',initial:Math.log(c.radius/scale)});
  }
  if(variables.length>48)throw Error('Sketch exceeds the local variable limit.');
  const point=(x,id)=>{
    const p=get(pt,id),slot=pointSlots.get(id);
    return slot===undefined?sub(p.xy,origin).map(v=>v/scale):x.slice(slot,slot+2);
  };
  const segment=(x,id)=>{
    const s=get(ln,id);
    return [point(x,s.start),point(x,s.end)];
  };
  const direction=(x,id)=>{const [a,b]=segment(x,id);return sub(b,a)};
  const radius=(x,id)=>{
    const c=get(cr,id),slot=radiusSlots.get(id);
    if(c.start!==undefined)return norm(sub(point(x,c.start),point(x,c.center)));
    return slot===undefined?c.radius/scale:Math.exp(Math.max(-32,Math.min(32,x[slot])));
  };
  const signedDistance=(x,line,id)=>{
    const [a,b]=segment(x,line);
    return cross(unit(sub(b,a)),sub(point(x,id),a));
  };
  const sweep=(x,arc)=>{
    const center=point(x,arc.center);
    const radians=angle(sub(point(x,arc.start),center),sub(point(x,arc.end),center));
    return arc.direction==='cw'?-positive(-radians):positive(radians);
  };
  const curvePoint=(x,id,p)=>{
    const c=get(cr,id),center=point(x,c.center);
    return sub(point(x,p),center);
  };
  const touchesArc=(x,c)=>{
    const arc=get(cr,c.curve);
    if(!arcs.includes(arc))return true;
    const center=point(x,arc.center),start=sub(point(x,arc.start),center);
    const [a,b]=segment(x,c.line),u=unit(sub(b,a));
    const contact=c.at!==undefined?point(x,c.at):a.map((v,i)=>v+u[i]*dot(u,sub(center,a)));
    const offset=angle(start,sub(contact,center)),sign=arc.direction==='cw'?-1:1;
    const span=positive(sign*offset);
    return span<=Math.abs(sweep(x,arc))+1e-6||tau-span<=1e-6;
  };
  const walk=(x,id,reversed)=>{
    const e=ln.get(id)??get(cr,id);
    if(e.start===undefined)throw Error('Closed chains require segments or arcs.');
    return (reversed?[e.end,e.start]:[e.start,e.end]).map(p=>point(x,p));
  };
  const implicit=arcs.map(arc=>({id:`arc:${arc.id}:equal-radius`,type:'arc-radius',curve:arc.id}));
  const groups=[...implicit,...constraints];
  if(groups.some(c=>typeof c.id!=='string'||!c.id)||new Set(groups.map(c=>c.id)).size!==groups.length)
    throw Error('Constraint IDs must be unique.');
  const target=(c,distance=false)=>{
    if(!Number.isFinite(c.value)||(distance&&c.value<=0))throw Error(`Invalid dimension: ${c.id}`);
    return distance?c.value/scale:c.value;
  };
  const evaluate=(c,x)=>{
    switch(c.type){
      case 'coincident': return sub(point(x,c.a),point(x,c.b));
      case 'length': return [norm(direction(x,c.line))-target(c,true)];
      case 'radius': return [radius(x,c.curve)-target(c,true)];
      case 'point-on-line': return [signedDistance(x,c.line,c.point)];
      case 'parallel': return [cross(unit(direction(x,c.a)),unit(direction(x,c.b)))];
      case 'perpendicular': return [dot(unit(direction(x,c.a)),unit(direction(x,c.b)))];
      case 'angle': return [wrap(angle(direction(x,c.a),direction(x,c.b))-target(c))];
      case 'collinear': {
        const s=get(ln,c.b);
        return [signedDistance(x,c.a,s.start),signedDistance(x,c.a,s.end)];
      }
      case 'arc-radius': {
        const arc=get(cr,c.curve);
        return [norm(curvePoint(x,c.curve,arc.end))-radius(x,c.curve)];
      }
      case 'arc-sweep': {
        const arc=get(cr,c.curve),value=target(c);
        if(!arcs.includes(arc)||Math.abs(value)>=tau||Math.sign(value)!==(arc.direction==='cw'?-1:1))
          throw Error('Sweep must match the directed arc and be smaller than one turn.');
        return [sweep(x,arc)-value];
      }
      case 'tangent-line': {
        const curve=get(cr,c.curve);
        if(![undefined,1,-1].includes(c.side))throw Error('Tangency side must be +1 or -1.');
        if(c.at!==undefined){
          const radial=curvePoint(x,c.curve,c.at);
          return [norm(radial)-radius(x,c.curve),signedDistance(x,c.line,c.at),
            dot(unit(radial),unit(direction(x,c.line)))];
        }
        return [Math.abs(signedDistance(x,c.line,curve.center))-radius(x,c.curve) +
          (c.side===undefined?0:2*Math.min(0,c.side*signedDistance(x,c.line,curve.center)))];
      }
      case 'tangent-circles': {
        const a=get(cr,c.a),b=get(cr,c.b),r=radius(x,c.a),s=radius(x,c.b);
        if(!['external','internal'].includes(c.mode))throw Error('Choose internal or external tangency.');
        return [norm(sub(point(x,a.center),point(x,b.center)))-(c.mode==='external'?r+s:Math.abs(r-s))];
      }
      case 'closed-chain': {
        if(!Array.isArray(c.edges)||c.edges.length<2||c.edges.length>48)throw Error('Invalid chain.');
        const chain=c.edges.map(e=>walk(x,e.id,e.reversed));
        return chain.flatMap((edge,i)=>sub(edge[1],chain[(i+1)%chain.length][0]));
      }
      default: throw Error(`Unknown constraint: ${c.type}`);
    }
  };
  const initial=variables.map(item=>item.initial);
  const branches=x=>[
    ...segments.map(s=>({id:s.id,kind:'segment-direction',value:
      dot(unit(direction(initial,s.id)),unit(direction(x,s.id)))})),
    ...arcs.map(a=>({id:a.id,kind:'arc-sweep',value:Math.abs(sweep(x,a))-Math.PI})),
    ...groups.filter(c=>c.type==='tangent-line').map(c=>({id:c.id,kind:'tangent-side',
      value:signedDistance(x,c.line,get(cr,c.curve).center)})),
    ...groups.filter(c=>c.type==='parallel'||c.type==='perpendicular').map(c=>({id:c.id,kind:'relative-direction',
      value:(c.type==='parallel'?dot:cross)(unit(direction(x,c.a)),unit(direction(x,c.b)))}))
  ];
  const invalid=x=>[
    ...segments.filter(s=>norm(direction(x,s.id))<1e-9).map(s=>s.id),
    ...arcs.filter(a=>radius(x,a.id)<1e-9||Math.abs(sweep(x,a))<1e-9).map(a=>a.id),
    ...groups.filter(c=>c.type==='tangent-circles'&&c.mode==='internal'&&
      Math.abs(radius(x,c.a)-radius(x,c.b))<1e-9).map(c=>c.id),
    ...groups.filter(c=>c.type==='tangent-line'&&c.side!==undefined&&
      c.side*signedDistance(x,c.line,get(cr,c.curve).center)<0).map(c=>c.id),
    ...groups.filter(c=>c.type==='tangent-line'&&!touchesArc(x,c)).map(c=>c.id)
  ];
  const actualPoint=(x,id)=>get(pt,id).fixed?get(pt,id).xy.slice():point(x,id).map((v,i)=>v*scale+origin[i]);
  const geometry=x=>({
    points:points.map(p=>({id:p.id,xy:actualPoint(x,p.id),fixed:Boolean(p.fixed)})),
    segments:segments.map(s=>({id:s.id,from:actualPoint(x,s.start),to:actualPoint(x,s.end),
      length:norm(direction(x,s.id))*scale,direction:Math.atan2(...direction(x,s.id).slice().reverse())})),
    circles:circles.map(c=>({id:c.id,center:actualPoint(x,c.center),radius:radius(x,c.id)*scale})),
    arcs:arcs.map(a=>({id:a.id,center:actualPoint(x,a.center),radius:radius(x,a.id)*scale,
      from:actualPoint(x,a.start),to:actualPoint(x,a.end),
      startAngle:Math.atan2(...curvePoint(x,a.id,a.start).slice().reverse()),sweep:sweep(x,a)}))
  });
  function seed(overrides){
    return variables.map(v=>{
      const entity=overrides?.[v.id];
      if(v.key==='radius')return Number.isFinite(entity)&&entity>0?Math.log(entity/scale):v.initial;
      const index=v.key==='x'?0:1;
      return isPoint(entity)?(entity[index]-origin[index])/scale:v.initial;
    });
  }
  function reflectedSeed(){
    const anchor=points.find(p=>p.fixed);
    if(!anchor||!pointSlots.size)return null;
    const second=points.find(p=>p.fixed&&norm(sub(p.xy,anchor.xy))>scale*1e-9);
    const axis=second?unit(sub(second.xy,anchor.xy)):[1,0];
    const values=initial.slice();
    for(const [id,slot] of pointSlots){
      const relative=sub(get(pt,id).xy,anchor.xy),along=dot(relative,axis);
      for(let i=0;i<2;i++)values[slot+i]=(anchor.xy[i]+2*along*axis[i]-relative[i]-origin[i])/scale;
    }
    return norm(sub(values,initial))>1e-8?values:null;
  }
  return {groups,initial,evaluate,geometry,invalid,branches,variables,seed,reflectedSeed};
}

export function solveSketch(sketch,{seeds=[],tolerance=1e-7}={}){
  if(!Array.isArray(seeds)||seeds.length>4||!Number.isFinite(tolerance)||tolerance<=0||tolerance>1e-4)
    throw Error('Invalid sketch solve options.');
  const {groups,initial,evaluate,geometry,invalid,branches,variables,seed,reflectedSeed}=prepare(sketch);
  const fn=(x,list=groups)=>list.flatMap(c=>evaluate(c,x));
  const startBranches=branches(initial);
  const run=(start,list=groups)=>minimize(x=>fn(x,list),start,tolerance);
  const alternate=seeds.length?null:reflectedSeed();
  const runs=[initial,...(alternate?[alternate]:seeds.map(seed))].map(start=>run(start));
  const good=run=>run.residual.every(r=>Math.abs(r)<=tolerance)&&!invalid(run.values).length;
  const flipped=x=>branches(x).filter((b,i)=>b.value*startBranches[i].value< -1e-8).map(({id,kind})=>({id,kind}));
  const [selected]=runs.slice().sort((a,b)=>Number(good(b))-Number(good(a))||
    (good(a)&&good(b)?flipped(a.values).length-flipped(b.values).length:dot(a.residual,a.residual)-dot(b.residual,b.residual)));
  const {values,iterations}=selected;
  const invalidIds=[...new Set(invalid(values))];
  const solved=good(selected);
  const satisfied=[],unsatisfied=[],redundant=[],conflicts=[],basis=[];
  for(const constraint of groups){
    const fn=x=>evaluate(constraint,x);
    const residual=Math.max(...fn(values).map(Math.abs));
    const previous=basis.length;
    independent(jacobian(fn,values),basis);
    if(residual<=tolerance&&!invalidIds.includes(constraint.id)){
      satisfied.push(constraint.id);
      if(solved&&basis.length===previous)redundant.push(constraint.id);
    }else unsatisfied.push({id:constraint.id,residual});
  }
  // Removing a constraint and recovering a valid solution is evidence of a
  // conflict near the current sketch. Unresolved residuals stay distinct.
  if(unsatisfied.length){
    for(const c of groups.slice(0,12)){
      if(!values.length){
        if(unsatisfied.some(item=>item.id===c.id))conflicts.push({id:c.id,basis:'locked-geometry'});
        continue;
      }
      const trial=run(values,groups.filter(item=>item!==c));
      if(good(trial))conflicts.push({id:c.id,basis:'removal-restores-solution'});
    }
    if(!values.length)for(const item of unsatisfied){
      if(!conflicts.some(c=>c.id===item.id))conflicts.push({id:item.id,basis:'locked-geometry'});
    }
  }
  const distinct=[];
  for(const attempt of runs.filter(good)){
    if(!distinct.some(x=>norm(sub(x,attempt.values))<tolerance*20))distinct.push(attempt.values);
  }
  const dof=variables.length-basis.length;
  const mobility=variables.filter((_,i)=>1-basis.reduce((sum,row)=>sum+row[i]**2,0)>1e-6)
    .map(({id,key})=>({id,key}));
  return {solved,geometry:geometry(values),satisfied,unsatisfied,redundant,conflicts,
    invalid:invalidIds,rank:basis.length,dof,mobility,flipped:flipped(values),iterations,
    multiplicity:!solved?'unresolved':dof>0?'continuous':distinct.length>1?'multiple':'not-observed',
    alternativeCount:distinct.length};
}
