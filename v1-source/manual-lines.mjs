import {analysisPoint,sourcePoint} from './coordinate-map.mjs';

export const manualLineTypes={
  contour:'外轮廓',visible:'内部可见边',hidden:'内部遮挡边',uncertain:'待确认'
};
const samePoint=(a,b)=>a.every((x,i)=>x===b[i]);
const pair=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);

export function readManualLines(value=[]){
  if(!Array.isArray(value)||value.length>12)throw Error('手动补线记录无效。');
  const ids=new Set();
  return value.map(record=>{
    const {view,width,height,from,to}=record??{};
    const point=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isInteger)&&
      p[0]>=0&&p[0]<width&&p[1]>=0&&p[1]<height;
    if(![0,1].includes(view)||![width,height].every(n=>Number.isInteger(n)&&n>0&&n<=600)||
       !point(from)||!point(to)||from.every((n,i)=>n===to[i]))
      throw Error('手动补线端点无效。');
    if(record.version===undefined)return {view,width,height,from,to};
    const {id,sourceFrom,sourceTo,sourceSize,semantic,lineType,createdAt,state}=record;
    if(record.version!==1||typeof id!=='string'||!/^[\w-]{1,100}$/.test(id)||ids.has(id)||
        !Object.hasOwn(manualLineTypes,semantic)||lineType!==styleFor(semantic)||
        !Number.isFinite(createdAt)||!['added','modified'].includes(state)||
        !pair(sourceSize)||!sourceSize.every(n=>Number.isInteger(n)&&n>0)||
        ![sourceFrom,sourceTo].every(p=>pair(p)&&p.every((n,i)=>n>=0&&n<sourceSize[i]))||
        samePoint(sourceFrom,sourceTo))throw Error('手动补线源坐标或版本无效。');
    ids.add(id);
    return {version:1,id,view,width,height,from,to,sourceFrom,sourceTo,sourceSize,semantic,lineType,
      normalizedFrom:sourceFrom.map((x,i)=>x/sourceSize[i]),
      normalizedTo:sourceTo.map((x,i)=>x/sourceSize[i]),createdAt,state};
  });
}

const styleFor=semantic=>semantic==='hidden'?'dashed':semantic==='uncertain'?'unknown':'continuous';

export function createManualLine({view,width,height,from,to,mapping,deskew,semantic,previous,id,createdAt=Date.now()}){
  const source=point=>sourcePoint(point,mapping,deskew).map(n=>Math.abs(n)<1e-9?0:n);
  return readManualLines([{version:1,id:previous?.id??id,view,width,height,from,to,semantic,
    lineType:styleFor(semantic),state:previous?'modified':'added',createdAt:previous?.createdAt??createdAt,
    sourceSize:[mapping.width,mapping.height],sourceFrom:source(from),sourceTo:source(to)}])[0];
}

export function isDuplicateManualLine(lines,line){
  const near=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])<=1;
  return lines.some(other=>other.id!==line.id&&other.view===line.view&&other.semantic===line.semantic&&
    other.sourceFrom&&((near(other.sourceFrom,line.sourceFrom)&&near(other.sourceTo,line.sourceTo))||
      (near(other.sourceFrom,line.sourceTo)&&near(other.sourceTo,line.sourceFrom))));
}

export function resolveManualLines(lines,images,mappings=[],transforms=[]){
  return lines.map((record,index)=>{
    const {view}=record,{width,height}=images[view],mapping=mappings[view];
    let {from,to}=record;
    const id=record.id??`legacy-${view}-${index}`;
    const info={id,view,semantic:record.semantic??'contour',lineType:record.lineType??'continuous',
      enteredRecognition:false,constraintId:null};
    if(record.version===1){
      if(!mapping||mapping.width!==record.sourceSize[0]||mapping.height!==record.sourceSize[1])
        return {...info,status:'source-unavailable'};
      [from,to]=[record.sourceFrom,record.sourceTo].map(p=>analysisPoint(p,mapping,transforms[view]).map(Math.round));
    }else if(record.width!==width||record.height!==height)return {...info,status:'legacy-size-mismatch'};
    if(![from,to].every(p=>p.every((n,i)=>n>=0&&n<[width,height][i]))||samePoint(from,to))
      return {...info,status:'outside-crop'};
    return {...info,from,to,width,height,status:info.semantic==='uncertain'?'pending':'ready'};
  });
}

