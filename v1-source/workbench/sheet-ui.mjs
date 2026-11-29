import {cropMapping} from './sheet-coordinates.mjs';
import {download} from '../export.mjs';
import {labels} from './drawings.mjs';
import {decodePhoto,canvasCrop} from './photo-source.mjs';
import {SelectionEditor} from './selection-editor.mjs';
import {transferEdits} from './selection-state.mjs';
import {inspectSelection} from './selection-quality.mjs';

const get=id=>document.getElementById(id);
const ns='http://www.w3.org/2000/svg';
const kinds={drawing:'',review:'区域待核',axonometric:'轴测候选',auxiliary:'辅助图候选',text:'文字候选',dimension:'尺寸标注候选'};
const assignable=region=>region.kind==='drawing'||region.kind==='review';
const confidence={high:'高置信',medium:'待确认',low:'低置信'};
const create=(tag,text)=>{
  const node=document.createElement(tag);
  if(text)node.textContent=text;
  return node;
};
const canvasFor=({width,height})=>{
  const canvas=create('canvas');
  canvas.width=width;
  canvas.height=height;
  return canvas;
};

export function zoomImage(image,title,box,mark) {
  const dialog=get('photo-zoom'),target=get('zoom-photo');
  get('zoom-title').textContent=title;
  const [x,y,right,bottom]=box??[0,0,image.width,image.height];
  target.width=right-x;
  target.height=bottom-y;
  const ctx=target.getContext('2d');
  ctx.drawImage(image,x,y,right-x,bottom-y,0,0,target.width,target.height);
  if(mark){
    ctx.beginPath();
    mark.forEach(([u,v],i)=>i===0?ctx.moveTo(u-x,v-y):ctx.lineTo(u-x,v-y));
    ctx.closePath();
    ctx.lineWidth=Math.max(3,Math.min(target.width,target.height)*.005);
    ctx.strokeStyle='#ffffff';
    ctx.stroke();
    ctx.lineWidth*=.6;
    ctx.strokeStyle='#00765f';
    ctx.stroke();
  }
  get('zoom-level').value='100';
  target.style.width='100%';
  if(!dialog.open)dialog.showModal();
}

get('zoom-level').addEventListener('input',event=>{
  get('zoom-photo').style.width=event.target.value+'%';
});

export class SheetImport {
  constructor({editors,changed,generate,review,openWorker,threshold}) {
    Object.assign(this,{editors,changed,generate,review,openWorker,threshold});
    this.selection=new SelectionEditor(threshold);
    this.version=0;
    this.rows=get('sheet-regions');
    this.status=get('sheet-status');
    get('region-export').addEventListener('click',()=>this.exportRegions());
    get('sheet-selection').addEventListener('click',()=>this.openSheetSelection());
    for(const id of ['sheet-file','sheet-camera'])
      get(id).addEventListener('change',event=>this.load(event.target.files[0]));
    for(const id of ['projection-rule','photo-orientation'])
      get(id).addEventListener('change',()=>{if(this.original)this.scan();});
    get('sheet-retry').addEventListener('click',()=>{if(this.original)this.scan();});
    get('show-original').addEventListener('click',()=>{
      if(this.original)zoomImage(this.original.image,'原始照片');
    });
    for(const editor of editors) {
      editor.panel.querySelector('.adjust-selection').addEventListener('click',()=>{
        if(this.sheet&&editor.image===this.sheet.canvas&&!editor.selectionSession)this.openSheetSelection(editor.automatic?.id);
        else this.openIndependentSelection(editor);
      });
      editor.panel.addEventListener('cropchange',()=>this.refreshRows());
      editor.input.addEventListener('change',()=>{
        if(this.status.dataset.state!=='running')return;
        ++this.version;
        this.fail('已切换到分图上传。');
      },{capture:true});
      editor.panel.querySelector('.zoom-crop').addEventListener('click',()=>{
        if(editor.image)zoomImage(editor.image,labels[editor.view],editor.box);
      });
      editor.panel.querySelector('.delete-view').addEventListener('click',()=>{
        editor.remove();
        this.refreshRows();
      });
    }
  }

  async load(file) {
    if(!file)return;
    const id=++this.version;
    this.stopWorker();
    this.original?.image.close();
    if(this.original)URL.revokeObjectURL(this.original.url);
    this.original=null;
    for(const id of ['show-original','original-download','sheet-retry','sheet-selection'])get(id).hidden=true;
    this.resetSlots();
    this.status.textContent='正在解码题图…';
    this.status.dataset.state='running';
    try {
      const asset=await decodePhoto(file),{image}=asset;
      if(id!==this.version){image.close();return;}
      const url=URL.createObjectURL(file);
      this.original={...asset,url};
      get('original-download').href=url;
      get('original-download').download=file.name;
      for(const id of ['show-original','sheet-retry','original-download','sheet-selection'])get(id).hidden=false;
      this.scan();
    }catch(error){if(id===this.version)this.fail('无法读取照片。请选择 JPG、PNG 或 WebP。');}
  }

