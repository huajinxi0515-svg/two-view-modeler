import {vectorize,joinAndClassify,plus,minus,scale,mean} from './vectorize.mjs';

const dist=(a,b)=>Math.hypot(...minus(a,b));
const extreme=(points,axis,order)=>points.reduce((a,b)=>order*(a[axis]-b[axis])>0?a:b);
const midpoint=([a,b])=>scale(plus(a,b),.5);

export function transform(source,target) {
  const rows=source.flatMap(([x,y],i)=>{
    const [u,v]=target[i];
    return [[x,y,1,0,0,0,-u*x,-u*y,u],[0,0,0,x,y,1,-v*x,-v*y,v]];
  });
  for (let i=0;i<8;i++) {
    const j=rows.reduce((best,row,index)=>index>=i&&Math.abs(row[i])>Math.abs(rows[best][i])?index:best,i);
    [rows[i],rows[j]]=[rows[j],rows[i]];
    const p=rows[i][i];
    if (Math.abs(p)<1e-10) throw Error('Unsupported four-corner calibration');
    rows[i]=rows[i].map(v=>v/p);
    for (let k=0;k<8;k++) if (k!==i) {
      const multiplier=rows[k][i];
      rows[k]=rows[k].map((v,n)=>v-multiplier*rows[i][n]);
    }
  }
  const coefficients=rows.map(row=>row[8]);
  const [a,b,c,d,e,f,g,h]=coefficients;
  return {coefficients,map:([x,y])=>{
    const w=1+g*x+h*y;
    if (Math.abs(w)<1e-8) throw Error('Point reached calibration horizon');
    return [(a*x+b*y+c)/w,(d*x+e*y+f)/w];
  }};
}

function calibrateFront(front,paperMap) {
  const ring=front.outer.original;
  const xmin=extreme(ring,0,-1)[0],xmax=extreme(ring,0,1)[0],margin=(xmax-xmin)*.15;
  const left=ring.filter(p=>p[0]<xmin+margin),right=ring.filter(p=>p[0]>xmax-margin);
  const corners=[extreme(left,1,-1),extreme(right,1,-1),extreme(right,1,1),extreme(left,1,1)];
  const [a,b,c,d]=corners.map(paperMap);
  const height=mean([dist(a,d),dist(b,c)])/mean([dist(a,b),dist(c,d)]);
  const {map,coefficients}=transform(corners,[[0,height],[1,height],[1,0],[0,0]]);
  const frontLines=front.lines.map(({original,kind,id})=>({id,kind,from:map(original[0]),to:map(original[1])}));
  const nearVertical=l=>Math.abs(l.to[0]-l.from[0])<.025;
  const innerOutline=frontLines.filter(l=>l.kind==='outline'&&nearVertical(l))
    .filter(l=>{const x=midpoint([l.from,l.to])[0];return x>.07&&x<.93;})
    .sort((a,b)=>a.from[0]-b.from[0]);
  const notch=innerOutline.map(l=>({line:l.id,x:midpoint([l.from,l.to])[0],floor:Math.min(l.from[1],l.to[1])}));
  if (notch.length!==2||notch.some(n=>n.floor<=.05||n.floor>=height-.05)||Math.abs(notch[0].floor-notch[1].floor)>.018)
    throw Error('Front outline does not support one horizontal open groove');
  const centralRidges=frontLines.filter(l=>l.kind==='edge'&&nearVertical(l)&&
    midpoint([l.from,l.to])[0]>notch[0].x&&midpoint([l.from,l.to])[0]<notch[1].x);
  if (centralRidges.length!==1) throw Error('Exposed groove-side ridge is not supported');
  return {height,floor:mean(notch.map(n=>n.floor)),notch,ridge:midpoint([centralRidges[0].from,centralRidges[0].to])[0],
    corners,coefficients,drawing:{view:'front',unit:'normalized',hiddenComplete:true,lines:frontLines}};
}

function calibrateTop(top) {
  const ring=top.outer.original;
  const corners=[extreme(ring,0,-1),extreme(ring,1,-1),extreme(ring,0,1),extreme(ring,1,1)];
  if (new Set(corners).size!==4||new Set(top.outer.ids).size!==4) throw Error('Plan is not a supported four-sided silhouette');
  const depth=dist(corners[1],corners[3])/dist(corners[0],corners[2]);
  if (depth<.7||depth>1.3) throw Error('Plan diagonals lack comparable extent');
  const {map,coefficients}=transform(corners,[[0,0],[.5,.5],[1,0],[.5,-.5]]);
  const usingDepth=([x,y])=>{const [u,v]=map([x,y]);return [u,v*depth];};
  const topLines=top.lines.map(({original,kind,id})=>({id,kind,from:usingDepth(original[0]),to:usingDepth(original[1])}));
  const walls=topLines.filter(l=>l.kind==='edge'&&Math.abs(l.from[0]-l.to[0])<.025)
    .map(l=>({line:l.id,x:midpoint([l.from,l.to])[0]})).sort((a,b)=>a.x-b.x);
  if (walls.length!==2) throw Error('Plan does not support two groove side boundaries');
  // The physical front and top cutouts share X. The top outline supplies
  // measured paper-axis directions to probe vertical scale in the front crop.
  return {depth,corners,coefficients,map,walls,drawing:{view:'top',unit:'normalized',hiddenComplete:true,lines:topLines}};
}

export function recognizeTwoViews(inputs,{sharedPaper=true,threshold=145}={}) {
  const processed=Object.fromEntries(inputs.map(({metadata,image})=>[metadata.view,
    joinAndClassify(vectorize(image,{threshold}),metadata.box.slice(0,2))]));
  const {map,...top}=calibrateTop(processed.top);
  const local=calibrateFront(processed.front,p=>p);
  const paper=sharedPaper?calibrateFront(processed.front,map):local;
  const match=local.notch.map((edge,i)=>({front:edge.line,top:top.walls[i].line,
    frontX:edge.x,topX:top.walls[i].x,delta:edge.x-top.walls[i].x}));
  if (match.some(pair=>Math.abs(pair.delta)>.035)) throw Error('The two views disagree on ordered X boundaries');
  for (const path of [local,paper]) if (Math.abs(path.ridge-.5)>.035)
    throw Error('Visible center ridge is inconsistent with the plan vertex');
  return {processed,top,local,paper,match};
}

export function hypotheses(recognized) {
  const {local,paper,top,match}=recognized;
  const walls=match.map(pair=>mean([pair.frontX,pair.topX]));
  return [
    {id:'local-front',mode:'局部校准初算',height:local.height,floor:local.floor,
      walls:local.notch.map(edge=>edge.x),depth:top.depth},
    {id:'joint-measured',mode:'跨视图校准 · 保留实测深度',height:paper.height,floor:paper.floor,walls,depth:top.depth},
    {id:'joint-square',mode:'跨视图校准 · 方形底面',height:paper.height,floor:paper.floor,walls,depth:1},
  ];
}
