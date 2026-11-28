import {mapPoint,cropMapping} from './sheet-coordinates.mjs';
import {pointerCrop,rotateSelection} from './selection-state.mjs';
import {canvasCrop} from './photo-source.mjs';
import {inspectSelection} from './selection-quality.mjs';
import {download} from '../export.mjs';

const get=id=>document.getElementById('selection-'+id);
const ns='http://www.w3.org/2000/svg';
export const selectionRoles={pending:'待确认',front:'主视图',top:'俯视图',left:'左视图',other:'其他区域'};
const confidence={low:'低置信',medium:'中等置信',high:'高置信'};
const size=image=>[image.width,image.height];
const whole=image=>[0,0,...size(image)];
const solidRole=role=>['front','top','left'].includes(role);

function boxPoints([x,y,right,bottom]){
  return [[x,y],[right,y],[right,bottom],[x,bottom]];
}

function rotateImage(image,turn){
  const rotated=document.createElement('canvas');
  [rotated.width,rotated.height]=[image.height,image.width];
  const context=rotated.getContext('2d');
  if(turn===1)context.translate(image.height,0);
  else context.translate(0,image.width);
  context.rotate(turn*Math.PI/2);
  context.drawImage(image,0,0);
  return rotated;
}

function svg(tag,attributes){
  const node=document.createElementNS(ns,tag);
  for(const [key,value] of Object.entries(attributes))node.setAttribute(key,value);
  return node;
}

