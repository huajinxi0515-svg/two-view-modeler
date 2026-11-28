import {applyLineEdits,mapLineEdits} from './line-edits.mjs';
import {canvasCrop,decodePhoto} from './photo-source.mjs';
import {rasterMapping,sourceFrame} from './selection-state.mjs';
import {cropMapping} from './sheet-coordinates.mjs';

const maxSide=860;
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const full=image=>[0,0,image.width,image.height];

export class PhotoInput {
  constructor(panel,changed) {
    this.panel=panel;
    this.view=panel.dataset.view;
    this.changed=changed;
    this.canvas=panel.querySelector('canvas');
    this.context=this.canvas.getContext('2d');
    this.input=panel.querySelector('input');
    this.caption=panel.querySelector('.source-caption');
    this.clear=panel.querySelector('.clear-crop');
    this.placeholder=panel.querySelector('.upload-placeholder');
    this.recrop=panel.querySelector('.recrop-view');
    this.version=0;
    this.corrections=[];
    new ResizeObserver(()=>this.paint()).observe(this.canvas);
    this.input.addEventListener('change',()=>this.load(this.input.files[0]));
    this.clear.addEventListener('click',()=>{
      if(!this.image)return;
      this.box=full(this.image);
      if(this.automatic){
        this.automatic.trace=null;
        this.panel.dispatchEvent(new Event('cropchange'));
      }
      this.changed();
    });
    this.recrop.addEventListener('click',()=>{
      this.editing=!this.editing;
      this.paint();
    });
    this.canvas.addEventListener('pointerdown',event=>{
      if(!this.image||!event.isPrimary||this.automatic&&!this.editing)return;
      this.anchor=this.position(event);
      this.canvas.setPointerCapture(event.pointerId);
    });
    this.canvas.addEventListener('pointermove',event=>{
      if(!this.anchor)return;
      this.draft=this.area(this.position(event));
      this.paint();
    });
    const finish=()=>{
      const box=this.draft;
      this.anchor=this.draft=null;
      if(box&&box[2]-box[0]>=24&&box[3]-box[1]>=24) {
        this.box=box;
        if(this.automatic){
          this.automatic.trace=null;
          this.panel.dispatchEvent(new Event('cropchange'));
        }
        this.editing=false;
        this.changed();
      } else this.paint();
    };
    this.canvas.addEventListener('pointerup',finish);
    this.canvas.addEventListener('pointercancel',()=>{
      this.anchor=this.draft=null;
      this.paint();
    });
  }

  async load(file) {
    if(!file)return;
    const request=++this.version;
    this.image=null;
    this.automatic=null;
    this.asset=null;
    this.pendingSelection=null;
    this.selectionSession=null;
    this.corrections=[];
    this.editing=false;
    this.caption.textContent='正在读取 '+file.name;
    this.placeholder.hidden=false;
    this.changed();
    try {
      const asset=await decodePhoto(file),{image,signature}=asset;
      if(request!==this.version){image.close();return;}
      this.asset=asset;
      this.mapping=asset.mapping;
      this.turn=0;
      this.image=image;
      this.box=full(image);
      this.signature=signature;
      this.name=file.name;
      this.placeholder.hidden=true;
      this.caption.textContent=file.name+' · '+image.width+' × '+image.height;
      this.changed();
    } catch {
      if(request===this.version)this.caption.textContent='无法读取图片。请重新选择清晰的 JPG、PNG 或 WebP。';
    }
  }

  useRegion(sheet,region) {
    ++this.version;
    if(this.image!==sheet.canvas||this.automatic?.id!==region.id)this.corrections=[];
    this.image=sheet.canvas;
    this.box=region.crop.slice();
    this.signature=sheet.signature;
    this.name=sheet.name;
    this.asset=sheet.original??null;
    this.mapping=sheet.mapping;
    this.turn=sheet.turn;
    this.selectionSession=sheet.selectionSession??null;
    this.pendingSelection=null;
    this.automatic={id:region.id,confidence:region.confidence,box:region.box,trace:region.trace,color:sheet.color,
      inspection:region.inspection};
    this.editing=false;
    this.placeholder.hidden=true;
    this.caption.textContent=sheet.name+' · '+(region.assignment?'已确认视图':{high:'高置信',medium:'已手动确认',low:'手动归位'}[region.confidence]);
    this.recognition=null;
    this.paint();
  }

