import {findCircleCenterlines} from './centerlines.mjs';
import {classifyTrace} from './line-style.mjs';

function conflictSpans(points,width,height,kind){
  const pixels=new Set(points.map(([x,y])=>y*width+x));
  const spans=[];
  while(pixels.size){
    const seed=pixels.values().next().value;
    pixels.delete(seed);
    const component=[seed];
    for(let i=0;i<component.length;i++){
      const p=component[i],x=p%width,y=Math.floor(p/width);
      for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
        if(x+dx<0||x+dx>=width||y+dy<0||y+dy>=height)continue;
        const q=p+dy*width+dx;
        if(pixels.delete(q))component.push(q);
      }
    }
    if(component.length<4)continue;
    const xy=p=>[p%width,Math.floor(p/width)];
    const [cx,cy]=component.reduce(([sx,sy],p)=>{
      const [x,y]=xy(p);
      return [sx+x/component.length,sy+y/component.length];
    },[0,0]);
    const [xx,yy,xyMoment]=component.reduce(([xx,yy,xyMoment],p)=>{
      const [x,y]=xy(p),dx=x-cx,dy=y-cy;
      return [xx+dx*dx,yy+dy*dy,xyMoment+dx*dy];
    },[0,0,0]);
    const angle=.5*Math.atan2(2*xyMoment,xx-yy);
    const ux=Math.cos(angle),uy=Math.sin(angle);
    let start=0,end=0;
    const bins=new Set();
    for(const p of component){
      const [x,y]=xy(p),distance=(x-cx)*ux+(y-cy)*uy;
      start=Math.min(start,distance);end=Math.max(end,distance);
      bins.add(Math.round(distance));
    }
    const thickness=Math.sqrt(Math.max(0,(xx*uy*uy+yy*ux*ux-2*xyMoment*ux*uy)/component.length));
    spans.push({kind,from:[cx+start*ux,cy+start*uy],to:[cx+end*ux,cy+end*uy],
      length:end-start,angleDegrees:angle*180/Math.PI,pixels:component.length,
      continuous:bins.size>=(end-start)*.85&&end-start>=Math.max(6,thickness*12)});
  }
  return spans.sort((a,b)=>b.pixels-a.pixels).slice(0,32);
}

// Cell faces subdivide a single crease wherever another plane crosses it.
// Join those spans before sampling a dash pattern; the depth test below
// still splits the result wherever visibility changes.
function mergeAxisCreases(edges){
  const lines=new Map();
  for(const {a,b} of edges){
    const axis=a.findIndex((value,i)=>Math.abs(value-b[i])>1e-7);
    const id=axis+':'+a.filter((_,i)=>i!==axis).map(value=>value.toFixed(7)).join(',');
    const line=lines.get(id)??{axis,point:a,spans:[]};
    line.spans.push([Math.min(a[axis],b[axis]),Math.max(a[axis],b[axis])]);
    lines.set(id,line);
  }
  const merged=[];
  for(const {axis,point,spans} of lines.values()){
    const runs=[];
    for(const [start,end] of spans.sort((a,b)=>a[0]-b[0])){
      const last=runs.at(-1);
      if(last&&start<=last[1]+1e-7)last[1]=Math.max(end,last[1]);
      else runs.push([start,end]);
    }
    for(const [start,end] of runs){
      const a=point.slice(),b=point.slice();
      a[axis]=start;b[axis]=end;
      merged.push({a,b});
    }
  }
  return merged;
}

