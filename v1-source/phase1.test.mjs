import {sourcePoint} from './coordinate-map.mjs';
import {auditMesh} from './mesh-audit.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {classifyTrace} from './line-style.mjs';
import {findCircleCenterlines} from './centerlines.mjs';
import {readDiagnostic, diagnosticSchema} from './diagnostic.mjs';

const trace=(runs,scale)=>runs.flatMap(([marked,length])=>Array.from({length:length*scale},()=>({marked})));

test('dashes, continuous strokes and possible centerlines retain their type at three scales',()=>{
  const dash=[[true,6],[false,5],[true,6],[false,5],[true,6]];
  const center=[[true,12],[false,4],[true,3],[false,4],[true,12],[false,4],[true,3],[false,4],[true,12]];
  for(const scale of [1,2,4]){
    assert.equal(classifyTrace(trace(dash,scale),2*scale,140*scale).type,'dashed');
    assert.equal(classifyTrace(trace(center,scale),2*scale,140*scale).type,'centerline-candidate');
    assert.equal(classifyTrace(trace([[true,35]],scale),2*scale,140*scale).type,'continuous');
  }
});

test('two unrelated crossings do not establish a dashed edge',()=>{
  assert.equal(classifyTrace(trace([[true,3],[false,50],[true,3]],1),2,140).type,'uncertain');
});

test('a fitted hole needs interrupted evidence on both axes before excluding centerlines',()=>{
  const width=120,height=120,circle={x:60,y:60,rad:20};
  const build=interrupted=>{
    const ink=new Uint8Array(width*height);
    for(let i=0;i<360;i++){
      const angle=i*Math.PI/180;
      ink[Math.round(60+20*Math.sin(angle))*width+Math.round(60+20*Math.cos(angle))]=1;
    }
    for(let q=28;q<=92;q++){
      if(interrupted&&Math.floor((q-28)/8)%4===3)continue;
      const shift=interrupted&&Math.floor((q-28)/8)%2?1:0;
      ink[(60+shift)*width+q]=1;
      ink[q*width+60+shift]=1;
    }
    return ink;
  };
  const found=findCircleCenterlines(build(true),width,height,[circle]);
  assert.equal(found.length,2);
  assert.ok(found.every(axis=>axis.pixels.length>30));
  assert.equal(findCircleCenterlines(build(false),width,height,[circle]).length,0);
});

const view=kind=>({
  view:kind,crop:{x:.1,y:.2,w:.7,h:.6},rotation:90,
  settings:{tilt:5,perspective:-2,threshold:150},
  photo:{type:'image/png',base64:'AQID',name:'view.png',provenance:'uploaded-bytes'}
});
const payload=()=>({schema:diagnosticSchema,inputs:[view('front'),view('top')],alignment:{scale:1.01,offset:-.01}});
const asFile=value=>new Blob([JSON.stringify(value)]);

test('diagnostic import preserves bytes and parameters while ignoring supplied model results',async()=>{
  const data=payload();
  data.attempts=[{result:{candidates:['untrusted']}}];
  const parsed=await readDiagnostic(asFile(data));
  assert.deepEqual(parsed.alignment,data.alignment);
  assert.deepEqual(parsed.inputs[0].crop,data.inputs[0].crop);
  assert.deepEqual(parsed.inputs[0].settings,data.inputs[0].settings);
  assert.equal(parsed.inputs[0].rotation,90);
  assert.deepEqual(new Uint8Array(await parsed.inputs[0].photo.arrayBuffer()),new Uint8Array([1,2,3]));
  assert.equal(parsed.attempts,undefined);
});

test('diagnostic import rejects out-of-bounds crops and incompatible versions',async()=>{
  const data=payload();
  data.inputs[1].crop.x=.5;
  await assert.rejects(readDiagnostic(asFile(data)),/视图参数/);
  await assert.rejects(readDiagnostic(asFile({...payload(),schema:'unknown'})),/诊断包/);
});

test('source coordinates recover a cropped and rotated view at the decoded image scale',()=>{
  const mapping={width:2000,height:1000,angle:Math.PI/2,perspective:.2,
    centerX:160,centerY:250,drawWidth:500,drawHeight:250};
  // A quarter down and three quarters across the decoded image.
  const point=sourcePoint([222.5,362.5],mapping);
  assert.ok(Math.abs(point[0]-1500)<1e-9);
  assert.ok(Math.abs(point[1]-250)<1e-9);
});

test('mesh inspection distinguishes a closed outward shell from an open or inverted shell',()=>{
  const vertices=[0,0,0,1,0,0,0,1,0,0,0,1];
  const indices=[0,2,1,0,1,3,0,3,2,1,2,3];
  assert.equal(auditMesh({vertices,indices}).closedOrientedTriangles,true);
  assert.equal(auditMesh({vertices,indices:indices.slice(0,-3)}).boundaryEdges,3);
  const inverted=indices.flatMap((value,i)=>i%3===0?[value,indices[i+2],indices[i+1]]:[]);
  assert.equal(auditMesh({vertices,indices:inverted}).closedOrientedTriangles,false);
});


test('multiple repeated dash periods survive one narrow raster gap',()=>{
  const fragmented=trace([[true,5],[false,2],[true,4],[false,4],[true,11],[false,3],
    [true,11],[false,2],[true,12],[false,1],[true,12]],1);
  assert.equal(classifyTrace(fragmented,2,105).basis,'repeated-period');
  const irregular=trace([[true,5],[false,2],[true,4],[false,4],[true,11],[false,3],
    [true,29],[false,2],[true,12],[false,1],[true,12]],1);
  assert.equal(classifyTrace(irregular,2,105).type,'uncertain');
});

test('three regularly spaced one-pixel gaps establish a photographed fine dash',()=>{
  const fine=trace([[true,12],[false,1],[true,9],[false,1],[true,9],[false,2],[true,8]],1);
  assert.equal(classifyTrace(fine,2,140).basis,'fine-repeated-period');
  const sparse=trace([[true,12],[false,1],[true,9],[false,1],[true,9]],1);
  assert.notEqual(classifyTrace(sparse,2,140).type,'dashed');
  const irregular=trace([[true,12],[false,1],[true,24],[false,1],[true,9],[false,2],[true,8]],1);
  assert.notEqual(classifyTrace(irregular,2,140).type,'dashed');
});