  resetSlots(){
    this.sheet=null;
    this.rows.replaceChildren();
    get('sheet-preview').hidden=true;
    get('region-export').hidden=true;
    get('sheet-preview').querySelector('svg').replaceChildren();
    this.editors.forEach(editor=>editor.remove(false));
    this.changed();
  }

  stopWorker(){
    if(!this.running)return;
    this.running.close();
    clearTimeout(this.running.timer);
    this.running=null;
    get('sheet-selection').disabled=false;
  }

  fail(message){
    this.stopWorker();
    this.status.textContent=message;
    this.status.dataset.state='error';
  }

  scan(limit=1360,firstPass=null){
    this.stopWorker();
    const id=++this.version;
    if(!firstPass)this.resetSlots();
    get('sheet-selection').disabled=true;
    const {image}=this.original;
    const {canvas,context}=canvasCrop(image,[0,0,image.width,image.height],limit);
    const pixels=context.getImageData(0,0,canvas.width,canvas.height);
    this.status.textContent='正在定位图纸、分割视图并检查投影对齐…';
    this.status.dataset.state='running';
    let session;
    try{session=this.openWorker();}catch(error){get('sheet-selection').disabled=false;this.fail(error.message);return;}
    const {worker}=session;
    this.running={...session,timer:setTimeout(()=>{
      if(id!==this.version)return;
      if(firstPass){this.stopWorker();this.show(firstPass);}
      else this.fail('自动识别超时。你可以改用下方分图上传。');
    },15000)};
    worker.onerror=()=>{if(id===this.version)this.fail('浏览器无法启动自动识别。');};
    worker.onmessage=({data})=>{
      if(id!==this.version||data.id!==id)return;
      this.stopWorker();
      if(data.error){if(firstPass)this.show(firstPass);else this.fail(data.error);return;}
      const result=data.result;
      const assignments=scan=>scan.regions.filter(region=>region.role&&region.confidence==='high').length;
      const retryLimit=1720;
      if(!firstPass&&assignments(result)<2&&Math.max(image.width,image.height)>limit&&limit<retryLimit){
        // A small resample may join near-touching strokes such as a page
        // frame and a rim. Retry from the higher-resolution original only
        // when the first pass could not confidently place enough views.
        this.scan(retryLimit,result);
        return;
      }
      this.show(firstPass&&assignments(firstPass)>=assignments(result)?firstPass:result);
    };
    worker.postMessage({id,operation:'sheet',input:{
      image:{width:canvas.width,height:canvas.height,data:pixels.data},
      options:{threshold:this.threshold(),originalSize:[image.width,image.height],projection:get('projection-rule').value,orientation:get('photo-orientation').value}
    }},[pixels.data.buffer]);
  }

  show(result) {
    const {width,height,data}=result.image,preview=canvasFor(result.image);
    preview.getContext('2d').putImageData(new ImageData(data,width,height),0,0);
    this.sheet={...result,image:null,canvas:preview,original:this.original,signature:this.original.signature,name:this.original.name};
    for(const region of result.regions.filter(r=>r.role&&r.confidence==='high')){
      this.editors.find(e=>e.view===region.role).useRegion(this.sheet,region);
    }
    const count=this.editors.filter(editor=>editor.image).length;
    const detected=result.regions.filter(assignable).length;
    const other=detected-count,excluded=result.regions.length-detected;
    this.status.dataset.state='ready';
    this.status.textContent=result.regions.length?
      '已检测 '+detected+' 个图形区域，自动归位 '+count+' 个'+
      (other?'，其余图形可手动确认。':'。')+(excluded?' 另标记 '+excluded+' 个文字或辅助区域。':''):'未找到可靠视图区域。可调整方向，或改用分图上传。';
    const projection=result.projection==='first'?'第一角法':result.projection==='third'?'第三角法':'布置待确认';
    const sheetInfo=get('sheet-info');
    sheetInfo.textContent=[projection,'旋转 '+result.turn*90+'°',result.tilt?'倾斜校正 '+result.tilt+'°':null,
      result.border.quad?'已校正四边框':result.border.hits?'仅检测到部分边框':'以图线识别视图区',
      result.color?'彩色印刷图线':'局部对比度图线'].filter(Boolean).join(' · ');
    const panel=get('sheet-preview');
    panel.querySelector('canvas').replaceWith(preview);
    panel.hidden=false;
    get('region-export').hidden=!result.regions.length;
    this.refreshRows();
    this.changed();
    if(count>=2)this.generate();
  }

