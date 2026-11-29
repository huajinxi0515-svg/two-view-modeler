import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeVerified} from './verified.mjs';
import {readDiagnostic,diagnosticSchema} from './diagnostic.mjs';
import {analysisPoint,rasterPoint,sourcePoint} from './coordinate-map.mjs';
import {applyManualEvidence,createAnalysisGate,createManualLine,editManualHistory,readManualLines,resolveManualLines} from './manual-lines.mjs';

const width=220,height=170;
const mapping={width,height,angle:0,perspective:0,centerX:width/2,centerY:height/2,drawWidth:width,drawHeight:height};
const image=()=>({width,height,data:new Uint8ClampedArray(width*height*4).fill(255)});
const line=(id,from=[72,30],to=[72,130],semantic='hidden',view=0)=>createManualLine({
  id,view,from,to,width,height,mapping,semantic,createdAt:123
});
const close=(actual,expected,tolerance=1e-8)=>assert.ok(
  Math.hypot(...actual.map((x,i)=>x-expected[i]))<tolerance,`${actual} vs ${expected}`);

function raster(top=false,{open=false,hidden=false}={}){
  const im=image();
  const t=top?24:30,b=top?144:130;
  const dot=(x,y)=>im.data.fill(0,(y*width+x)*4,(y*width+x)*4+3);
  const rect=(x0,y0,x1,y1)=>{
    for(let x=x0;x<=x1;x++){
      if(!open||x<85||x>135||y0!==t)dot(x,y0);
      dot(x,y1);
    }
    for(let y=y0;y<=y1;y++){dot(x0,y);dot(x1,y)}
  };
  rect(25,t,195,b);
  if(top&&!open)rect(72,62,121,108);
  if(hidden)for(let y=t;y<=87;y++)if((y-t)%12<7)for(const x of [72,121])dot(x,y);
  return im;
}
const run=(images,lines)=>analyzeVerified(images,[145,145],()=>{},undefined,lines,[mapping,mapping]);

test('manual line stores source, normalized points, type and edit identity',()=>{
  const first=line('one');
  close(first.sourceFrom,[72,30]);
  close(first.normalizedFrom,[72/width,30/height]);
  assert.equal(first.lineType,'dashed');
  const edit=createManualLine({...first,previous:first,from:[73,30],mapping});
  assert.equal(edit.id,first.id);
  assert.equal(edit.createdAt,123);
  assert.equal(edit.state,'modified');
});

test('diagnostic round-trip reads v1 data and legacy records',async()=>{
  const items=[line('one'),{view:1,width,height,from:[30,25],to:[40,25]}];
  const pkg={schema:diagnosticSchema,alignment:{scale:1,offset:0},manualLines:items,inputs:
    ['front','top'].map(view=>({view,rotation:0,crop:{x:0,y:0,w:1,h:1},
      settings:{threshold:145,tilt:0,perspective:0},photo:{type:'image/png',base64:'AA=='}}))};
  const decoded=await readDiagnostic(new Blob([JSON.stringify(pkg)]));
  assert.deepEqual(decoded.manualLines,items);
  assert.throws(()=>readManualLines([items[0],items[0]]),/版本无效/);
});

test('source and analysis coordinates round-trip with rotation, shear and perspective',()=>{
  const map={...mapping,angle:4.8,perspective:.17,drawWidth:190,drawHeight:160,centerX:-20,centerY:70};
  const deskew={sx:.04,sy:-.07,cx:60,cy:75,det:1+.04*.07};
  close(sourcePoint(analysisPoint([140,41],map,deskew),map,deskew),[140,41]);
});

test('rotation reprojects original points into a 90-degree raster',()=>{
  const rotated={...mapping,angle:Math.PI/2,centerX:85,centerY:110};
  const [resolved]=resolveManualLines([line('one')],[{width:170,height:220}],[rotated]);
  assert.deepEqual([resolved.from,resolved.to],[[140,72],[40,72]]);
});

test('crop and resize reproject line or retain it when endpoints are outside',()=>{
  const crop={...mapping,centerX:35,centerY:50,drawWidth:110,drawHeight:85};
  const [visible]=resolveManualLines([line('one')],[{width:72,height:100}],[crop]);
  assert.deepEqual([visible.from,visible.to],[[16,23],[16,73]]);
  const [outside]=resolveManualLines([line('one')],[{width:15,height:100}],[crop]);
  assert.equal(outside.status,'outside-crop');
});

test('a scaled canvas content box translates clicks to the corrected raster',()=>{
  assert.deepEqual(rasterPoint(46.25,91.25,{left:10,top:60,width:110,height:85},220,170),[72,62]);
});