export class SelectionEditor {
  constructor(threshold){
    this.threshold=threshold;
    this.dialog=get('dialog');
    this.overlay=get('overlay');
    this.preview=get('preview');
    this.map=get('map');
    this.overlay.addEventListener('pointerdown',event=>this.start(event));
    this.overlay.addEventListener('pointermove',event=>this.move(event));
    this.overlay.addEventListener('pointerup',event=>this.finish(event));
    this.overlay.addEventListener('pointercancel',()=>{this.drag=null;this.draw();});
    this.overlay.addEventListener('keydown',event=>{
      const directions={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
      const direction=directions[event.key],region=this.current();
      if(!direction||!region||this.creating)return;
      event.preventDefault();
      const handle=event.shiftKey?'se':'move';
      const crop=pointerCrop(region.crop,handle,[0,0],direction.map(v=>v*(event.altKey?8:1)),size(this.state.image));
      if(crop.some((value,i)=>value!==region.crop[i]))this.update(region,{crop},'keyboard-'+handle);
    });
    get('zoom').addEventListener('input',event=>{this.map.style.width=event.target.value+'%';this.draw();});
    get('original').addEventListener('click',()=>{this.showSource=!this.showSource;this.render();});
    get('new').addEventListener('click',()=>{
      this.creating=!this.creating;
      this.render();
    });
    get('delete').addEventListener('click',()=>{
      this.apply({...this.state,regions:this.state.regions.filter(item=>item.id!==this.active)},'delete',null);
    });
    get('restore').addEventListener('click',()=>{
      const current=this.current();
      if(current?.recommended)this.update(current,{crop:current.recommended.slice()},'restore');
    });
    for(const turn of [-1,1])get(turn===1?'right':'left').addEventListener('click',()=>{
      this.apply(rotateSelection(this.state,turn,rotateImage),'rotate-'+turn,this.active);
    });
    get('undo').addEventListener('click',()=>this.rewind(this.past,this.future,'undo'));
    get('redo').addEventListener('click',()=>this.rewind(this.future,this.past,'redo'));
    get('role').addEventListener('change',event=>{
      const current=this.current(),assignment=event.target.value;
      if(!current)return;
      const regions=this.state.regions.map(region=>region.id===current.id?{...region,assignment}:
        solidRole(assignment)&&region.assignment===assignment?{...region,assignment:'pending'}:region);
      this.apply({...this.state,regions},'assign',this.active);
    });
    get('confirm').addEventListener('click',()=>{
      const {commit}=this;
      const result={...this.state,changes:this.changes};
      this.dialog.close();
      commit(result);
    });
    get('save').addEventListener('click',()=>{
      const region=this.current();
      if(region)canvasCrop(this.state.image,region.crop).canvas.toBlob(blob=>{if(blob)download(blob,region.id+'.png');});
    });
    get('save-original').addEventListener('click',()=>{
      const {file,name}=this.state.original;
      if(file)download(file,name);
    });
    get('download').addEventListener('click',()=>{
      const {original,mapping,regions,turn,image}=this.state;
      const record={source:{name:original.name,sha256:original.signature,originalSize:mapping.originalSize},
        workingSize:size(image),mapping,rotation:turn*90,changes:this.changes,
        regions:regions.map(region=>({...region,mapping:cropMapping(region.crop,mapping)}))};
      download(new Blob([JSON.stringify(record,null,2)],{type:'application/json'}),'选区记录.json');
    });
  }

  open(state,active,commit){
    this.state=state;
    this.commit=commit;
    this.active=active??state.regions.find(region=>region.assignment!=='other')?.id??state.regions[0]?.id;
    this.nextId=state.nextId??1;
    this.changes=state.changes?.slice()??[];
    this.past=[];
    this.future=[];
    this.drag=null;
    this.showSource=false;
    this.creating=!state.regions.length;
    get('zoom').value='100';
    this.map.style.width='100%';
    this.dialog.showModal();
    this.render();
  }

  current(){return this.state.regions.find(item=>item.id===this.active);}

  select(id){
    this.active=id;
    this.creating=false;
    this.render();
  }

  remember(action,region){
    this.changes.push({action,region,rotation:this.state.turn*90,crop:this.current()?.crop,role:this.current()?.assignment});
  }

  apply(state,action,active){
    this.past.push({state:this.state,active:this.active});
    if(this.past.length>24)this.past.shift();
    this.future=[];
    const previous=this.active;
    this.state=state;
    this.active=active??state.regions[0]?.id;
    this.creating=false;
    this.remember(action,action==='delete'?previous:this.active);
    this.render();
  }

  rewind(from,to,action){
    if(!from.length)return;
    to.push({state:this.state,active:this.active});
    const {state,active}=from.pop();
    this.state=state;
    this.active=active;
    this.remember(action,active);
    this.render();
  }

  update(region,change,action){
    const regions=this.state.regions.map(item=>item.id===region.id?{...item,...change}:item);
    this.apply({...this.state,regions},action,region.id);
  }

  pointer(event){
    const rect=this.overlay.getBoundingClientRect(),image=this.image();
    const point=[(event.clientX-rect.left)/rect.width*image.width,(event.clientY-rect.top)/rect.height*image.height];
    return this.showSource?mapPoint(this.state.mapping.toWorking,point):point;
  }

  start(event){
    if(!event.isPrimary||event.button!==0)return;
    const point=this.pointer(event);
    const {id,handle}=event.target.dataset;
    if(!this.creating&&!id)return;
    if(id&&this.active!==id&&!this.creating)this.select(id);
    const region=this.current();
    const mode=this.creating?'new':handle??'move';
    this.drag={pointer:event.pointerId,mode,start:point,region,box:region?.crop};
    this.overlay.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  move(event){
    if(this.drag?.pointer!==event.pointerId)return;
    const {mode,start,box}=this.drag;
    this.drag.crop=pointerCrop(box,mode,start,this.pointer(event),size(this.state.image));
    this.draw();
    this.drawPreview(this.drag.crop);
  }

  finish(event){
    if(this.drag?.pointer!==event.pointerId)return;
    const {region,mode,crop}=this.drag;
    this.drag=null;
    if(!crop){this.draw();return;}
    if(mode!=='new'){
      if(crop.some((value,i)=>value!==region.crop[i]))this.update(region,{crop},mode);
      else this.draw();
      return;
    }
    if(crop[2]-crop[0]<16||crop[3]-crop[1]<16){this.render();return;}
    const id='manual-'+this.nextId++;
    const regions=[...this.state.regions,{id,crop,kind:'drawing',confidence:'low',assignment:'pending',role:null}];
    this.apply({...this.state,regions,nextId:this.nextId},'add',id);
  }

  image(){return this.showSource?this.state.original.image:this.state.image;}

  draw(){
    const overlay=this.overlay,image=this.image(),original=this.showSource;
    const point=original?p=>mapPoint(this.state.mapping.toOriginal,p):p=>p;
    const radius=8*image.width/Math.max(1,overlay.getBoundingClientRect().width);
    overlay.replaceChildren();
    const regions=this.drag?.mode==='new'&&this.drag.crop?
      [...this.state.regions,{id:'draft',crop:this.drag.crop}]:this.state.regions;
    for(const [index,region] of regions.entries()){
      const active=region.id===this.active;
      const crop=active&&this.drag?.mode!=='new'&&this.drag?.crop?this.drag.crop:region.crop;
      const [nw,ne,se,sw]=boxPoints(crop);
      const frame=svg('polygon',{points:[nw,ne,se,sw].map(p=>point(p).join(',')).join(' '),
        'data-id':region.id,'data-handle':'move',class:'selection-frame'+(active?' active':'')});
      overlay.append(frame);
      const label=point(nw);
      const marker=svg('text',{x:label[0]+radius/2,y:label[1]+radius*2,'font-size':radius*1.8});
      marker.textContent=index+1;
      overlay.append(marker);
      if(!active||this.creating)continue;
      const mid=(a,b)=>a.map((v,i)=>(v+b[i])/2);
      for(const [handle,at] of Object.entries({nw,n:mid(nw,ne),ne,e:mid(ne,se),se,s:mid(sw,se),sw,w:mid(nw,sw)})){
        const [cx,cy]=point(at);
        overlay.append(svg('circle',{cx,cy,r:radius,'data-id':region.id,'data-handle':handle,class:'selection-handle'}));
      }
    }
  }

  drawPreview(box){
    if(!box||box[0]>=box[2]||box[1]>=box[3]){this.preview.hidden=true;return;}
    const {canvas}=canvasCrop(this.state.image,box,300);
    this.preview.hidden=false;
    [this.preview.width,this.preview.height]=size(canvas);
    this.preview.getContext('2d').drawImage(canvas,0,0);
  }

  render(){
    const current=this.current(),image=this.image();
    const {canvas}=canvasCrop(image,whole(image),1360);
    const background=get('image');
    [background.width,background.height]=size(canvas);
    background.getContext('2d').drawImage(canvas,0,0);
    this.overlay.setAttribute('viewBox','0 0 '+image.width+' '+image.height);
    get('original').setAttribute('aria-pressed',String(this.showSource));
    get('new').setAttribute('aria-pressed',String(this.creating));
    get('undo').disabled=!this.past.length;
    get('redo').disabled=!this.future.length;
    get('delete').disabled=!current;
    get('restore').disabled=!current?.recommended;
    get('role').disabled=!current;
    get('save').disabled=!current;
    get('role').value=current?.assignment??'pending';
    get('cards').replaceChildren(...this.state.regions.map((region,i)=>{
      const button=document.createElement('button');
      button.type='button';
      button.dataset.region=region.id;
      button.setAttribute('aria-pressed',String(region.id===this.active));
      button.textContent=(i+1)+' · '+selectionRoles[region.assignment??'pending']+
        (region.role?'（建议'+selectionRoles[region.role]+'，'+confidence[region.confidence]+'）':'');
      button.addEventListener('click',()=>this.select(region.id));
      return button;
    }));
    this.draw();
    this.drawPreview(current?.crop);
    let info=this.creating?'拖出一个新框。':current?'拖动框内移动，拖动四边或四角调整大小。':'可新增选区。';
    if(current){
      const {originalBox}=cropMapping(current.crop,this.state.mapping);
      const context=this.preview.getContext('2d');
      const quality=inspectSelection(context.getImageData(0,0,this.preview.width,this.preview.height),this.threshold());
      info+=' 原图范围 '+originalBox.join(', ')+'。 '+quality.messages.join(' ');
      if(current.assignment==='pending')info+=' 当前视图类型待确认。';
    }
    get('info').textContent=info;
  }
}