  remove(notify=true) {
    ++this.version;
    this.image=null;
    this.automatic=null;
    this.corrections=[];
    this.asset=null;
    this.mapping=null;
    this.selectionSession=null;
    this.pendingSelection=null;
    this.editing=false;
    this.input.value='';
    this.caption.textContent='';
    this.placeholder.hidden=false;
    if(notify)this.changed();
    else this.paint();
  }

  position(event) {
    const rect=this.canvas.getBoundingClientRect();
    const {left,top,width,height}=this.placement;
    return [clamp((event.clientX-rect.left)*this.canvas.width/rect.width-left,0,width)/width*this.image.width,
      clamp((event.clientY-rect.top)*this.canvas.height/rect.height-top,0,height)/height*this.image.height];
  }

  area(point) {
    const [a,b]=this.anchor,[x,y]=point;
    return [Math.floor(Math.min(a,x)),Math.floor(Math.min(b,y)),Math.ceil(Math.max(a,x)),Math.ceil(Math.max(b,y))];
  }

  paint() {
    const {canvas,context:ctx,image}=this;
    const widthPx=Math.max(1,canvas.clientWidth*2),heightPx=Math.max(1,canvas.clientHeight*2);
    if(canvas.width!==widthPx||canvas.height!==heightPx){canvas.width=widthPx;canvas.height=heightPx;}
    ctx.clearRect(0,0,canvas.width,canvas.height);
    for(const element of this.panel.querySelectorAll('.zoom-crop,.delete-view,.edit-lines'))element.disabled=!image;
    this.panel.querySelector('.adjust-selection').disabled=!image&&!this.pendingSelection;
    this.panel.querySelector('.line-edit-count').textContent=this.corrections.length?'图线修正 '+this.corrections.length+' 项':'';
    this.recrop.hidden=!this.automatic;
    this.recrop.textContent=this.editing?'结束调整':'重新裁剪';
    if(!image){this.clear.disabled=true;return;}
    const [srcX,srcY,srcRight,srcBottom]=this.automatic&&!this.editing?this.box:full(image);
    const srcW=srcRight-srcX,srcH=srcBottom-srcY;
    const scale=Math.min(canvas.width/srcW,canvas.height/srcH);
    const width=srcW*scale,height=srcH*scale;
    const left=(canvas.width-width)/2,top=(canvas.height-height)/2;
    this.placement={left,top,width,height};
    ctx.drawImage(image,srcX,srcY,srcW,srcH,left,top,width,height);
    this.clear.disabled=false;
    if(this.corrections.length&&!this.editing&&!this.draft){
      const [x,y,r,b]=this.box;
      if(this.editPreview?.corrections!==this.corrections||this.editPreview.box!==this.box){
        const {image:base}=this.capture(),{width,height}=base;
        const edits=mapLineEdits(this.corrections,this.box,width,height);
        const preview=applyLineEdits(base,edits,{preview:true});
        const layer=document.createElement('canvas');
        layer.width=width;
        layer.height=height;
        layer.getContext('2d').putImageData(new ImageData(preview.data,width,height),0,0);
        this.editPreview={corrections:this.corrections,box:this.box,layer};
      }
      ctx.drawImage(this.editPreview.layer,left+(x-srcX)*scale,top+(y-srcY)*scale,(r-x)*scale,(b-y)*scale);
    }
    const [x0,y0,x1,y1]=this.draft??this.box;
    if(this.recognition&&!this.draft) {
      const trace=this.recognition;
      if(trace.data) {
        const mask=document.createElement('canvas');
        mask.width=trace.width;
        mask.height=trace.height;
        mask.getContext('2d').putImageData(new ImageData(trace.data,trace.width,trace.height),0,0);
        ctx.globalAlpha=.55;
        ctx.drawImage(mask,left+(x0-srcX)*scale,top+(y0-srcY)*scale,(x1-x0)*scale,(y1-y0)*scale);
        ctx.globalAlpha=1;
      }
      const point=([x,y])=>[left+(x0-srcX+x/trace.width*(x1-x0))*scale,top+(y0-srcY+y/trace.height*(y1-y0))*scale];
      for(const line of trace.lines) {
        if(!line.from.every(Number.isFinite)||!line.to.every(Number.isFinite))continue;
        ctx.beginPath();
        ctx.moveTo(...point(line.from));
        ctx.lineTo(...point(line.to));
        ctx.strokeStyle=line.kind==='hidden'?'#861696':line.kind==='uncertain'?'#f39c21':
          line.kind==='center-candidate'?'#376da6':'#00876b';
        ctx.setLineDash(line.kind==='hidden'?[5,3]:line.kind==='center-candidate'?[8,3,2,3]:[]);
        ctx.lineWidth=2;
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    ctx.strokeStyle='#00876b';
    ctx.lineWidth=2;
    ctx.strokeRect(left+(x0-srcX)*scale,top+(y0-srcY)*scale,(x1-x0)*scale,(y1-y0)*scale);
  }

  capture(sharedScale) {
    const {canvas,context,scale}=canvasCrop(this.image,this.box,maxSide,sharedScale);
    const {width,height,data}=context.getImageData(0,0,canvas.width,canvas.height);
    const auto=this.automatic;
    const pixelScale=[width/(this.box[2]-this.box[0]),height/(this.box[3]-this.box[1])];
    const inkBox=auto?.box?.every((value,i)=>i<2?value>=this.box[i]:value<this.box[i])?
      auto.box.map((v,i)=>(v-this.box[i%2])*pixelScale[i%2]):null;
    const mapping=this.mapping??sourceFrame(this.image.width,this.image.height);
    return {metadata:{view:this.view,box:this.box.map(v=>v*scale),filename:this.name,sha256:this.signature,inkBox,color:auto?.color,
      workingBox:this.box.slice(),rotation:(this.turn??0)*90,regionId:auto?.id,
      mapping:rasterMapping(this.box,mapping,width,height)},
      image:{width,height,data}};
  }
}

export function capturePair(editors,minimum=2) {
  const loaded=editors.filter(editor=>editor.image);
  if(loaded.length<minimum)throw Error('至少需要两个不同的有效视图。');
  const originalQuads=loaded.map(editor=>cropMapping(editor.box,
    editor.mapping??sourceFrame(editor.image.width,editor.image.height)).originalQuad);
  if(loaded.some((editor,i)=>loaded.some((other,j)=>i<j&&other.signature===editor.signature&&
    originalQuads[i].every(point=>originalQuads[j].some(p=>Math.hypot(p[0]-point[0],p[1]-point[1])<1e-6)))))
    throw Error('选中了同一张照片的相同区域。请分别框选对应视图。');
  const signature=loaded[0].signature;
  const same=loaded.every(editor=>editor.signature===signature);
  const sharedScale=same?Math.min(1,maxSide/Math.max(...loaded.flatMap(e=>[
    e.box[2]-e.box[0],e.box[3]-e.box[1]]))):undefined;
  return {sharedPaper:same,views:loaded.map(editor=>{
    const view=editor.capture(sharedScale);
    const {width,height}=view.image;
    const edits=mapLineEdits(editor.corrections,editor.box,width,height);
    if(edits.length){
      view.image=applyLineEdits(view.image,edits);
      view.metadata.lineEdits=edits.length;
    }
    return view;
  })};
}
