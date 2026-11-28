import {classifyTrace} from './line-style.mjs';

// Extract horizontal and vertical graph edges independently of a model.
// A narrow band consolidates adjacent raster rows into one stroke.
export function straightTracks(image, view, threshold) {
  const {width, height, data} = image;
  const span = view.r - view.l;
  const ink=new Uint8Array(width*height);
  for(let p=0;p<ink.length;p++){
    const i=p*4;
    ink[p]=Number(data[i+3]>100&&data[i]*.299+data[i+1]*.587+data[i+2]*.114<threshold);
  }
  const tracks = [];
  for (const vertical of [false, true]) {
    const [fixedStart, fixedEnd, start, end] = vertical
      ? [view.l, view.r, view.t, view.b] : [view.t, view.b, view.l, view.r];
    const band = Math.max(1, Math.round(span * .004));
    const minimum = Math.max(10, Math.round(span * .075));
    const pixel = vertical
      ? (fixed,p) => fixed>=0&&fixed<width ? ink[p*width+fixed] : 0
      : (fixed,p) => fixed>=0&&fixed<height ? ink[fixed*width+p] : 0;
    for (let fixed = fixedStart; fixed <= fixedEnd; fixed++) {
      const marks = new Uint8Array(end-start+1);
      for (let p = start; p <= end; p++) {
        for (let offset = -band; offset <= band; offset++) {
          if(pixel(fixed+offset,p)){marks[p-start]=1;break}
        }
      }
      let first = -1, last = -1, support = 0;
      for (let i = 0; i <= marks.length; i++) {
        if (marks[i]) {
          if (first < 0) first = i;
          last = i;
          support++;
        } else if (first >= 0 && (i === marks.length || i - last > Math.max(4, span * .035))) {
          const length = last - first + 1;
          if (length >= minimum && support >= length * .42) {
            let center=fixed, centerSupport=0;
            for(let offset=-band;offset<=band;offset++){
              const candidate=fixed+offset;
              let hits=0;
              for(let p=first+start;p<=last+start;p++)hits+=pixel(candidate,p);
              if(hits>centerSupport||hits===centerSupport&&Math.abs(offset)<Math.abs(center-fixed)){
                center=candidate;centerSupport=hits;
              }
            }
            const trace=[], widths=[];
            for(let p=first+start;p<=last+start;p++){
              const marked=Boolean(pixel(center,p));
              trace.push({marked});
              if(!marked)continue;
              let thickness=1;
              for(const direction of [-1,1])
                for(let d=1;d<=band+2&&pixel(center+direction*d,p);d++)thickness++;
              widths.push(thickness);
            }
            widths.sort((a,b)=>a-b);
            const {type} = classifyTrace(trace,widths[Math.floor(widths.length/2)]??1,span);
            if (type === 'continuous' || type === 'dashed')
              tracks.push({vertical, fixed:center, start:start + first, end:start + last, type, support:centerSupport});
          }
          first = -1;
          support = 0;
        }
      }
    }
  }
  const selected = [];
  tracks.sort((a, b) => b.support - a.support);
  for (const line of tracks) {
    const parallel = selected.some(other => other.vertical === line.vertical &&
      Math.abs(other.fixed - line.fixed) <= Math.max(3, span * .016) &&
      Math.min(other.end,line.end) - Math.max(other.start,line.start) >= (line.end-line.start)*.55);
    if (!parallel) selected.push(line);
  }
  return selected;
}

function splitPlanes(values, min, max, tolerance) {
  const groups = [];
  for (const value of values.sort((a,b) => a-b)) {
    if (value <= min + tolerance || value >= max - tolerance) continue;
    const last = groups.at(-1);
    if (last && value - last[0] <= tolerance) last.push(value);
    else groups.push([value]);
  }
  return [min, ...groups.map(group => group.reduce((a,b) => a+b,0)/group.length), max];
}

