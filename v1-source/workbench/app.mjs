import {download,stlBlob} from '../export.mjs';
import {PhotoInput,capturePair} from './photos.mjs';
import {labels,showDrawing,WorkbenchViewer} from './drawings.mjs';
import {SheetImport} from './sheet-ui.mjs';
import {LineEditor} from './line-editor.mjs';
import {kernelRequest,openWorker} from './runtime.mjs';
import {validateFrustumSlot} from './frustum-slot.mjs';
import {validateCrossBore} from './cross-bore.mjs';

const get=id=>document.getElementById(id);
const picker=get('candidate');
const confirmation=get('v1-confirmation');
const confirmed=()=>!confirmation||confirmation.checked;
const projectionSlots=Array.from(document.querySelectorAll('.projected'));
const controls=Array.from(document.querySelectorAll('[data-camera],[data-direction],[data-zoom],#reset'));
let generation=0,task,models=[],viewer;
let editedViews=new Set();
let roundEvidence,frustumEvidence,frustumOverride,crossBoreEvidence,crossBoreOverride;
function progress(stage,message) {
  get('status').textContent=message;
  const step={waiting:0,reading:1,recognition:2,geometry:3,completed:4,error:4}[stage];
  get('progress').value=step;
  get('status').dataset.stage=stage;
}

const editors=Array.from(document.querySelectorAll('.photo')).map(panel=>new PhotoInput(panel,inputsChanged));
const selectedViews=()=>editors.filter(editor=>editor.image);
const ready=()=>selectedViews().length>=2;
editors.forEach(editor=>editor.paint());
function stop() {
  generation++;
  if(task){
    clearTimeout(task.timer);
    task.close();
    task=null;
  }
  get('generate').disabled=!ready()||!confirmed();
  get('cancel').hidden=true;
}

function paintRecognition(items=null,revised=false){
  editors.forEach((editor,i)=>{
    editor.recognition=(revised||editor.corrections.length?items?.[i]:editor.automatic?.trace??items?.[i])??null;
    editor.paint();
    const trace=editor.recognition;
    if(!trace){
      editor.panel.querySelector('.ink-count').textContent='';
      return;
    }
    const count=kind=>trace.lines.filter(line=>line.kind===kind).length;
    const outline=count('outline'),hidden=count('hidden'),edge=count('edge'),uncertain=count('uncertain'),center=count('center-candidate');
    editor.panel.querySelector('.ink-count').textContent=
      '轮廓 '+outline+' · 实线 '+edge+' · 虚线 '+hidden+(center?' · 候选中心线 '+center:'')+(uncertain?' · 待核 '+uncertain:'');
  });
}

function inputsChanged({keepDepth=false}={}) {
  frustumEvidence=null;
  crossBoreEvidence=null;
  crossBoreOverride=null;
  get('cross-bore-error').textContent='';
  frustumOverride=null;
  get('frustum-parameter-error').textContent='';
  if(confirmation)confirmation.checked=false;
  stop();
  if(!keepDepth)get('bore-depth').value='';
  editedViews=new Set();
  delete get('status').dataset.route;
  delete get('status').dataset.inputs;
  delete get('status').dataset.crops;
  editors.forEach(editor=>{editor.analysisInput=null;editor.inspection=null;});
  showModels([]);
  paintRecognition();
  get('note').textContent='';
  get('quality').textContent='';
  showRoundAudit();
  progress('waiting',ready()?(confirmation?'视图已就绪，请确认属于同一小题。':'图片已就绪。'):'上传一张题图，或补充至少两个视图。');
  if(confirmation)document.dispatchEvent(new Event('workbench-inputs-changed'));
}