export function manualPixels({from,to,lineType}){
  const [dx,dy]=to.map((n,i)=>n-from[i]);
  const steps=Math.max(1,Math.abs(dx),Math.abs(dy));
  // Reserve short gaps so the existing track classifier receives dashed evidence.
  const length=Math.hypot(dx,dy);
  const period=Math.max(5,Math.min(12,length/4.5));
  const points=[];
  for(let j=0;j<=steps;j++){
    if(lineType==='dashed'&&(j*length/steps)%period>period*.58)continue;
    points.push([Math.round(from[0]+dx*j/steps),Math.round(from[1]+dy*j/steps)]);
  }
  return points;
}

export function withManualLines(image,lines){
  if(!lines.length)return image;
  const {width,height}=image;
  if(lines.some(line=>line.width!==width||line.height!==height))
    throw Error('裁剪尺寸已改变，请在新的识别图上重新补线。');
  const data=new Uint8ClampedArray(image.data);
  for(const line of lines){
    for(const [x,y] of manualPixels(line)){
      const offset=(y*width+x)*4;
      data.fill(0,offset,offset+3);
      data[offset+3]=255;
    }
  }
  return {width,height,data};
}

export function applyManualEvidence(images,lines){
  const contour=images.map(()=>[]),internal=images.map(()=>[]);
  const seen=images.map(()=>new Map());
  for(const line of lines){
    if(line.status!=='ready')continue;
    const {width,data}=images[line.view];
    const used=seen[line.view].get(line.semantic)??new Set();
    const indices=manualPixels(line).map(([x,y])=>y*width+x);
    line.addedPixels=indices.filter(p=>data[p*4]>=128&&!used.has(p)).length;
    line.enteredRecognition=true;
    if(!line.addedPixels){line.status='redundant';continue}
    line.status='applied';
    line.constraintId=`manual:${line.id}`;
    indices.forEach(p=>used.add(p));
    seen[line.view].set(line.semantic,used);
    (line.semantic==='contour'?contour:internal)[line.view].push(line);
  }
  const contourImages=images.map((image,i)=>withManualLines(image,contour[i]));
  return {contourImages,solverImages:contourImages.map((image,i)=>withManualLines(image,internal[i]))};
}

export function editManualHistory(history,operation,line,target=line){
  const {lines,past=[],future=[]}=history;
  if(operation==='undo'&&past.length)
    return {lines:past.at(-1),past:past.slice(0,-1),future:[lines,...future],operation};
  if(operation==='redo'&&future.length)
    return {lines:future[0],past:[...past,lines],future:future.slice(1),operation};
  if(operation==='add'||operation==='modify'){
    if(isDuplicateManualLine(lines,line)||operation==='add'&&lines.length>=12)return history;
    if(operation==='modify'&&!lines.includes(target))return history;
    const next=operation==='add'?[...lines,line]:lines.map(old=>old===target?line:old);
    return {lines:next,past:[...past.slice(-23),lines],future:[],operation};
  }
  if(operation==='delete'&&lines.includes(target))
    return {lines:lines.filter(old=>old!==target),past:[...past.slice(-23),lines],future:[],operation};
  return history;
}

export function createAnalysisGate(){
  let version=0,attempt=0,active=false;
  return {
    invalidate(){active=false;return ++version},
    open(){active=true;attempt=0;return ++version},
    request(){return {analysisVersion:version,attemptVersion:++attempt}},
    accepts(message){return active&&message?.analysisVersion===version&&message.attemptVersion===attempt},
    finish(){active=false}
  };
}
