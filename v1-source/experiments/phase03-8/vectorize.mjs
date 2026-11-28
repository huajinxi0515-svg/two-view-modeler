import {preparePhoto} from '../../preprocess.mjs';
import {classifyTrace} from '../../line-style.mjs';

export const cross=([x,y],[u,v])=>x*v-y*u;
export const plus=(a,b)=>a.map((v,i)=>v+b[i]);
export const minus=(a,b)=>a.map((v,i)=>v-b[i]);
export const scale=(a,k)=>a.map(v=>k*v);
export const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
export const mean=values=>values.reduce((s,v)=>s+v,0)/values.length;
const length=v=>Math.hypot(...v);
const distance=(a,b)=>length(minus(a,b));

const normals=Array.from({length:180},(_,i)=>{
  const a=i*Math.PI/180;
  return [Math.cos(a),Math.sin(a)];
});

function strongest(points,diagonal) {
  let best={votes:0};
  for (const normal of normals) {
    const bins=new Uint32Array(2*diagonal+3);
    for (const point of points) bins[Math.round(dot(point,normal))+diagonal]++;
    for (let i=1;i<bins.length-1;i++) {
      const votes=bins[i-1]+bins[i]+bins[i+1];
      if (votes>best.votes) best={normal,rho:i-diagonal,votes};
    }
  }
  return best;
}

function fit(points,hint) {
  const center=[mean(points.map(p=>p[0])),mean(points.map(p=>p[1]))];
  const offsets=points.map(p=>minus(p,center));
  const xx=mean(offsets.map(([x])=>x*x)), yy=mean(offsets.map(([,y])=>y*y));
  const xy=mean(offsets.map(([x,y])=>x*y));
  const theta=Math.atan2(2*xy,xx-yy)/2;
  const axis=[Math.cos(theta),Math.sin(theta)];
  if (dot(axis,hint)<0) {axis[0]*=-1;axis[1]*=-1;}
  return {center,axis,normal:[-axis[1],axis[0]]};
}

function along(point,line) {return dot(minus(point,line.center),line.axis);}
function at(line,t) {return plus(line.center,scale(line.axis,t));}

function intervals(points,line) {
  const values=[...new Set(points.map(p=>Math.round(along(p,line))))].sort((a,b)=>a-b);
  const blocks=[];
  for (const value of values) {
    const last=blocks.at(-1);
    if (!last||value-last[1]>1) blocks.push([value,value]);
    else last[1]=value;
  }
  return blocks;
}

function semantics(occupied,min,max,strokeWidth,width) {
  const raw=Array.from({length:max-min+1},(_,i)=>({marked:occupied.has(min+i)}));
  const classified=classifyTrace(raw,strokeWidth,width);
  const shortHoles=classified.gaps?.length&&classified.gaps.every(gap=>gap*strokeWidth<=3)&&
    raw.filter(sample=>sample.marked).length/raw.length>=.88;
  if (classified.type==='uncertain'&&shortHoles)
    return {...classified,type:'continuous',basis:'short-local-breaks',filled:classified.gaps.map(g=>g*strokeWidth)};
  return classified;
}

export function vectorize(image,{threshold=145,requireBlue=true,measureWidth=false,recoverEnds=false}={}) {
  const prepared=preparePhoto(image,threshold);
  const {width,height}=image;
  const points=[];
  for (let i=0;i<width*height;i++) {
    const [r,g,b]=image.data.subarray(i*4,i*4+3);
    if (prepared.image.data[i*4]<128&&(!requireBlue||b-r>=17&&g-r>=5&&b>g)) {
      points.push([i%width,Math.floor(i/width)]);
    }
  }
  const size=Math.min(width,height), minimum=size*.11;
  const diagonal=Math.ceil(Math.hypot(width,height));
  let remaining=points;
  const lines=[],discarded=[];
  for (let iteration=0;iteration<24&&remaining.length>=minimum;iteration++) {
    const {normal,rho,votes}=strongest(remaining,diagonal);
    if (votes<minimum) break;
    const initial=remaining.filter(p=>Math.abs(dot(p,normal)-rho)<=2.45);
    const line=fit(initial,[-normal[1],normal[0]]);
    const band=p=>dot(minus(p,line.center),line.normal);
    const fitted=remaining.filter(p=>Math.abs(band(p))<=2.65);
    const blocks=intervals(fitted,line);
    const groups=[];
    for (const [a,b] of blocks) {
      const last=groups.at(-1);
      if (!last||a-last[1]-1>size*.06) groups.push([a,b]);
      else last[1]=b;
    }
    const span=groups.sort((a,b)=>b[1]-b[0]-(a[1]-a[0]))[0];
    if (!span) break;
    let [min,max]=span;
    // A thin support stripe prevents an unrelated crossing from filling a gap.
    const padding=recoverEnds?10:1;
    const near=points.filter(p=>Math.abs(band(p))<=1.8&&along(p,line)>=min-padding&&along(p,line)<=max+padding);
    const counts=new Map();
    for(const p of near){
      const k=Math.round(along(p,line));
      counts.set(k,(counts.get(k)??0)+1);
    }
    const occupied=new Set(counts.keys());
    if(recoverEnds){
      const expand=(tip,direction)=>{
        let endpoint=tip,empty=0;
        for(let i=1;i<=padding;i++){
          const location=tip+direction*i;
          if(occupied.has(location)){endpoint=location;empty=0;}
          else if(++empty>1)break;
        }
        return endpoint;
      };
      min=expand(min,-1);
      max=expand(max,1);
    }
    const support=[...counts].filter(([k])=>!recoverEnds||(k>=min&&k<=max));
    const widths=support.map(([,value])=>value).sort((a,b)=>a-b);
    const strokeWidth=measureWidth?Math.max(1,Math.min(3,widths[Math.floor(widths.length/2)]??3)):3;
    const style=semantics(occupied,min,max,strokeWidth,width);
    const record={id:'L'+(iteration+1),...line,min,max,from:at(line,min),to:at(line,max),support:near.length,style,...(recoverEnds?{occupied,strokeWidth}:{})};
    if (max-min>=minimum&&widths.length/(max-min+1)>=.25) lines.push(record);
    else discarded.push(record);
    remaining=remaining.filter(p=>Math.abs(band(p))>3.45||along(p,line)<min-4||along(p,line)>max+4);
  }
  return {width,height,lines,discarded,totalPixels:points.length,residualPixels:remaining.length,notes:prepared.notes};
}