function showRoundAudit(audit){
  const panel=get('round-audit');
  roundEvidence=audit;
  panel.hidden=!audit;
  if(!audit){panel.open=false;panel.querySelector('pre').textContent='';return;}
  const lines=[];
  if(audit.reason)lines.push(audit.reason);
  if(audit.hypotheses?.length){
    panel.open=true;
    for(const {type,required} of audit.hypotheses)
      lines.push((type==='blind-bore'?'盲孔':'通孔')+'条件候选 · '+required);
  }
  const params=audit.parameters;
  const number=value=>value.toFixed(4);
  if(params){
    lines.push('单位：主视共有宽度归一化。轴向：Z。');
    lines.push(...params.circles.map(({center,radius},i)=>
      '圆 '+(i+1)+' · 圆心 ('+center.map(number).join(', ')+') · 半径 '+number(radius)));
    lines.push('高度 '+number(params.stock.height+(params.type==='cylinder-boss'?params.cylinder.height:0)));
  }
  if(audit.depth?.state==='blind'&&params)
    lines.push('盲孔深度 '+number(audit.depth.depth)+' · '+(audit.depth.source==='user'?'用户输入':'立面孔底线'));
  const checks=audit.checks??[];
  for(const check of checks){
    const source=editedViews.has(check.view)?'修正图线':'原图';
    lines.push(labels[check.view]+' · '+source+(check.passed?'核对通过':'有差异')+
      ' · 缺线 '+(check.missing.length+(check.curves?.missing.length??0))+
      ' · 多线 '+(check.extra.length+(check.curves?.extra.length??0))+
      ' · 显隐冲突 '+(check.visibility.length+(check.curves?.visibility.length??0)));
  }
  if(audit.roundTrip?.length)lines.push('STEP 写读后三视图一致。');
  panel.querySelector('pre').textContent=lines.join('\n');
}

function showModels(candidates,selected=0){
  models=candidates;
  picker.replaceChildren(...candidates.map((candidate,i)=>{
    const option=document.createElement('option');
    option.textContent=candidate.label;
    option.value=String(i);
    return option;
  }));
  picker.disabled=!candidates.length;
  if(candidates.length)picker.value=String(selected);
  showCandidate();
  showFrustumControls();
  showCrossBoreControls();
}

function showCandidate() {
  const candidate=models[Number(picker.value)];
  let canDraw=false;
  const canvas=get('model');
  canvas.dataset.ready='false';
  if(candidate){
    try {
      viewer??=new WorkbenchViewer(canvas);
      viewer.show(candidate);
      canvas.dataset.ready='true';
      canDraw=true;
    }catch(error){get('empty').textContent=error.message+' 下方仍可查看正投影。';}
  }else{
    viewer?.show(null);
    get('empty').textContent='生成后在这里查看三维模型';
  }
  canvas.hidden=!canDraw;
  get('empty').hidden=canDraw;
  if(canDraw)viewer.draw();
  for(const button of controls)button.disabled=!canDraw;
  get('step').disabled=!candidate?.step;
  get('stl').disabled=!(candidate?.step||candidate?.exportable);
  get('candidate-status').textContent=candidate?
    (candidate.kind==='solid'?'STEP 实体回读通过。':'闭合网格。')+' '+candidate.status:'';
  const result=get('v1-projection-result');
  if(result){
    const differences=candidate?.checks.filter(check=>!check.passed).map(check=>labels[check.view]);
    const pending=candidate?selectedViews().filter(editor=>!candidate.checks.some(check=>check.view===editor.view)):null;
    const notes=[];
    if(differences?.length)notes.push(differences.join('、')+'与输入有差异，模型供复核。');
    if(pending?.length)notes.push(pending.map(editor=>labels[editor.view]).join('、')+'尚未完整核对。');
    result.hidden=!notes.length;
    result.textContent=notes.join(' ');
  }
  canvas.dataset.candidate=candidate?picker.value:'';
  get('volume').textContent=candidate?'归一化体积 '+candidate.audit.volume.toFixed(5):'';
  for(const slot of projectionSlots){
    const view=slot.dataset.view;
    const drawing=candidate?.projections?.[view];
    showDrawing(slot.querySelector('svg'),drawing);
    slot.querySelector('.projection-placeholder').hidden=Boolean(drawing);
    const check=candidate?.checks.find(item=>item.view===view);
    const reference=editedViews.has(view)?'修正图线':'原图';
    slot.querySelector('.view-status').textContent=check?.partial?(check.passed?'给定圆线核对通过 · 其余由实体补全':'给定圆线有差异 · 补全待核'):
      check?reference+(check.passed?'核对通过':'有差异'):
      drawing?(view==='left'||get('status').dataset.route==='oblique-side-bands'?'由实体推导':'由候选推导，待核对'):'';
    if(confirmation&&check&&Number.isFinite(check.missing)){
      const summary=document.createElement('span');
      summary.className='check-details';
      summary.textContent=check.partial?
        (check.observation==='circles'?'给定圆口 ':'保留弧采样 ')+check.matched+'/'+check.observed+' · 补全 '+check.additions+' 段':
        '缺线 '+check.missing+' · 多线 '+check.extra+' · 显隐冲突 '+check.visibility+
        (Number.isFinite(check.bboxError)?' · 边界误差 '+check.bboxError.toFixed(4):'');
      slot.querySelector('.view-status').append(summary);
    }
    slot.dataset.candidate=candidate?picker.value:'';
  }
}