function boundaryMesh(cells, planes, size, index) {
  const vertices = [], indices = [];
  const corners = [
    [[0,0,0],[0,0,1],[0,1,1],[0,1,0]], [[1,0,0],[1,1,0],[1,1,1],[1,0,1]],
    [[0,0,0],[1,0,0],[1,0,1],[0,0,1]], [[0,1,0],[0,1,1],[1,1,1],[1,1,0]],
    [[0,0,0],[0,1,0],[1,1,0],[1,0,0]], [[0,0,1],[1,0,1],[1,1,1],[0,1,1]]
  ];
  for (let x=0; x<size[0]; x++) for (let y=0; y<size[1]; y++) for (let z=0; z<size[2]; z++) {
    if (!cells[index(x,y,z)]) continue;
    const cell = [x,y,z];
    for (let face=0; face<6; face++) {
      const neighbor = cell.slice();
      neighbor[face >> 1] += face % 2 ? 1 : -1;
      if (cells[index(...neighbor)]) continue;
      const i = vertices.length / 3;
      for (const corner of corners[face]) vertices.push(...corner.map((delta, axis) => planes[axis][cell[axis] + delta]));
      indices.push(i,i+1,i+2,i,i+2,i+3);
    }
  }
  return {vertices,indices,type:'正交切槽与台阶组合体',orthogonal:true};
}

function gridIndex([nx,ny,nz]) {
  return (x,y,z) => x<0 || y<0 || z<0 || x>=nx || y>=ny || z>=nz ? -1 : (x*ny+y)*nz+z;
}

function cutBox(original, [x,y,z,xx,yy,zz], index) {
  const cells=original.slice();
  let removed=false;
  for(let i=x;i<xx;i++)for(let j=y;j<yy;j++)for(let k=z;k<zz;k++){
    const cell=index(i,j,k);
    if(cells[cell]){cells[cell]=0;removed=true}
  }
  return removed?cells:null;
}

export function replayOrthogonal({planes,hull,boxes}) {
  const size=planes.map(axis=>axis.length-1),index=gridIndex(size);
  const initial=Uint8Array.from(hull,Number);
  const cells=boxes.reduce((cells,box)=>cutBox(cells,box,index),initial);
  return boundaryMesh(cells,planes,size,index);
}

function isConnected(cells, size, index) {
  const seed=cells.indexOf(1);
  if(seed<0)return false;
  const seen=new Uint8Array(cells.length);
  const queue=[seed];
  seen[seed]=1;
  for(let i=0;i<queue.length;i++){
    const id=queue[i], yz=size[1]*size[2];
    const x=Math.floor(id/yz), y=Math.floor(id%yz/size[2]), z=id%size[2];
    for(const next of [index(x-1,y,z),index(x+1,y,z),index(x,y-1,z),index(x,y+1,z),index(x,y,z-1),index(x,y,z+1)]){
      if(cells[next]&&!seen[next]){seen[next]=1;queue.push(next)}
    }
  }
  return queue.length===cells.reduce((sum,cell)=>sum+cell,0);
}

