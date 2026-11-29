import {inkMask} from './sheet-recognition.mjs';
import {mapPoint} from './sheet-coordinates.mjs';

const turn=2*Math.PI;

export function sourcePoints(source,points){
  const {metadata}=source;
  const mapping=metadata.mapping?.rasterToOriginal;
  return {pixels:points,originalPixels:mapping?
    points.map(([x,y])=>mapPoint(mapping,[x+.5,y+.5])):null,
    filename:metadata.filename??null,sha256:metadata.sha256??null};
}

// Sample separated angular stations. Crossed axes and a touching page border do
// not get more votes for being long or thick. This also finds a fragmented rim.
function rimPoints(mask,[cx,cy,rx,ry],reach){
  const points=[];
  for(let station=0;station<96;station++){
    const angle=station*turn/96,co=Math.cos(angle),si=Math.sin(angle);
    const radius=Math.hypot(rx*co,ry*si);
    const at=delta=>[cx+(1+delta/radius)*rx*co,cy+(1+delta/radius)*ry*si];
    const runs=[];
    let start=null;
    for(let delta=-reach;delta<=reach+1;delta++){
      const [x,y]=at(delta).map(Math.round);
      const marked=delta<=reach&&x>=0&&x<mask.w&&y>=0&&y<mask.h&&mask.ink[y*mask.w+x];
      if(marked){start??=delta;continue;}
      if(start===null)continue;
      const thickness=delta-start;
      if(thickness<=Math.max(6,radius*.115)&&start>-reach&&delta<=reach)
        runs.push((start+delta-1)/2);
      start=null;
    }
    if(runs.length){
      const nearest=runs.reduce((a,b)=>Math.abs(a)<=Math.abs(b)?a:b);
      points.push({station,point:at(nearest)});
    }
  }
  return points;
}

export function refineRim(mask,guess){
  let model=guess.slice();
  const span=Math.min(model[2],model[3]);
  for(const fraction of [.20,.10,.06]){
    const stations=rimPoints(mask,model,Math.max(5,Math.ceil(span*fraction)));
    if(stations.length<38)return null;
    const loss=([x,y,rx,ry])=>stations.reduce((sum,{point:[u,v]})=>
      sum+Math.min(.004,(Math.hypot((u-x)/rx,(v-y)/ry)-1)**2),0);
    for(const step of [span*fraction*.30,span*fraction*.12,span*fraction*.045]){
      for(let pass=0;pass<2;pass++)for(let axis=0;axis<4;axis++){
        let best=loss(model);
        for(const sign of [-1,1]){
          const test=model.map((value,i)=>value+(axis===i?sign*step:0));
          const error=loss(test);
          if(error<best){model=test;best=error;}
        }
      }
    }
  }
  const stations=rimPoints(mask,model,Math.max(4,Math.ceil(span*.075)));
  return {model,stations};
}

export function measureNestedRim(source,threshold,mask,[cx,cy,rx,ry],ratio){
  const guess=[cx,cy,rx*ratio,ry*ratio];
  let rim=refineRim(mask,guess),basis='printed-ink';
  if(mask.color&&(!rim||rim.stations.length<53)){
    // Recover faint arcs only when independent color evidence backs the same conic.
    rim=refineRim(inkMask(source.image,threshold,false),guess);
    if(rim&&rimPoints(mask,rim.model,Math.max(5,Math.ceil(Math.min(rx,ry)*.05))).length<29)return null;
    basis='contrast-with-colored-corroboration';
  }
  return rim&&rim.stations.length>=53?{rim,basis}:null;
}

export function rimObservation(source,{model:[x,y,rx,ry],stations}){
  return {...sourcePoints(source,[[x,y],[x+rx,y],[x,y+ry]]),supportedStations:stations.length,
    samplePixels:stations.map(({point})=>point),axisRadii:[rx,ry]};
}
