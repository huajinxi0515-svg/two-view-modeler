import {applyLineEdits,mapLineEdits} from './line-edits.mjs';
import {suggestOutlineRepair} from './outline-repair.mjs';
import {labels} from './drawings.mjs';

const get=id=>document.getElementById('lines-'+id);

export class LineEditor {
  constructor({editors,threshold,apply}){
    this.dialog=get('dialog');
    this.canvas=get('canvas');
    this.context=this.canvas.getContext('2d');
    this.threshold=threshold;
    this.apply=apply;
    for(const editor of editors)editor.panel.querySelector('.edit-lines')
      .addEventListener('click',()=>this.open(editor));
    for(const button of this.dialog.querySelectorAll('[data-line-tool]'))button.addEventListener('click',()=>{
      this.tool=button.dataset.lineTool;
      this.pending=this.active=null;
      this.paint();
    });
    this.canvas.addEventListener('pointerdown',event=>this.start(event));
    this.canvas.addEventListener('pointermove',event=>{
      if(!this.active||this.active.pointer!==event.pointerId)return;
      this.active.points.push(this.point(event));
      this.paint();
    });
    this.canvas.addEventListener('pointerup',event=>{
      if(this.active?.pointer!==event.pointerId)return;
      const {pointer,...edit}=this.active;
      this.active=null;
      this.push(edit);
    });
    this.canvas.addEventListener('pointercancel',()=>{
      this.active=null;
      this.paint();
    });
    get('undo').addEventListener('click',()=>{
      this.suggested=this.pending=null;
      if(this.edits.length)this.future.push(this.edits.pop());
      this.message='';
      this.paint();
    });
    get('redo').addEventListener('click',()=>{
      this.suggested=this.pending=null;
      if(this.future.length)this.edits.push(this.future.pop());
      this.message='';
      this.paint();
    });
    get('automatic').addEventListener('click',()=>{
      this.pending=null;
      const {edit,reason}=suggestOutlineRepair(applyLineEdits(this.base,this.edits),this.threshold());
      this.suggested=edit;
      this.message=reason;
      this.paint();
    });
    get('accept').addEventListener('click',()=>{if(this.suggested)this.push(this.suggested);});
    get('magnify').addEventListener('input',event=>{this.canvas.style.width=event.target.value+'%';});
    get('apply').addEventListener('click',()=>{
      if(this.editor.version!==this.version){this.dialog.close();return;}
      const edits=this.suggested?[...this.edits,this.suggested]:this.edits;
      this.editor.corrections=mapLineEdits(edits,this.box,this.base.width,this.base.height,true);
      this.dialog.close();
      this.apply(this.editor);
    });
  }

  open(editor){
    if(!editor.image)return;
    this.editor=editor;
    this.version=editor.version;
    this.box=editor.box.slice();
    this.base=editor.capture().image;
    const {width,height}=this.base;
    this.edits=mapLineEdits(editor.corrections,this.box,width,height);
    this.future=[];
    this.pending=this.suggested=this.active=null;
    this.tool='add';
    this.message='';
    this.canvas.width=width;
    this.canvas.height=height;
    get('title').textContent=labels[editor.view]+' · 编辑图线';
    get('magnify').value='100';
    this.canvas.style.width='100%';
    this.dialog.showModal();
    this.paint();
  }

  point(event){
    const bounds=this.canvas.getBoundingClientRect();
    return [[event.clientX-bounds.left,bounds.width,this.canvas.width],
      [event.clientY-bounds.top,bounds.height,this.canvas.height]]
      .map(([value,display,size])=>Math.min(size-1,Math.max(0,Math.floor(value/display*size))));
  }

  start(event){
    if(!event.isPrimary||event.button!==0)return;
    const point=this.point(event);
    this.suggested=null;
    this.message='';
    if(this.tool==='erase'){
      this.pending=null;
      this.active={pointer:event.pointerId,kind:'erase',radius:Number(get('brush').value),
        points:[point]};
      this.canvas.setPointerCapture(event.pointerId);
    }else if(this.pending){
      const from=this.pending;
      this.pending=null;
      if(Math.hypot(point[0]-from[0],point[1]-from[1])>=2){
        this.push({kind:'add',style:get('style').value,radius:1.2,points:[from,point]});
        return;
      }
    }else this.pending=point;
    this.paint();
  }

  push(edit){
    this.edits.push(edit);
    this.future=[];
    this.suggested=null;
    this.message='';
    this.paint();
  }

  paint(){
    const edits=[...this.edits,...(this.suggested?[this.suggested]:[]),...(this.active?[this.active]:[])];
    const image=applyLineEdits(this.base,edits,{preview:true});
    this.context.putImageData(new ImageData(image.data,image.width,image.height),0,0);
    if(this.pending){
      this.context.fillStyle='#78249b';
      this.context.beginPath();
      this.context.arc(...this.pending,Math.max(3,image.width/120),0,Math.PI*2);
      this.context.fill();
    }
    for(const button of this.dialog.querySelectorAll('[data-line-tool]'))
      button.setAttribute('aria-pressed',String(button.dataset.lineTool===this.tool));
    get('undo').disabled=!this.edits.length;
    get('redo').disabled=!this.future.length;
    get('accept').hidden=!this.suggested;
    get('status').textContent=this.message||
      (this.tool==='erase'?'沿要忽略的线条拖动。':this.pending?'请选择终点。':'依次点两个端点。')+
      ' 已记录 '+this.edits.length+' 项修正。';
  }
}