// Search rectangular material removals from the intersection of the two
// silhouette extrusions. A cell boundary is evaluated in both viewing
// directions before spending time on the full mesh projection audit.
export function orthogonalCandidates(images, views, levels, manualTracks) {
  if (!views.every(view => view?.upper && view?.lower && view.r > view.l && view.b > view.t)) return [];
  const tracks = images.map((image,i) => [...straightTracks(image,views[i],levels[i]),...(manualTracks?.[i]??[])]);
  const bounds = views.map(view => view.r-view.l);
  const verticalSize = views.map((view,i) => (view.b-view.t)/bounds[i]);
  const lines = tracks.map((viewTracks,i) => {
    const view = views[i], span = bounds[i];
    const shared = x => (x-view.l)/span;
    const other = y => i ? (y-view.t)/span : (view.b-y)/span;
    return viewTracks.map(line => {
      const along = line.vertical ? other : shared;
      const [start,end] = [along(line.start),along(line.end)].sort((a,b) => a-b);
      return {...line,fixed:(line.vertical ? shared : other)(line.fixed),start,end};
    });
  });
  const tolerance = .024;
  const coordinates = (view, vertical) => view.filter(line => line.vertical === vertical).map(line => line.fixed);
  const planes = [
    splitPlanes(lines.flatMap(view => coordinates(view,true)),0,1,tolerance),
    ...lines.map((view,i) => splitPlanes(coordinates(view,false),0,verticalSize[i],tolerance))
  ];
  if (planes.some(axis => axis.length > 7) || planes.every(axis => axis.length === 2)) return [];
  const size = planes.map(axis => axis.length-1);
  const index = gridIndex(size);
  const mid = (axis,j) => (planes[axis][j]+planes[axis][j+1])/2;
  const inside = (i,x,value) => {
    const view = views[i], px = Math.round(x*bounds[i]);
    const py = i ? view.t + value*bounds[i] : view.b - value*bounds[i];
    return py >= view.upper[px] && py <= view.lower[px];
  };
  const hull = new Uint8Array(size[0]*size[1]*size[2]);
  for (let x=0; x<size[0]; x++) for (let y=0; y<size[1]; y++) for (let z=0; z<size[2]; z++)
    hull[index(x,y,z)] = Number(inside(0,mid(0,x),mid(1,y)) && inside(1,mid(0,x),mid(2,z)));

  const checks = [];
  for (let view=0; view<2; view++) {
    const other = view+1, depth = view ? 1 : 2;
    for (const vertical of [false,true]) {
      const fixed = vertical ? 0 : other, along = vertical ? other : 0;
      for (let p=0; p<planes[fixed].length; p++) for (let s=0; s<size[along]; s++) {
        const pos=planes[fixed][p], center=mid(along,s);
        const evidence=lines[view].find(line => line.vertical===vertical &&
          Math.abs(line.fixed-pos)<=tolerance && center>=line.start && center<=line.end);
        const row = side => Array.from({length:size[depth]},(_,d) => {
          const cell = [0,0,0];
          cell[fixed]=p+side;cell[along]=s;cell[depth]=d;
          return index(...cell);
        });
        checks.push({view,a:row(-1),b:row(0),expected:evidence?.type,
          weight:planes[along][s+1]-planes[along][s]});
      }
    }
  }
  const classify = (cells,a,b) => {
    let frontA=-1,frontB=-1,hidden=false;
    for (let d=a.length-1; d>=0; d--) {
      const left=Boolean(cells[a[d]]),right=Boolean(cells[b[d]]);
      if (left && frontA<0) frontA=d;
      if (right && frontB<0) frontB=d;
      // An odd number of occupied cells around the axis denotes a crease.
      const count=Number(left)+Number(right)+Number(Boolean(cells[a[d+1]]))+Number(Boolean(cells[b[d+1]]));
      if (count%2) hidden=true;
    }
    if (frontA!==frontB) return 'continuous';
    return hidden ? 'dashed' : undefined;
  };
  for(const check of checks)check.hullType=classify(hull,check.a,check.b);
  const loss = cells => {
    let value=0, improvements=[0,0];
    for (const {view,a,b,expected,weight,hullType} of checks) {
      const actual=classify(cells,a,b);
      if (actual===expected && actual && hullType!==actual) improvements[view]+=weight;
      if (actual!==expected && (expected || actual==='continuous')) value+=weight;
      else if (actual==='dashed' && !expected && hullType!==actual) value+=weight*.30;
    }
    return {value,improvements};
  };
  const baseline=loss(hull).value;
  if (baseline<.08) return [];
  const ranked=[];
  const unique=new Set();
  const tryCuts = (original, previousLoss, parentBoxes) => {
    const cuts=[];
    for (let x=0; x<size[0]; x++) for (let xx=x+1; xx<=size[0]; xx++)
      for (let y=0; y<size[1]; y++) for (let yy=y+1; yy<=size[1]; yy++)
        for (let z=0; z<size[2]; z++) for (let zz=z+1; zz<=size[2]; zz++) {
          const box=[x,y,z,xx,yy,zz];
          const cells=cutBox(original,box,index);
          if (!cells) continue;
          const key=cells.join('');
          if (unique.has(key)) continue;
          const {value,improvements}=loss(cells);
          // A further cut must explain new evidence. Do not remove additional
          // material if the observed projections cannot support that step.
          if (value>=previousLoss-.04) continue;
          unique.add(key);
          const candidate={value,cells,boxes:[...parentBoxes,box]};
          cuts.push(candidate);
          if (improvements.every(amount => amount>=.04)) ranked.push(candidate);
        }
    return cuts.sort((a,b)=>a.value-b.value).slice(0,3);
  };
  for (const {cells,value,boxes} of tryCuts(hull,baseline,[])) tryCuts(cells,value,boxes);
  const connected=ranked.sort((a,b)=>a.value-b.value).filter(({cells})=>isConnected(cells,size,index));
  return connected.filter(({value})=>value<=connected[0].value+.045).slice(0,5)
    .map(({cells,boxes})=>({...boundaryMesh(cells,planes,size,index),cutPlan:{planes,hull:hull.join(''),boxes}}));
}
