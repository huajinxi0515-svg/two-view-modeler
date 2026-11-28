function median(values) {
  const sorted = values.slice().sort((a,b) => a-b);
  return sorted[Math.floor(sorted.length/2)];
}

// Work in units of the local stroke width. Ignore truncated periods when
// measuring regularity, but retain their pixels in the evidence overlay.
export function classifyTrace(trace, strokeWidth, viewWidth) {
  const marks = trace.map(sample => Boolean(sample.marked));
  const width = Math.max(1, strokeWidth);
  const runs = [];
  for (const marked of marks) {
    const last = runs.at(-1);
    if (last?.marked === marked) last.length++;
    else runs.push({marked,length:1});
  }
  const first = runs.findIndex(run => run.marked);
  if (first < 0) return {type:'empty'};
  const last = runs.findLastIndex(run => run.marked);
  let internal = runs.slice(first,last+1);
  // At a projected endpoint, a crossing outline can contribute a tiny hit.
  if (internal.length >= 7 && internal[0].length < width*.65) internal=internal.slice(2);
  if (internal.length >= 7 && internal.at(-1).length < width*.65) internal=internal.slice(0,-2);
  if (internal.length >= 7) {
    const typicalStroke=median(internal.filter(run=>run.marked).map(run=>run.length));
    const typicalGap=median(internal.filter(run=>!run.marked).map(run=>run.length));
    if (internal[0].length<typicalStroke*.5 && internal[1].length<typicalGap*.45) internal=internal.slice(2);
    if (internal.length>=7 && internal.at(-1).length<typicalStroke*.5 &&
        internal.at(-2).length<typicalGap*.45) internal=internal.slice(0,-2);
  }
  const gaps = internal.filter(run => !run.marked).map(run => run.length/width);
  const strokes = internal.filter(run => run.marked).map(run => run.length/width);
  const meaningfulGap = .65;
  const resolved = gaps.filter(length => length >= meaningfulGap);
  const evidence = {strokeWidth:width,strokes,gaps};
  if (!resolved.length) return {type:'continuous',...evidence};
  const complete = strokes.length > 3 ? strokes.slice(1,-1) : strokes;
  const regular = values => {
    const middle = median(values);
    return values.every(value => value >= middle*.45 && value <= middle*2.2);
  };
  const alternating = strokes.length >= 4 && [0,1].some(parity=>{
    const long=strokes.filter((_,i)=>i%2===parity);
    const short=strokes.filter((_,i)=>i%2!==parity);
    return Math.min(...long) > Math.max(...short)*1.9 && regular(long) && regular(short);
  });
  if (alternating && regular(gaps) && resolved.length===gaps.length)
    return {type:'centerline-candidate',...evidence};
  // A raster trace may retain several clear dash periods while one gap
  // approaches the sampling limit. Require repeated center-to-center spacing
  // around that gap, with multiple independently resolved gaps as evidence.
  const centers=strokes.slice(1).map((stroke,i)=>(strokes[i]+stroke)/2+gaps[i]);
  const interiorPeriods=centers.slice(1);
  const period=median(interiorPeriods);
  // At phone-photo resolution, a fine printed dash gap can occupy one pixel.
  // Accept that evidence only when at least three gaps repeat at a stable
  // center-to-center interval; isolated raster holes remain uncertain.
  const finePeriodic=width<=2.5&&resolved.length<3&&gaps.length>=3&&
    gaps.every(length=>length>=.45&&length<=median(gaps)*2.2)&&
    strokes.every(length=>length>=2)&&
    interiorPeriods.every(distance=>Math.abs(distance-period)<=period*.2);
  if(finePeriodic)return {type:'dashed',basis:'fine-repeated-period',...evidence};
  const periodicEvidence=resolved.length>=3&&resolved.length===gaps.length-1&&
    interiorPeriods.length>=3&&interiorPeriods.every(distance=>Math.abs(distance-period)<=period*.2);
  if (periodicEvidence&&strokes.every(length=>length>=.65))
    return {type:'dashed',basis:'repeated-period',...evidence};
  if (trace.length < Math.max(width*4,viewWidth*.045) ||
      resolved.length !== gaps.length ||
      strokes.some(length => length < .65) ||
      median(resolved) > median(complete)*4 || !regular(resolved) || !regular(complete))
    return {type:'uncertain',...evidence};
  return {type:'dashed',...evidence};
}



