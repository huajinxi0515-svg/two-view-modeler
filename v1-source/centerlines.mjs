import {classifyTrace} from './line-style.mjs';

// Detect a chain line where its axis actually crosses a fitted circle center.
export function findCircleCenterlines(ink,width,height,circles){
  const result=[];
  for(const circle of circles){
    const {x,y,rad}=circle;
    if(![x,y,rad].every(Number.isFinite)||rad<8)continue;
    const axes=[];
    for(const vertical of [false,true]){
      const centerAlong=vertical?y:x, centerAcross=vertical?x:y;
      const length=vertical?height:width, breadth=vertical?width:height;
      const first=Math.max(0,Math.ceil(centerAlong-rad*1.6));
      const last=Math.min(length-1,Math.floor(centerAlong+rad*1.6));
      const search=Math.max(1,Math.min(3,Math.ceil(rad*.06)));
      const index=(along,across)=>vertical?along*width+across:across*width+along;
      let best=null,cross=null;
      for(let shift=-search;shift<=search;shift++){
        const across=Math.round(centerAcross)+shift;
        if(across<0||across>=breadth)continue;
        const trace=[],samples=[],thickness=[];
        let before=0,after=0;
        for(let along=first;along<=last;along++){
          const sample=index(along,across),marked=Boolean(ink[sample]);
          trace.push({marked});
          if(!marked)continue;
          if(along<centerAlong-rad*.15)before++;
          if(along>centerAlong+rad*.15)after++;
          let left=across,right=across;
          while(left>0&&across-left<search+2&&ink[index(along,left-1)])left--;
          while(right+1<breadth&&right-across<search+2&&ink[index(along,right+1)])right++;
          samples.push({along,left,right});
          thickness.push(right-left+1);
        }
        if(Math.min(before,after)<rad*.22)continue;
        thickness.sort((a,b)=>a-b);
        const style=classifyTrace(trace,thickness[Math.floor(thickness.length/2)],rad*2);
        const chain=style.type==='centerline-candidate';
        const count=(start,end)=>samples.filter(({along})=>{
          const ratio=(along-centerAlong)/rad;
          return ratio>=start&&ratio<=end;
        }).length;
        // Camera rasterization often joins a dash to the circle perimeter.
        // Accept this weaker trace only when the other axis independently
        // crosses the same center and also extends beyond the circle.
        const paired=style.strokeWidth<=Math.max(3,rad*.13)&&style.gaps?.length>=1&&
          count(-.72,-.12)>=rad*.18&&count(.12,.72)>=rad*.18&&
          count(-1.6,-1.13)>=rad*.08&&count(1.13,1.6)>=rad*.08;
        if(!chain&&!paired)continue;
        const asPoint=along=>vertical?[across,along]:[along,across];
        const pixels=[];
        for(const {along,left,right} of samples){
          if(right-left+1>style.strokeWidth*1.6)continue;
          for(let p=left;p<=right;p++)pixels.push(index(along,p));
        }
        const line={...style,type:'centerline',from:asPoint(samples[0].along),to:asPoint(samples.at(-1).along),
          circleCenter:[x,y],offsetPixels:across-centerAcross,pixels};
        if(chain&&(!best||Math.abs(line.offsetPixels)<Math.abs(best.offsetPixels)))best=line;
        if(paired&&(!cross||pixels.length>cross.pixels.length))cross={...line,basis:'crossing-circle-axes'};
      }
      axes.push({best,cross});
    }
    const paired=axes.every(({best,cross})=>best||cross);
    for(const {best,cross} of axes)if(best||paired&&cross)result.push(best??cross);
    if(paired)continue;
    // A photographed chain line can move by one pixel across its long axis.
    // A single scan row then sees one long stroke, while a narrow ribbon still
    // shows a centered cross extending past both sides of a fitted hole.
    // Require independent evidence on both perpendicular axes. A solid spoke
    // or a circle perimeter alone must not become a drafting centerline.
    const ribbons=[false,true].map(vertical=>{
      const alongCenter=vertical?y:x,acrossCenter=Math.round(vertical?x:y);
      const length=vertical?height:width,breadth=vertical?width:height;
      const first=Math.max(0,Math.ceil(alongCenter-rad*2.8));
      const last=Math.min(length-1,Math.floor(alongCenter+rad*2.8));
      const hits=[],pixels=[];
      for(let along=first;along<=last;along++){
        let marked=false;
        for(let shift=-1;shift<=1;shift++){
          const across=acrossCenter+shift;
          if(across<0||across>=breadth)continue;
          const p=vertical?along*width+across:across*width+along;
          if(ink[p]){marked=true;pixels.push(p)}
        }
        hits.push(marked);
      }
      const count=(a,b)=>hits.reduce((sum,marked,i)=>{
        const ratio=(first+i-alongCenter)/rad;
        return sum+Number(marked&&ratio>=a&&ratio<=b);
      },0);
      const gaps=hits.reduce((sum,marked,i)=>sum+Number(!marked&&i>0&&hits[i-1]),0);
      const inner=Math.min(count(-.72,-.12),count(.12,.72))>=rad*.18;
      const outer=Math.min(count(-2.8,-1.13),count(1.13,2.8))>=rad*.08;
      return {vertical,first,last,pixels,inner,outer,gaps};
    });
    if(!ribbons.every(line=>line.inner&&line.outer&&line.gaps>=2))continue;
    for(const {vertical,first,last,pixels} of ribbons){
      const point=along=>vertical?[Math.round(x),along]:[along,Math.round(y)];
      result.push({type:'centerline',basis:'crossing-circle-ribbon',from:point(first),to:point(last),
        circleCenter:[x,y],offsetPixels:0,pixels});
    }
  }
  return result;
}