test('manual contour participates in extraction without changing original projection evidence',()=>{
  const images=[raster(false,{open:true}),raster(true,{open:true})];
  const edits=[line('front',[84,30],[136,30],'contour'),line('top',[84,24],[136,24],'contour',1)];
  const before=run(images);
  assert.equal(before.failureStage,'contour');
  const after=run(images,edits);
  const model=after.studyCandidate??after.candidates?.[0];
  assert.ok(model.meshAudit.closedOrientedTriangles);
  assert.equal(model.verified,false);
  assert.ok(after.viewChecks[0].extraPixels>0);
  assert.equal(after.overlays[0].manualConstraints[0].constraintId,'manual:front');
  assert.equal(images[0].data[(30*width+100)*4],255);
});

test('a hidden internal edit supplies the missing pocket floor to orthogonal constraints',()=>{
  const images=[raster(false,{hidden:true}),raster(true)];
  const before=run(images);
  const result=run(images,[line('floor',[72,87],[121,87])]);
  assert.equal(result.manualEvidence[0].consumer,'orthogonal');
  const model=result.studyCandidate??result.candidates?.[0];
  assert.ok(model.orthogonal,JSON.stringify(result.manualEvidence));
  assert.ok(model.meshAudit.closedOrientedTriangles);
  assert.ok(model.manualConstraintMatches.includes('manual:floor'));
  assert.equal(model.verified,false);
  const expected=(170*120*100-49*46*57)/170**3;
  assert.ok(Math.abs(model.meshAudit.signedVolume-expected)<.012);
  const previous=before.candidates?.[0]??before.studyCandidate;
  assert.ok(!previous||Math.abs(model.meshAudit.signedVolume-previous.meshAudit.signedVolume)>.01);
});

test('a visible internal edit supplies a missing top opening edge',()=>{
  const top=raster(true),front=raster(false,{hidden:true});
  for(let x=73;x<121;x++)top.data.fill(255,(62*width+x)*4,(62*width+x+1)*4);
  for(let x=72;x<=121;x++)if((x-72)%12<7)front.data.fill(0,(87*width+x)*4,(87*width+x)*4+3);
  const result=run([front,top],[line('rim',[72,62],[121,62],'visible',1)]);
  const model=result.studyCandidate??result.candidates?.[0];
  assert.equal(result.manualEvidence[0].consumer,'orthogonal');
  assert.ok(model?.manualConstraintMatches?.includes('manual:rim'));
  assert.equal(model.verified,false);
});

test('edit, undo, redo and delete invalidate the active edit set and restore geometry',()=>{
  const files=[raster(false,{open:true}),raster(false)];
  const edit=line('repair',[84,30],[136,30],'contour');
  let h=editManualHistory({lines:[]},'add',edit);
  assert.ok(run(files,h.lines).studyCandidate);
  const moved=createManualLine({...edit,previous:edit,from:[80,30],mapping});
  h=editManualHistory(h,'modify',moved,edit);
  assert.equal(h.lines[0].state,'modified');
  h=editManualHistory(h,'delete',moved);
  assert.equal(run(files,h.lines).failureStage,'contour');
  h=editManualHistory(h,'undo');
  assert.ok(run(files,h.lines).studyCandidate);
  h=editManualHistory(h,'redo');
  assert.equal(run(files,h.lines).failureStage,'contour');
});

test('duplicate in either direction and a duplicate import add at most one constraint',()=>{
  const first=line('one'),same=line('two',[72,130],[72,30]);
  const history=editManualHistory({lines:[]},'add',first);
  assert.equal(editManualHistory(history,'add',same),history);
  const images=[image(),image()];
  const evidence=resolveManualLines([first,line('copy')],images,[mapping,mapping]);
  applyManualEvidence(images,evidence);
  assert.equal(evidence.filter(item=>item.constraintId).length,1);
});

test('pending and redundant marks do not change solver inputs',()=>{
  const images=[raster(),raster()];
  const evidence=resolveManualLines([line('pending',[30,40],[60,50],'uncertain'),
    line('border',[40,30],[80,30],'contour')],images,[mapping,mapping]);
  const result=applyManualEvidence(images,evidence);
  assert.equal(result.solverImages[0],images[0]);
  assert.deepEqual(evidence.map(item=>item.status),['pending','redundant']);
});

test('analysis gate rejects stale analysis, stale retry, and finished responses',()=>{
  const gate=createAnalysisGate();
  gate.open();const old=gate.request();
  const retry=gate.request();
  assert.equal(gate.accepts(old),false);
  assert.equal(gate.accepts(retry),true);
  gate.invalidate();gate.open();const next=gate.request();
  assert.equal(gate.accepts(retry),false);
  assert.equal(gate.accepts(next),true);
  gate.finish();
  assert.equal(gate.accepts(next),false);
});