function finish(data,onReviewed){
  frustumEvidence=data.frustumSlot;
  crossBoreEvidence=data.crossBore;
  stop();
  if(data.recognition)paintRecognition(data.recognition,data.revisedRecognition);
  if(data.selectionQuality){
    for(const {view,info,metadata} of data.selectionQuality){
      const editor=editors.find(slot=>slot.view===view);
      editor.inspection=info;
      editor.analysisInput=metadata;
      if(info.trace)editor.recognition=info.trace;
    }
    paintRecognition(editors.map(editor=>editor.recognition),true);
    get('status').dataset.crops=JSON.stringify(data.selectionQuality.map(({metadata})=>metadata));
    onReviewed?.(data.selectionQuality);
  }
  get('note').textContent=[data.note,editedViews.size?'本次已按修正图线分析，原始照片仍可查看。':''].filter(Boolean).join(' ');
  showRoundAudit(data.roundDiagnostics);
  const warnings=(data.warnings??[]).flatMap((warning,i)=>warning?[labels[selectedViews()[i]?.view]+'：'+warning]:[]);
  get('quality').textContent=[...warnings,...(data.selectionQuality??[]).flatMap(({view,info})=>
    info.messages.length?[labels[view]+'：'+info.messages.join(' ')]:[])].join(' ');
  if(data.selectionOnly){
    progress('waiting',ready()?'已更新裁图和图线。确认视图后可进行建模。':'已更新裁图和图线。补充另一个视图后可进行建模。');
    return;
  }
  if(data.error||!data.candidates?.length){
    progress('error',data.error??'没有可用候选。请检查裁图是否包含完整的外轮廓。');
    return;
  }
  get('status').dataset.route=data.route;
  showModels(data.candidates,data.selected);
  progress('completed','已生成 '+data.candidates.length+' 个可查看候选。'+(data.route==='pyramid'?'俯视补全和左视需复核。':''));
}

function generate(){return startAnalysis();}
function reviewSelections(onReviewed){return startAnalysis({inspect:true,onReviewed});}