// Compare observed ink with mesh silhouette and crease projections.
export function auditProjection(model,images,views,options={}){
  const {vertices:v,indices:ix}=model,edges=new Map(),triangles=[];
  const point=i=>v.slice(i*3,i*3+3),key=p=>p.map(n=>n.toFixed(6)).join(',');
  const normal=(a,b,c)=>{
    const u=b.map((n,i)=>n-a[i]),w=c.map((n,i)=>n-a[i]);
    const n=[u[1]*w[2]-u[2]*w[1],u[2]*w[0]-u[0]*w[2],u[0]*w[1]-u[1]*w[0]],d=Math.hypot(...n)||1;
    return n.map(x=>x/d);
  };
  for(let i=0;i<ix.length;i+=3){
    const tri=ix.slice(i,i+3).map(point);triangles.push(tri);const n=normal(...tri);
    tri.forEach((a,j)=>{
      const b=tri[(j+1)%3],id=[key(a),key(b)].sort().join('|');
      const edge=edges.get(id)??{a,b,normals:[]};edge.normals.push(n);edges.set(id,edge);
    });
  }
  const meshCreases=[...edges.values()].filter(e=>e.normals.length===1||e.normals.slice(1).some(n=>Math.abs(n.reduce((s,x,i)=>s+x*e.normals[0][i],0))<.97));
  const creases=model.orthogonal?mergeAxisCreases(meshCreases):meshCreases;
  return images.map((image,axis)=>{
    const observation=views[axis];
    const view=observation.l===undefined?{l:observation.circle.x-observation.circle.rad,r:observation.circle.x+observation.circle.rad,t:observation.circle.y-observation.circle.rad}:observation;
    const span=view.r-view.l,w=image.width,h=image.height;
    const {scale=1,offset=0}=options.alignment??{};
    const project=p=>axis?[view.l+((p[0]-.5-offset)/scale+.5)*span,view.t+p[2]*span/scale,p[1]]:[view.l+p[0]*span,view.b-p[1]*span,p[2]];
    const tris=triangles.map(t=>t.map(project));
    const depth=new Float32Array(w*h).fill(-Infinity),face=new Int32Array(w*h).fill(-1);
    const faceNormals=triangles.map(tri=>normal(...tri));
    tris.forEach(([a,b,c],index)=>{
        const ux=b[0]-a[0],uy=b[1]-a[1],vx=c[0]-a[0],vy=c[1]-a[1],det=ux*vy-uy*vx;
        if(Math.abs(det)<1e-8)return;
        const left=Math.max(0,Math.floor(Math.min(a[0],b[0],c[0]))),right=Math.min(w-1,Math.ceil(Math.max(a[0],b[0],c[0])));
        const top=Math.max(0,Math.floor(Math.min(a[1],b[1],c[1]))),bottom=Math.min(h-1,Math.ceil(Math.max(a[1],b[1],c[1])));
        for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++){
          const s=((x-a[0])*vy-(y-a[1])*vx)/det,t=(ux*(y-a[1])-uy*(x-a[0]))/det;
          if(s< -1e-6||t< -1e-6||s+t>1+1e-6)continue;
          const p=y*w+x,z=a[2]+s*(b[2]-a[2])+t*(c[2]-a[2]);
          if(z>depth[p]){depth[p]=z;face[p]=index}
        }
    });
    const visible=new Uint8Array(w*h),hidden=new Uint8Array(w*h),dashed=new Uint8Array(w*h),dashEvidence=new Uint8Array(w*h),dashesOnVisible=new Uint8Array(w*h);
    for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
      const p=y*w+x;
      if(face[p]>=0&&[p-1,p+1,p-w,p+w].some(q=>face[q]<0))visible[p]=1;
    }
    const crossesVisibleFaces=(x,y,perpendicular)=>{
      const positions=[-1.6,1.6].map(d=>{
        const sx=Math.round(x+d*perpendicular[0]),sy=Math.round(y+d*perpendicular[1]);
        return sx>=0&&sx<w&&sy>=0&&sy<h?sy*w+sx:-1;
      });
      const [a,b]=positions;
      if(a<0||b<0||face[a]<0||face[b]<0||face[a]===face[b])return false;
      const na=faceNormals[face[a]],nb=faceNormals[face[b]];
      if(Math.abs(na.reduce((sum,n,i)=>sum+n*nb[i],0))<.97)return true;
      // Parallel faces at different depths can form a visible step.
      const aDepth=axis?na[1]:na[2];
      if(Math.abs(aDepth)<.1)return false;
      const dx=(b%w-a%w)/span,dy=(Math.floor(b/w)-Math.floor(a/w))/span;
      const expected=axis?-(na[0]*dx+na[2]*dy)/aDepth:-(na[0]*dx-na[1]*dy)/aDepth;
      return Math.abs(depth[b]-depth[a]-expected)>.012;
    };
    const ink=new Uint8Array(w*h);
    const threshold=options.thresholds?.[axis]??128;
    for(let p=0;p<ink.length;p++){
      const i=p*4;
      ink[p]=Number(image.data[i+3]>100&&image.data[i]*.299+image.data[i+1]*.587+image.data[i+2]*.114<threshold);
    }
    const near=(mask,x,y,r)=>{
      for(let yy=Math.max(0,y-r);yy<=Math.min(h-1,y+r);yy++)for(let xx=Math.max(0,x-r);xx<=Math.min(w-1,x+r);xx++)if(mask[yy*w+xx])return true;
      return false;
    };
    // Photographed outline fits can shift a shared width landmark by a few
    // pixels. Search across the edge, but read dash gaps on a single trace.
    const photograph=options.photographicViews?.[axis]??options.photograph;
    const radius=Math.max(3,Math.ceil(span*(photograph?.028:.017)));
    const hiddenRadius=photograph?Math.max(radius,Math.ceil(span*.04)):radius;
    const smoothGroove=model.type.startsWith('U 形')?model.profiles?.[0]:null;
    const viewEdges=creases.filter(({a,b})=>{
      if(!axis||!smoothGroove||Math.abs(a[0]-b[0])>1e-6||Math.abs(a[2]-b[2])<.01)return true;
      return a[0]<=smoothGroove[1][0]+.002||a[0]>=smoothGroove.at(-1)[0]-.002;
    });
    if(axis&&model.earFootprint){
      const {left,right,baseHeight,thickness}=model.earFootprint;
      // Seen from above, each vertical ear wall projects onto its contact
      // edge with the base. A raster sample inside the wall sees the crown.
      for(const x of [left,right])viewEdges.push({a:[x,baseHeight,0],b:[x,baseHeight,thickness],edgeOnWall:true});
    }
    if(!axis&&model.round?.depth){
      const {cx,cz,radius,height,blind}=model.round;
      for(const x of [cx-radius,cx+radius])viewEdges.push({a:[x,blind?height*.45:0,cz],b:[x,height,cz]});
    }
    if(!axis&&model.pocket){
      const {cx,cz,rx,radius,height,bottom}=model.pocket;
      viewEdges.push({a:[cx-rx,bottom,cz],b:[cx+rx,bottom,cz]});
      for(const side of [-1,1])for(const x of [cx+side*rx,cx+side*(rx-radius)])
        viewEdges.push({a:[x,bottom,cz],b:[x,height,cz],pocketWall:true});
    }
    if(!axis&&model.slot){
      const {x,z,rad,half,height}=model.slot;
      for(const side of [-1,1])for(const kind of ['tangent','join']){
        const px=x+side*(half+(kind==='tangent'?rad:0));
        viewEdges.push({a:[px,0,z],b:[px,height,z],slotLine:kind,slotSide:side});
      }
    }
    const bores=(model.bores??[]).map((bore,index)=>({...bore,index}))
      .filter(bore=>bore.axis===(axis?'z':'y'));
    for(const bore of bores){
      const [x,y,z]=bore.center;
      for(const side of [-1,1]){
        const tangent=x+side*bore.radius;
        const a=axis?[tangent,y,bore.from]:[tangent,bore.from,z];
        const b=axis?[tangent,y,bore.to]:[tangent,bore.to,z];
        viewEdges.push({a,b,boreIndex:bore.index,tangentSide:side});
      }
    }
    const lineEvidence=[],edgeSamples=[];
    for(const edge of viewEdges){
      const a=project(edge.a),b=project(edge.b),steps=Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1]));
      if(steps<1)continue;
      const hiddenSamples=[],visibleSamples=[];
      const perpendicular=[(b[1]-a[1])/steps,(a[0]-b[0])/steps];
      for(let i=0;i<=steps;i++){
        const f=steps?i/steps:0,x=a[0]+(b[0]-a[0])*f,y=a[1]+(b[1]-a[1])*f,z=a[2]+(b[2]-a[2])*f;
        const xx=Math.round(x),yy=Math.round(y);
        if(xx<0||xx>=w||yy<0||yy>=h)continue;
        const p=yy*w+xx;
        const occluded=!edge.edgeOnWall&&depth[p]>z+.012;
        if(!occluded&&!edge.edgeOnWall&&!visible[p]&&!crossesVisibleFaces(x,y,perpendicular))continue;
        (occluded?hidden:visible)[p]=1;
        (occluded?hiddenSamples:visibleSamples).push({p,i,x,y});
      }
      edgeSamples.push({edge,hiddenSamples,visibleSamples,perpendicular});
    }
    for(const {edge,hiddenSamples,visibleSamples,perpendicular} of edgeSamples){
      // At the same projected position, a visible edge takes precedence over
      // an occluded edge. Split hidden traces at those intervals so a visible
      // stroke cannot be counted as a dash of the hidden feature.
      const overlap=sample=>near(visible,Math.round(sample.x),Math.round(sample.y),1);
      const separated=hiddenSamples.filter(sample=>!overlap(sample));
      const traces=[[hiddenSamples,dashed],[visibleSamples,dashesOnVisible]];
      if(separated.length<hiddenSamples.length)traces.push([separated,dashed]);
      for(const [samples,mask] of traces){
        let start=0;
        while(start<samples.length){
          let end=start+1;
          while(end<samples.length&&samples[end].i===samples[end-1].i+1)end++;
          const run=samples.slice(start,end);
          const searchRadius=mask===dashed?hiddenRadius:radius;
          function sampleAt(sample,offset){
            const sx=Math.round(sample.x+offset*perpendicular[0]);
            const sy=Math.round(sample.y+offset*perpendicular[1]);
            return sx>=0&&sx<w&&sy>=0&&sy<h&&Boolean(ink[sy*w+sx]);
          }
          let best=null;
          for(let offset=-searchRadius;offset<=searchRadius;offset++){
            const trace=run.map(sample=>({marked:sampleAt(sample,offset)}));
            const support=trace.reduce((sum,sample)=>sum+Number(sample.marked),0);
            if(!best||support>best.support||(support===best.support&&Math.abs(offset)<Math.abs(best.offset)))
              best={trace,support,offset};
          }
          const widths=[];
          for(let i=0;i<run.length;i++){
            if(!best.trace[i].marked)continue;
            let width=1;
            for(const sign of [-1,1]){
              for(let d=1;d<=searchRadius&&sampleAt(run[i],best.offset+sign*d);d++)width++;
            }
            widths.push(width);
          }
          widths.sort((a,b)=>a-b);
          // A pocket wall is measured in the elevation's height direction.
          const traceSpan=edge.pocketWall?view.b-view.t:span;
          const style=classifyTrace(best.trace,widths[Math.floor(widths.length/2)]??1,traceSpan);
          const slotEvidence=edge.slotLine&&best.support?{slotLine:edge.slotLine,slotSide:edge.slotSide,
            inkExtent:[best.trace.findIndex(sample=>sample.marked),best.trace.findLastIndex(sample=>sample.marked)]
              .map(index=>index/Math.max(1,run.length-1))}:{};
          if(best.support)lineEvidence.push({
            modelEdge:[edge.a,edge.b],from:[run[0].x,run[0].y],to:[run.at(-1).x,run.at(-1).y],
            occluded:mask===dashed,offsetPixels:best.offset,inkCoverage:best.support/run.length,
            boreIndex:edge.boreIndex,tangentSide:edge.tangentSide,...style,...slotEvidence
          });
          if(style.type==='dashed')run.forEach(({p},i)=>{
            mask[p]=1;
            if(mask===dashed&&best.trace[i].marked)dashEvidence[p]=1;
          });
          start=end;
        }
      }
    }
    const circles=observation.circles??(observation.circle?[observation.circle]:[]);
    const centerlinePoints=[];
    const centerlines=findCircleCenterlines(ink,w,h,circles).map(({pixels,...line})=>{
      let excludedPixels=0;
      for(const p of pixels){
        const x=p%w,y=Math.floor(p/w);
        // Preserve the evidence at every projected geometry edge, even if an
        // annotation overlaps it.
        if(!ink[p]||near(visible,x,y,radius)||near(hidden,x,y,hiddenRadius))continue;
        ink[p]=0;
        excludedPixels++;
        centerlinePoints.push([x,y]);
      }
      return {...line,excludedPixels};
    });
    const boreEvidence=bores.map(({index,radius,axis})=>{
      const tangents=[-1,1].map(side=>{
        const traces=lineEvidence.filter(line=>line.boreIndex===index&&line.tangentSide===side&&line.occluded);
        const dashed=traces.some(line=>line.type==='dashed');
        return {side,state:dashed?'dashed':traces.length?'unresolved':'no-evidence'};
      });
      return {index,radius,axis,tangents};
    });
    const margin=Math.max(4,Math.ceil(span*.02));
    let interior=0,visibleMatches=0,hiddenMatches=0;const unresolved=[],regions=[0,0,0];
    if(view.upper)for(let x=view.l+margin;x<view.r-margin;x++)for(let y=Math.ceil(view.upper[x-view.l]+margin);y<view.lower[x-view.l]-margin;y++){
      if(!ink[y*w+x])continue;
      interior++;
      if(near(visible,x,y,radius))visibleMatches++;
      else if(near(hidden,x,y,hiddenRadius))hiddenMatches++;
      else {unresolved.push([x,y]);regions[Math.min(2,Math.floor((x-view.l)/span*3))]++}
    }
    const unsupported=unresolved.length;
    let observed=0,matched=0,projected=0,confirmed=0,lineTypeConflicts=0;
    const missing=[],extra=[],occlusion=[];
    for(let p=0;p<ink.length;p++){
      if(!ink[p]&&!visible[p])continue;
      const x=p%w,y=Math.floor(p/w);
      if(ink[p]){
        observed++;
        if(near(visible,x,y,radius)||near(dashed,x,y,hiddenRadius))matched++;
        else {
          missing.push([x,y]);
          if(near(hidden,x,y,hiddenRadius)){lineTypeConflicts++;occlusion.push([x,y])}
        }
      }
      if(visible[p]){
        projected++;
        if(near(ink,x,y,radius)&&!dashesOnVisible[p])confirmed++;
        else extra.push([x,y]);
      }
    }
    const sample=points=>points.filter((_,i)=>i%Math.max(1,Math.ceil(points.length/1500))===0);
    // A single missing portion of an orthogonal crease can indicate a different
    // cut, even when the surrounding long outline dominates the total coverage.
    // Follow the projected crease itself so neighbouring residuals do not join.
    const checkLocalCreases=model.orthogonal||model.chamferCreases;
    let unsupportedVisibleRun=0;
    // Count distinct projected pixels in long unsupported runs as well.
    // Several separate spurious creases can individually be shorter than the limit.
    const longUnmatchedRuns=new Set();
    if(checkLocalCreases&&extra.length){
      const unmatched=new Set(extra.map(([x,y])=>y*w+x));
      const minimumRun=Math.max(12,span*.04);
      for(const {visibleSamples} of edgeSamples){
        let run=[],previous=-2;
        const finishRun=()=>{
          unsupportedVisibleRun=Math.max(unsupportedVisibleRun,run.length);
          if(run.length>=minimumRun)for(const p of run)longUnmatchedRuns.add(p);
          run=[];
        };
        for(const {p,i} of visibleSamples){
          if(i!==previous+1||!unmatched.has(p))finishRun();
          if(unmatched.has(p))run.push(p);
          previous=i;
        }
        finishRun();
      }
    }
    const unmatchedInput=conflictSpans(missing,w,h,'unmatched-input');
    const unsupportedInputEdge=Boolean(checkLocalCreases&&unmatchedInput.some(line=>
      line.continuous&&line.length>=Math.max(16,span*.20)));
    const visiblePoints=[],hiddenPoints=[];
    for(let p=0;p<visible.length;p++){
      if(visible[p])visiblePoints.push([p%w,Math.floor(p/w)]);
      else if(dashEvidence[p])hiddenPoints.push([p%w,Math.floor(p/w)]);
    }
    return {view:axis?'俯视图':'主视图',interiorPixels:interior,visibleMatches,hiddenMatches,unresolvedPixels:unsupported,
      coverage:interior?(interior-unsupported)/interior:null,
      observedCoverage:observed?matched/observed:0,visibleCoverage:projected?confirmed/projected:0,lineTypeConflicts,
      unsupportedVisibleRun,
      unsupportedVisibleEdge:unsupportedVisibleRun>=Math.max(12,span*.12)||
        Boolean(model.orthogonal&&longUnmatchedRuns.size>=Math.max(24,span*.10)),unsupportedInputEdge,
      dashedVisiblePixels:dashesOnVisible.reduce((count,mark)=>count+mark,0),
      missing:sample(missing),extra:sample(extra),missingPixels:missing.length,extraPixels:extra.length,
      conflictSpans:[...unmatchedInput,...conflictSpans(extra,w,h,'unmatched-visible-projection'),
        ...conflictSpans(occlusion,w,h,'visibility-conflict')],
      visiblePoints,hiddenPoints,lineEvidence,centerlines,centerlinePoints,boreEvidence,
      conflicts:regions.flatMap((n,i)=>n>Math.max(8,interior*.08)?[(axis?'俯视图':'主视图')+['左侧','中部','右侧'][i]+'有内部图线未被候选解释']:[]),
      // Bounded overlay payload for the UI; never transmit photographs to a service.
      unresolved:unresolved.filter((_,i)=>i%Math.max(1,Math.ceil(unsupported/1500))===0)};
  });
}