function intersection(a,b) {
  const div=cross(a.axis,b.axis);
  if (Math.abs(div)<.26) return null;
  return at(a,cross(minus(b.center,a.center),b.axis)/div);
}

export const area=ring=>ring.reduce((sum,p,i)=>sum+cross(p,ring[(i+1)%ring.length])/2,0);

export function joinAndClassify(detected,offset=[0,0]) {
  const {width,height}=detected;
  const radius=Math.min(width,height)*.035;
  const solid=detected.lines.filter(l=>l.style.type==='continuous');
  const hits=new Map(solid.map(l=>[l.id,[]]));
  const repairs=[];
  for (const [i,a] of solid.entries()) for (const b of solid.slice(i+1)) {
    const point=intersection(a,b);
    if (!point) continue;
    const ts=[along(point,a),along(point,b)];
    const between=(l,t)=>t>=l.min-radius&&t<=l.max+radius;
    const pad=(l,t)=>Math.min(Math.abs(t-l.min),Math.abs(t-l.max));
    const [pa,pb]=[pad(a,ts[0]),pad(b,ts[1])];
    if (!between(a,ts[0])||!between(b,ts[1])||Math.min(pa,pb)>radius) continue;
    hits.get(a.id).push({point,t:ts[0],other:b.id,dist:pa});
    hits.get(b.id).push({point,t:ts[1],other:a.id,dist:pb});
  }
  const nodes=new Map(),graph=new Map(),edges=new Map(),geometry=[];
  const link=(a,b,id)=>{
    for (const [from,to] of [[a,b],[b,a]]) {
      if (!graph.has(from)) graph.set(from,new Set());
      graph.get(from).add(to);
      edges.set(from+'>'+to,id);
    }
  };
  for (const l of solid) {
    const crossings=hits.get(l.id);
    const ends=[l.min,l.max].map(t=>crossings.filter(h=>Math.abs(t-h.t)<=radius)
      .sort((a,b)=>Math.abs(t-a.t)-Math.abs(t-b.t))[0]??{point:at(l,t),t});
    for (const [i,end] of ends.entries()) if (end.other) {
      const source=i===0?l.from:l.to;
      repairs.push({id:l.id,joins:end.other,from:plus(source,offset),to:plus(end.point,offset),
        pixels:distance(source,end.point),endpoint:i});
    }
    const path=[ends[0],...crossings.filter(h=>h.t>ends[0].t+.1&&h.t<ends[1].t-.1),ends[1]]
      .sort((a,b)=>a.t-b.t).map(h=>{
        const key=h.point.map(x=>x.toFixed(5)).join('/');
        nodes.set(key,h.point);
        return key;
      });
    for (let i=1;i<path.length;i++) if (path[i-1]!==path[i]) link(path[i-1],path[i],l.id);
    geometry.push({...l,joined:ends.map(e=>e.point),sourceEndpoints:[l.from,l.to].map(p=>plus(p,offset)),
      original:ends.map(e=>plus(e.point,offset))});
  }
  const cyclic=new Map([...graph].map(([key,neighbors])=>[key,[...neighbors].sort((a,b)=>{
    const [u,v]=minus(nodes.get(a),nodes.get(key)),[x,y]=minus(nodes.get(b),nodes.get(key));
    return Math.atan2(v,u)-Math.atan2(y,x);
  })]));
  const seen=new Set(),faces=[];
  for (const [from,neighbors] of cyclic) for (const to of neighbors) {
    let a=from,b=to;
    const ids=[],ring=[];
    while (!seen.has(a+'>'+b)) {
      seen.add(a+'>'+b);
      ring.push(nodes.get(a));
      ids.push(edges.get(a+'>'+b));
      const adjacent=cyclic.get(b),i=adjacent.indexOf(a);
      [a,b]=[b,adjacent[(i+adjacent.length-1)%adjacent.length]];
    }
    if (a===from&&b===to&&ring.length>=3&&new Set(ring).size===ring.length)
      faces.push({ring,ids,area:area(ring)});
  }
  const outer=faces.sort((a,b)=>Math.abs(b.area)-Math.abs(a.area))[0];
  if (!outer||Math.abs(outer.area)<width*height*.07) throw Error('No supported closed silhouette');
  const border=new Set(outer.ids);
  const lines=[...geometry.map(l=>({...l,kind:border.has(l.id)?'outline':'edge'})),
    ...detected.lines.filter(l=>l.style.type!=='continuous').map(l=>({...l,joined:[l.from,l.to],
      original:[l.from,l.to].map(p=>plus(p,offset)),
      kind:l.style.type==='dashed'?'hidden':l.style.type==='centerline-candidate'?'center-candidate':'uncertain'}))];
  return {...detected,lines,repairs,outer:{...outer,original:outer.ring.map(p=>plus(p,offset))}};
}
