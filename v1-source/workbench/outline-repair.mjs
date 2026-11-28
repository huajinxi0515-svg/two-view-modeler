import {components} from '../round.mjs';
import {preparePhoto} from '../preprocess.mjs';
import {manualPixels} from '../manual-lines.mjs';

const offsets=w=>[-w,-w+1,1,w+1,w,w-1,-1,-w-1];

function thin(mask,w,points){
  const distance=offsets(w);
  let changed,passes=0;
  do{
    changed=false;
    for(const odd of [false,true]){
      const remove=[];
      for(const p of points){
        if(!mask[p])continue;
        const n=distance.map(delta=>mask[p+delta]);
        const count=n.reduce((sum,v)=>sum+v,0);
        if(count<2||count>6||n.filter((v,i)=>!v&&n[(i+1)%8]).length!==1)continue;
        if((odd?n[0]*n[2]*n[6]:n[0]*n[2]*n[4])||
           (odd?n[0]*n[4]*n[6]:n[2]*n[4]*n[6]))continue;
        remove.push(p);
      }
      if(remove.length)changed=true;
      for(const p of remove)mask[p]=0;
    }
  }while(changed&&++passes<16);
  return changed?null:mask;
}

function enclosed(mask,w,h){
  const seen=new Uint8Array(mask.length),queue=new Int32Array(mask.length);
  let tail=1;
  seen[0]=1;
  for(let i=0;i<tail;i++){
    const p=queue[i],x=p%w;
    for(const next of [x?p-1:-1,x<w-1?p+1:-1,p-w,p+w]){
      if(next<0||next>=w*h||mask[next]||seen[next])continue;
      seen[next]=1;
      queue[tail++]=next;
    }
  }
  return mask.reduce((count,p,i)=>count+Number(!p&&!seen[i]),0);
}

function tips(mask,points,w,reach){
  const distance=offsets(w),point=p=>[p%w,Math.floor(p/w)];
  const adjacent=p=>distance.map(delta=>p+delta).filter(other=>mask[other]);
  return points.flatMap(start=>{
    if(!mask[start]||adjacent(start).length!==1)return [];
    let previous=-1,current=start;
    for(let i=0;i<reach;i++){
      const next=adjacent(current).filter(p=>p!==previous);
      if(next.length!==1)break;
      previous=current;
      current=next[0];
    }
    const from=point(start),inward=point(current);
    const dir=from.map((v,i)=>v-inward[i]),length=Math.hypot(...dir);
    return length>=reach*.55?[{from,dir:dir.map(v=>v/length),length}]:[];
  });
}

export function suggestOutlineRepair(image,threshold){
  const {width:w,height:h}=image,prepared=preparePhoto(image,threshold);
  const empty=reason=>({reason,edit:null});
  if(!prepared.binary)return empty('找不到可可靠修补的外轮廓。');
  const all=Uint8Array.from({length:w*h},(_,i)=>Number(prepared.image.data[i*4]<128));
  const [part,other]=components({w,h,ink:all});
  if(!part)return empty('找不到可可靠修补的外轮廓。');
  const [l,t,r,b]=part.bounds;
  if(l<2||t<2||r>=w-2||b>=h-2)return empty('主体图线靠近裁图边缘，请先扩大裁图或擦除贴边杂线。');
  const area=(r-l)*(b-t),size=Math.min(r-l,b-t);
  if(size<20||other?.queue.length>part.queue.length*.5&&
    (other.bounds[0]<l||other.bounds[1]<t||other.bounds[2]>r||other.bounds[3]>b))
    return empty('有多个轮廓或缺失较大，请手动确认。');
  const mask=new Uint8Array(w*h);
  for(const p of part.queue)mask[p]=1;
  const before=enclosed(mask,w,h);
  if(before>=area*.15)return empty('已找到闭合区域，无需自动补外轮廓。');
  const gap=Math.max(3,Math.min(12,Math.round(size*.035)));
  const skeleton=thin(mask.slice(),w,part.queue);
  if(!skeleton)return empty('笔迹过厚，无法确认自动补线端点。');
  const endpoints=tips(skeleton,part.queue,w,Math.max(5,gap+2));
  if(endpoints.length>32)return empty('端点过多，请先清理杂线。');
  const possible=[];
  for(const [i,a] of endpoints.entries()){
    for(const b of endpoints.slice(i+1)){
      const dir=b.from.map((v,k)=>v-a.from[k]),length=Math.hypot(...dir);
      // Thinning retracts endpoints on a thick stroke. Bound the observed
      // blank interval separately from the distance between skeleton tips.
      if(length<2||length>gap+8)continue;
      const aligned=dir.reduce((sum,v,k)=>sum+v*a.dir[k],0);
      const opposite=dir.reduce((sum,v,k)=>sum-v*b.dir[k],0);
      if(Math.min(aligned,opposite)<length*.91)continue;
      const points=manualPixels({from:a.from,to:b.from});
      const missing=points.map(([x,y])=>!all[y*w+x]);
      const first=missing.indexOf(true),last=missing.lastIndexOf(true);
      const blank=last-first+1;
      if(first<1||last>=points.length-1||blank>gap||Math.min(a.length,b.length)<blank||
        !missing.slice(first,last+1).every(Boolean))continue;
      possible.push({kind:'auto',radius:1.35,points:[a.from,b.from]});
    }
  }
  if(possible.length!==1)return empty(possible.length?'有多个可能的连法，请手动确认。':'没有方向一致的短缺口，请手动确认。');
  const [edit]=possible;
  for(const [x,y] of manualPixels({from:edit.points[0],to:edit.points[1]}))mask[y*w+x]=1;
  if(enclosed(mask,w,h)-before<area*.20)return empty('补线无法形成可信的主体封闭区域。');
  return {edit,reason:'已预览一处短缺口。核对青色线后应用。'};
}
