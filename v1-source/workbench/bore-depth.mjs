import {classifyTrace} from '../line-style.mjs';

const median=values=>values.slice().sort((a,b)=>a-b)[Math.floor(values.length/2)];
const fullPair=pair=>pair.every(track=>track?.full);

function floorRows({raster,box,scale,tracks},tolerance){
  const [a,b]=tracks;
  if(!a||!b||Math.max(a.inkExtent[0],b.inkExtent[0])>.17)return [];
  const {w,ink}=raster,width=b.column-a.column,height=box.b-box.t;
  if(width<10)return [];
  const band=Math.max(2,Math.ceil(scale*tolerance));
  const last=Math.max(a.last,b.last);
  const nearEnd=Math.min(height*.15,Math.max(a.gapLength,b.gapLength,band)+band);
  if(Math.abs(a.last-b.last)>nearEnd)return [];
  const firstRow=Math.ceil(Math.max(box.t+band+2,last-band));
  const lastRow=Math.floor(Math.min(box.b-band-2,last+nearEnd));
  const inset=Math.max(2,Math.min(4,Math.floor(width*.11)));
  const start=a.column+inset,end=b.column-inset;
  const rows=[];
  for(let row=firstRow;row<=lastRow;row++){
    const trace=[],widths=[];
    for(let x=start;x<=end;x++){
      const p=row*w+x,marked=Boolean(ink[p]);
      trace.push({marked});
      if(!marked)continue;
      let thickness=1;
      for(const sign of [-1,1])for(let i=1;i<=band+1&&ink[p+sign*i*w];i++)thickness++;
      widths.push(thickness);
    }
    if(!widths.length)continue;
    const style=classifyTrace(trace,median(widths),width);
    if(style.type!=='dashed'||style.strokes.length<2)continue;
    const first=trace.findIndex(v=>v.marked),last=trace.findLastIndex(v=>v.marked);
    if(first>width*.24||end-start-last>width*.24)continue;
    rows.push({row,from:[start+first,row],to:[start+last,row],strokes:style.strokes.length});
  }
  return rows;
}

export function singleBoreDepth(elevations,height,userFraction,tolerance){
  const observations=elevations.map(elevation=>{
    const rows=floorRows(elevation,tolerance);
    const split=rows.some((row,i)=>i>0&&row.row-rows[i-1].row>2);
    return {...elevation,split,floor:rows.length&&!split?rows[Math.floor(rows.length/2)]:null};
  });
  const withFloor=observations.filter(item=>item.floor);
  const depths=withFloor.map(item=>(item.floor.row-item.box.t)/item.scale);
  const through=observations.filter(item=>!item.floor&&fullPair(item.tracks));
  const error=reason=>({reason,observations,state:'conflict'});
  if(observations.some(item=>item.split)||depths.some(depth=>Math.abs(depth-depths[0])>tolerance)||
    depths.length&&through.length)return error('孔底或贯通证据在立面之间发生冲突。');
  const measured=depths.length?depths.reduce((a,b)=>a+b,0)/depths.length:null;
  const userDepth=userFraction==null?null:userFraction*height;
  if(userDepth!=null&&(!Number.isFinite(userDepth)||userDepth<=0||userDepth>=height))
    return error('请输入大于 0%、小于 100% 的盲孔深度。');
  if(userDepth!=null&&(through.length||measured!=null&&Math.abs(userDepth-measured)>tolerance))
    return error('输入孔深与已识别的孔底或贯通虚线不一致。');
  const depth=measured??userDepth;
  if(depth!=null){
    if(height-depth<=tolerance||observations.some(({box,scale,tracks})=>
      tracks.some(track=>track&&(track.last-box.t)/scale>depth+tolerance)))
      return error('孔底与外底面过近，或虚线延伸超过所确认的孔底。');
    return {state:'blind',depth,source:measured!=null?'photo-floor':'user',
      views:withFloor.map(item=>item.role),observations};
  }
  if(through.length)return {state:'through',depth:height,source:'through-tracks',
    views:through.map(item=>item.role),observations};
  return {state:'unresolved',observations,reason:'圆孔深度待确认。请补充贯通虚线、孔底线或明确的孔深。'};
}

export function boreReference({tracks,box,floor},state){
  const lines=tracks.flatMap(track=>{
    if(!track)return [];
    const to=floor?.row??(state==='through'&&track.full?box.b:track.last);
    const from=floor||state==='through'&&track.full?box.t:track.first;
    return to>from?[{kind:'hidden',from:[track.column,from],to:[track.column,to]}]:[];
  });
  if(floor&&lines.length===2)lines.push({kind:'hidden',from:lines[0].to,to:lines[1].to});
  return lines;
}
