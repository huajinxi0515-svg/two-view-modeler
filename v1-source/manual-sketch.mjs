import {intersectLines,solveSketch} from './sketch-solver.mjs';

// Confirmed manual pixels are locked observations in each individual view.
// Two nearby endpoints remain separate. Only exact contact yields an explicit
// connection, so the diagnostic pass cannot introduce inferred geometry.
export function manualSketchDiagnostics(evidence){
  const output=[];
  for(const view of [0,1]){
    const lines=evidence.filter(line=>line.view===view&&line.status==='applied');
    if(!lines.length)continue;
    const points=[],segments=[],constraints=[],endpoints=new Map();
    for(const line of lines){
      const {id,from,to}=line;
      for(const [kind,xy] of [['start',from],['end',to]]){
        const pointId=`${id}:${kind}`;
        points.push({id:pointId,xy,fixed:true});
        const key=xy.join(','),previous=endpoints.get(key);
        if(previous)constraints.push({id:`connection:${pointId}`,type:'coincident',a:previous,b:pointId});
        else endpoints.set(key,pointId);
      }
      segments.push({id,start:`${id}:start`,end:`${id}:end`});
      constraints.push({id:`length:${id}`,type:'length',line:id,value:Math.hypot(to[0]-from[0],to[1]-from[1])});
    }
    const intersections=[];
    for(const [i,a] of lines.entries())for(const b of lines.slice(i+1)){
      const hit=intersectLines(a.from,a.to,b.from,b.to);
      if(hit.kind==='intersection'&&hit.onSegments)intersections.push({a:a.id,b:b.id,point:hit.point});
    }
    const result=solveSketch({points,segments,constraints});
    for(const line of lines){
      const segment=result.geometry.segments.find(segment=>segment.id===line.id);
      line.sketch={length:segment.length,direction:segment.direction,
        satisfied:result.satisfied.filter(id=>id===`length:${line.id}`||constraints.some(c=>
          c.id===id&&c.type==='coincident'&&[c.a,c.b].some(p=>p===`${line.id}:start`||p===`${line.id}:end`)))};
    }
    output.push({view,...result,intersections});
  }
  return output;
}
