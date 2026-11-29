const get=id=>document.getElementById(id);
const body=document.body;
const numbers=[...document.querySelectorAll('.product-steps button')];
const heading=document.querySelector('.product-heading h1');
const forward=get('v1-next'),back=get('v1-back'),confirm=get('v1-confirmation');
const generate=get('generate'),status=get('status'),sheetStatus=get('sheet-status');
const slots=[...document.querySelectorAll('.photo')];
const viewChecklist=get('v1-view-checklist');
const modelPanel=document.querySelector('.model-panel');
const modelActions=[document.querySelector('.state'),get('note'),document.querySelector('.toolbar'),forward.parentElement];
const intakeAnchors=modelActions.map(element=>{
  const anchor=document.createComment('flow position');
  element.before(anchor);
  return anchor;
});
const pages=[
  ['上传题目','选择题图后，自动检测其中的机械图形与辅助区域。'],
  ['视图分类','对照检测框，确认主视图、俯视图和左视图。'],
  ['三维建模','旋转模型，切换候选，核对右侧投影。'],
  ['检查与导出','核对投影来源及差异，再下载模型。']
];
let step=1,mode='sheet';

function sync(){
  const selected=slots.map(slot=>slot.querySelector('.upload-placeholder').hidden);
  const loaded=selected.filter(Boolean).length;
  const sheetReady=sheetStatus.dataset.state==='ready';
  const completed=status.dataset.stage==='completed';
  const canClassify=loaded>0||(mode==='sheet'&&sheetReady);
  const busy=['recognition','geometry','reading'].includes(status.dataset.stage);
  body.dataset.v1Scan=sheetStatus.dataset.state;
  confirm.disabled=loaded<2;
  if(step===2){
    viewChecklist.replaceChildren(...slots.map((slot,i)=>{
      const item=document.createElement('li');
      item.textContent=slot.querySelector('h3').textContent+' · '+(selected[i]?'已选':'待补');
      item.dataset.selected=String(selected[i]);
      return item;
    }));
    const help=get('v1-confirm-help');
    const description=loaded<2?'至少需要两个正投影视图。可在下方补传图片，或为题图中的选区指定视图。':
      '核对裁框完整，确认来自同一小题。未上传的视图会由模型推导。';
    if(help.textContent!==description)help.textContent=description;
  }
  const allowed=[true,canClassify,confirm.checked&&loaded>=2,completed];
  numbers.forEach((button,i)=>{
    button.disabled=!allowed[i]&&i+1!==step;
    if(i+1===step)button.setAttribute('aria-current','step');
    else button.removeAttribute('aria-current');
  });
  back.hidden=step===1;
  back.textContent=step===3&&status.dataset.stage==='error'?'返回调整视图':'上一步';
  forward.hidden=step===4;
  forward.textContent=['继续分类','确认并生成','检查与导出'][step-1]??'继续';
  forward.disabled=step===1?!canClassify:step===2?generate.disabled:!completed;
  generate.textContent=completed?'重新生成':'生成模型';
  get('v1-nextbar').hidden=step!==2;
  document.querySelector('.toolbar').hidden=step<3;
  get('step').hidden=step!==4;
  get('stl').hidden=step!==4;
  const progress=get('progress');
  progress.hidden=!busy;
}

function go(next){
  step=next;
  body.dataset.v1Step=String(step);
  modelActions.forEach((element,i)=>{
    if(step>=3)modelPanel.append(element);
    else intakeAnchors[i].after(element);
  });
  [heading.textContent,get('v1-description').textContent]=pages[next-1];
  sync();
  heading.focus({preventScroll:true});
  window.scrollTo(0,0);
}

function setMode(next){
  mode=next;
  body.dataset.v1Mode=mode;
  get('v1-sheet').setAttribute('aria-pressed',String(mode==='sheet'));
  get('v1-separate').setAttribute('aria-pressed',String(mode==='separate'));
  sync();
}

get('v1-sheet').addEventListener('click',()=>setMode('sheet'));
get('v1-separate').addEventListener('click',()=>setMode('separate'));
for(const id of ['front-file','top-file','left-file'])get(id).addEventListener('change',()=>{
  if(step===1)setMode('separate');
});
numbers.forEach((button,i)=>button.addEventListener('click',()=>go(i+1)));
back.addEventListener('click',()=>go(step-1));
forward.addEventListener('click',()=>{
  if(step===2){
    go(3);
    generate.click();
  }else go(step+1);
});
confirm.addEventListener('change',sync);
document.addEventListener('workbench-inputs-changed',()=>{if(step>=3)go(2);else sync();});
new MutationObserver(sync).observe(status,{attributes:true,attributeFilter:['data-stage']});
new MutationObserver(sync).observe(sheetStatus,{attributes:true,attributeFilter:['data-state']});

const drop=get('v1-drop');
drop.addEventListener('dragover',event=>{event.preventDefault();drop.classList.add('dragging');});
drop.addEventListener('dragleave',()=>drop.classList.remove('dragging'));
drop.addEventListener('drop',event=>{
  event.preventDefault();
  drop.classList.remove('dragging');
  if(!event.dataTransfer.files.length)return;
  const item=new DataTransfer();
  item.items.add(event.dataTransfer.files[0]);
  const input=get('sheet-file');
  input.files=item.files;
  input.dispatchEvent(new Event('change',{bubbles:true}));
});
setMode('sheet');