  mappedRegion(region){
    const editor=this.regionEditor(region.id);
    const crop=editor?.box??region.crop;
    const mapping=crop===region.crop?region.mapping:cropMapping(crop,this.sheet.mapping);
    return {editor,crop,mapping};
  }

  regionEditor(id){return this.editors.find(e=>e.image===this.sheet.canvas&&e.automatic?.id===id);}

  exportRegions(){
    const {mapping,regions,signature,name,turn,tilt,border}=this.sheet;
    const records=regions.map(region=>{
      const {editor,crop,mapping}=this.mappedRegion(region);
      return {...region,crop,mapping,assigned:editor?.view??null,automaticCrop:region.recommended??(region.box?region.crop:null),
        input:editor?.analysisInput,trace:region.trace??editor?.recognition};
    });
    const report={source:{name,sha256:signature},coordinates:'EXIF-oriented source pixel edges, right and bottom exclusive',
      workingSize:[this.sheet.canvas.width,this.sheet.canvas.height],mapping,turn,tilt,border,
      changes:this.sheet.changes??[],regions:records};
    download(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}),'题图区域检测.json');
  }

  drafts(regions,find){
    return regions.map(region=>{
      const editor=find(region.id);
      return {...region,crop:(editor?.box??region.crop).slice(),recommended:region.recommended??(region.box?region.crop.slice():null),
        assignment:editor?.view??(region.assignment==='other'||!assignable(region)?'other':'pending')};
    });
  }

  openSheetSelection(active){
    if(!this.original||this.running)return;
    const previous=this.sheet;
    const state=previous?{...previous,image:previous.canvas,original:this.original,
      regions:this.drafts(previous.regions,id=>this.regionEditor(id))}:
      {image:this.original.image,original:this.original,mapping:this.original.mapping,regions:[],turn:0,border:{},color:null};
    this.selection.open(state,active,next=>{
      const sheet=this.commitSelection(next,editor=>Boolean(previous&&editor.image===previous.canvas));
      this.sheet={...sheet,original:this.original};
      const preview=get('sheet-preview');
      preview.querySelector('canvas').replaceWith(sheet.canvas);
      preview.hidden=false;
      get('region-export').hidden=!sheet.regions.length;
      this.status.dataset.state='ready';
      this.status.textContent='已确认 '+sheet.regions.length+' 个选区。';
      this.refreshRows();
      this.changed();
      this.review(quality=>this.recordInspection(this.sheet,quality));
    });
  }

  openIndependentSelection(editor){
    let session=editor.selectionSession??editor.pendingSelection;
    const original=session?.state.original??editor.asset;
    if(!original)return;
    if(!session){
      const {image,mapping}=original;
      const {canvas,context}=canvasCrop(image,[0,0,image.width,image.height],500);
      const inspected=inspectSelection(context.getImageData(0,0,canvas.width,canvas.height),this.threshold());
      const recommended=inspected.recommended?.map((value,i)=>Math.round(value*(i%2?image.height/canvas.height:image.width/canvas.width)));
      const isFull=editor.box.every((value,i)=>value===[0,0,image.width,image.height][i]);
      session={state:{image,original,mapping,turn:0,regions:[{
        id:'independent',crop:(isFull&&recommended||editor.box).slice(),recommended,role:editor.view,assignment:editor.view,
        kind:'drawing',confidence:'high'
      }]}};
    }
    const initial=editor.selectionSession||editor.pendingSelection?
      this.drafts(session.state.regions,id=>this.editors.find(slot=>slot.selectionSession===session&&slot.automatic?.id===id)):
      session.state.regions;
    this.selection.open({...session.state,regions:initial},editor.automatic?.id,next=>{
      const former=slot=>slot.selectionSession===session||slot===editor&&slot.asset===original;
      const sheet=this.commitSelection(next,former,session);
      session.state={...sheet,image:sheet.canvas};
      if(!editor.image)editor.pendingSelection=session;
      this.changed();
      this.review(quality=>this.recordInspection(sheet,quality));
    });
  }

  commitSelection(state,belongs,selectionSession){
    const previous=this.editors.filter(belongs);
    const corrections=new Map(previous.map(editor=>[editor.automatic?.id??'independent',
      {mapping:editor.mapping,lines:editor.corrections}]));
    previous.forEach(editor=>editor.remove(false));
    const {image,original}=state;
    const canvas=image instanceof HTMLCanvasElement?image:canvasCrop(image,[0,0,image.width,image.height]).canvas;
    const regions=state.regions.map(region=>({...region,
      mapping:cropMapping(region.crop,state.mapping),trace:null,inspection:null}));
    const sheet={...state,canvas,regions,selectionSession,signature:original.signature,name:original.name};
    for(const region of regions){
      const editor=this.editors.find(slot=>slot.view===region.assignment);
      if(!editor)continue;
      editor.useRegion(sheet,region);
      const saved=corrections.get(region.id);
      editor.corrections=saved?transferEdits(saved.lines,saved.mapping,state.mapping):[];
    }
    return sheet;
  }

  recordInspection(sheet,quality){
    for(const {view,info,metadata} of quality){
      const region=sheet.regions.find(item=>item.id===metadata.regionId);
      const editor=this.editors.find(slot=>slot.view===view&&slot.image===sheet.canvas);
      if(region&&editor){
        region.trace=info.trace;
        region.inspection={...info,trace:undefined};
        region.input=metadata;
        editor.automatic.inspection=region.inspection;
      }
    }
    if(this.sheet?.canvas===sheet.canvas)this.refreshRows();
  }

  refreshRows() {
    if(!this.sheet)return;
    const {regions,canvas}=this.sheet;
    const graphic=get('sheet-preview').querySelector('svg');
    graphic.setAttribute('viewBox','0 0 '+canvas.width+' '+canvas.height);
    graphic.replaceChildren();
    this.rows.replaceChildren();
    for(const region of regions){
      const {editor:active,crop,mapping}=this.mappedRegion(region);
      const row=create('div');
      row.className='region-row';
      row.dataset.role=active?.view??'';
      row.dataset.suggested=region.role??'';
      row.dataset.confidence=region.confidence;
      row.dataset.crop=crop.join(',');
      row.dataset.kind=region.kind;
      if(region.cropRecovery)row.dataset.cropRecovery='observed-strokes';
      row.dataset.originalBox=mapping.originalBox.join(',');
      const title=create('span',region.id.replace('region-','区域 '));
      const tag=create('small',(kinds[region.kind]||confidence[region.confidence])+((region.inspection?.boundary.length||region.touches)?' · 贴近边界':'')+
        (region.cropRecovery?' · 已纳入断续线':''));
      const select=create('select');
      select.setAttribute('aria-label',title.textContent+'视图类型');
      const option=(value,label)=>Object.assign(create('option',label),{value});
      select.append(option('','待归位'),...Object.entries(labels).map(([value,label])=>
        option(value,label+(value===region.role&&!active?'（建议）':''))));
      select.value=active?.view??'';
      select.disabled=!assignable(region);
      select.addEventListener('change',()=>{
        const target=this.editors.find(e=>e.view===select.value);
        if(active&&active!==target)active.remove(false);
        if(target)target.useRegion(this.sheet,region);
        this.refreshRows();
        this.changed();
      });
      const enlarge=create('button','放大');
      enlarge.addEventListener('click',()=>zoomImage(canvas,title.textContent,crop));
      const locate=create('button','定位原图');
      locate.className='region-locate';
      locate.addEventListener('click',()=>zoomImage(this.original.image,title.textContent+' · 原图位置',null,mapping.originalQuad));
      const save=create('button','保存裁图');
      save.addEventListener('click',()=>{
        const target=canvasFor({width:crop[2]-crop[0],height:crop[3]-crop[1]});
        target.getContext('2d').drawImage(canvas,...crop.slice(0,2),target.width,target.height,0,0,target.width,target.height);
        target.toBlob(blob=>{if(blob)download(blob,region.id+'.png');});
      });
      const actions=create('div');
      actions.className='region-actions';
      const adjust=create('button','调整选区');
      adjust.addEventListener('click',()=>this.openSheetSelection(region.id));
      actions.append(enlarge,locate,save,adjust);
      const cropThumb=canvasFor({width:68,height:48});
      const [u,v,U,V]=crop;
      const context=cropThumb.getContext('2d'),r=Math.min(68/(U-u),48/(V-v));
      context.drawImage(canvas,u,v,U-u,V-v,(68-(U-u)*r)/2,(48-(V-v)*r)/2,(U-u)*r,(V-v)*r);
      row.append(cropThumb,title,tag,select,actions);
      this.rows.append(row);
      const [x,y,x1,y1]=crop,frame=document.createElementNS(ns,'rect');
      for(const [key,value] of Object.entries({x,y,width:x1-x,height:y1-y,fill:'none',
        stroke:active?'#03aa8c':assignable(region)?'#d78323':'#6a5ba2','stroke-width':3}))frame.setAttribute(key,value);
      graphic.append(frame);
    }
  }
}