function startAnalysis({inspect=false,onReviewed}={}){
  const preview=inspect&&(!ready()||!confirmed());
  if(preview?!selectedViews().length:!ready()||!confirmed())return;
  stop();
  const id=generation;
  showModels([]);
  paintRecognition();
  showRoundAudit();
  get('note').textContent='';
  get('quality').textContent='';
  delete get('status').dataset.route;
  try {
    const input=capturePair(editors,preview?1:2);
    const boreDepth=get('bore-depth');
    if(boreDepth.value){
      if(!boreDepth.validity.valid)throw Error('盲孔深度须填写 0.1 至 99.9 之间的百分数。');
      input.boreDepthFraction=boreDepth.valueAsNumber/100;
    }
    if(frustumOverride)input.frustumSlot=frustumOverride;
    if(crossBoreOverride)input.crossBore=crossBoreOverride;
    editedViews=new Set(input.views.filter(view=>view.metadata.lineEdits).map(view=>view.metadata.view));
    input.threshold=Number(get('threshold').value);
    input.inspectSelections=inspect;
    get('status').dataset.inputs=input.views.map(v=>v.metadata.sha256).join(',');
    get('status').dataset.crops=JSON.stringify(input.views.map(({metadata})=>metadata));
    for(const {metadata} of input.views)editors.find(editor=>editor.view===metadata.view).analysisInput=metadata;
    progress('recognition','正在校正图像并提取实线、虚线和轮廓。');
    const session=openWorker(),{worker}=session;
    get('generate').disabled=true;
    get('cancel').hidden=false;
    task={...session,timer:setTimeout(()=>finish({error:'处理超过 45 秒。请裁去无关区域或使用更清晰、较小的照片。'}),45000)};
    worker.onmessage=({data})=>{
      if(id!==generation||data.id!==id)return;
      if(data.stage){
        progress(data.stage,data.text);
        if(data.recognition)paintRecognition(data.recognition,data.revisedRecognition);
      }else finish(data.result??{error:data.error},onReviewed);
    };
    worker.onerror=event=>{
      if(id!==generation)return;
      finish({error:event.message?'本地分析启动失败。'+event.message:
        '无法启动本地分析。请使用支持 Web Worker 和 WebAssembly 的浏览器重新打开。'});
    };
    const kernel=preview?{}:kernelRequest();
    const transfers=input.views.map(v=>v.image.data.buffer);
    if(kernel.compressedKernel)transfers.push(kernel.compressedKernel.buffer);
    worker.postMessage({id,input,...kernel,operation:preview?'selection-only':undefined},transfers);
  }catch(error){finish({error:error.message});}
}
function showFrustumControls(){
  const box=get('frustum-controls'),form=get('frustum-parameters');
  const params=frustumEvidence?.parameters;
  box.hidden=!params||!models.length;
  if(box.hidden){box.open=false;return;}
  const {height,topRadius,left,right,floor}=params;
  const values={height,diameter:topRadius*2,center:(left+right)/2,width:right-left,depth:height-floor};
  for(const [name,value] of Object.entries(values))form.elements.namedItem(name).value=(value*100).toFixed(2);
  const {top}=frustumEvidence.checks;
  get('frustum-source').textContent='俯视实测保留弧 '+top.matched+'/'+top.observed+
    ' 个采样点 · 补全 '+top.additions+' 段投影线'+(frustumEvidence.manual?' · 当前为手调结果':' · 当前为照片识别结果');
  get('frustum-reset').disabled=!frustumEvidence.manual;
}

get('frustum-parameters').addEventListener('submit',event=>{
  event.preventDefault();
  const value=name=>event.currentTarget.elements.namedItem(name).valueAsNumber/100;
  const height=value('height'),center=value('center'),width=value('width');
  const params={height,topRadius:value('diameter')/2,left:center-width/2,right:center+width/2,floor:height-value('depth')};
  try{validateFrustumSlot(params);}
  catch(error){get('frustum-parameter-error').textContent=error.message;return;}
  frustumOverride=params;
  get('frustum-parameter-error').textContent='';
  startAnalysis();
});
get('frustum-reset').addEventListener('click',()=>{
  frustumOverride=null;
  get('frustum-parameter-error').textContent='';
  startAnalysis();
});
get('frustum-download').addEventListener('click',()=>{
  if(frustumEvidence)
    download(new Blob([JSON.stringify(frustumEvidence,null,2)],{type:'application/json'}),'切口圆台-识别与投影证据.json');
});
const crossBoreFields=['height','outerBottom','outerTop','innerBottom','innerTop','depth','width','boreHeight','center','bottom'];
function showCrossBoreControls(){
  const box=get('cross-bore-controls'),form=get('cross-bore-parameters');
  const params=crossBoreEvidence?.parameters;
  box.hidden=!params||!models.length;
  if(box.hidden){box.open=false;return;}
  for(const name of crossBoreFields)form.elements.namedItem(name).value=(params[name]*100).toFixed(2);
  form.elements.namedItem('direction').value=params.direction;
  get('cross-bore-reset').disabled=!crossBoreEvidence.manual;
}

get('cross-bore-parameters').addEventListener('submit',event=>{
  event.preventDefault();
  const form=event.currentTarget;
  const params=Object.fromEntries(crossBoreFields.map(name=>[name,form.elements.namedItem(name).valueAsNumber/100]));
  // Rounding the displayed height and depth together must preserve a through bore.
  params.direction=form.elements.namedItem('direction').value;
  try{validateCrossBore(params);}
  catch(error){get('cross-bore-error').textContent=error.message;return;}
  crossBoreOverride=params;
  get('cross-bore-error').textContent='';
  startAnalysis();
});
get('cross-bore-reset').addEventListener('click',()=>{
  crossBoreOverride=null;
  get('cross-bore-error').textContent='';
  startAnalysis();
});
get('cross-bore-download').addEventListener('click',()=>{
  if(crossBoreEvidence)
    download(new Blob([JSON.stringify(crossBoreEvidence,null,2)],{type:'application/json'}),'双孔回转体-识别与投影证据.json');
});
get('generate').addEventListener('click',generate);
confirmation?.addEventListener('change',()=>{get('generate').disabled=Boolean(task)||!ready()||!confirmed();});
new SheetImport({editors,changed:inputsChanged,generate:confirmation?()=>{}:generate,review:reviewSelections,openWorker,
  threshold:()=>Number(get('threshold').value)});
new LineEditor({editors,threshold:()=>Number(get('threshold').value),apply:()=>{
  inputsChanged();
  if(ready())generate();
}});

picker.addEventListener('change',showCandidate);
get('cancel').addEventListener('click',()=>{
  stop();
  progress('waiting','本次分析已停止。图片和裁框可以继续使用。');
});
get('threshold').addEventListener('input',event=>{get('threshold-value').value=event.target.value;inputsChanged();});
get('bore-depth').addEventListener('input',()=>inputsChanged({keepDepth:true}));
get('round-download').addEventListener('click',()=>{
  if(roundEvidence)download(new Blob([JSON.stringify(roundEvidence,null,2)],{type:'application/json'}),'圆形特征验证.json');
});
get('hidden').addEventListener('change',event=>document.body.classList.toggle('omit-hidden',!event.target.checked));
for(const button of projectionSlots.map(slot=>slot.querySelector('button'))){
  button.addEventListener('click',()=>viewer?.direction(button.dataset.direction));
}
for(const button of document.querySelectorAll('[data-camera]')){
  button.addEventListener('click',()=>viewer?.direction(button.dataset.camera));
}
for(const button of document.querySelectorAll('[data-zoom]')){
  button.addEventListener('click',()=>{
    if(!viewer)return;
    viewer.camera.zoom=Math.min(8,Math.max(.35,viewer.camera.zoom*Number(button.dataset.zoom)));
    viewer.draw();
  });
}
get('reset').addEventListener('click',()=>viewer?.reset());
get('step').addEventListener('click',()=>{
  const candidate=models[Number(picker.value)];
  if(candidate?.step)download(candidate.step,'two-view-candidate-'+(Number(picker.value)+1)+'.step');
});
get('stl').addEventListener('click',()=>{
  const candidate=models[Number(picker.value)];
  if(candidate?.step||candidate?.exportable)
    download(stlBlob(candidate.mesh),'two-view-candidate-'+(Number(picker.value)+1)+'.stl');
});
