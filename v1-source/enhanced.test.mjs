import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inflateSync} from 'node:zlib';
import {readFile} from 'node:fs/promises';
import {analyzeViews} from './analyze.mjs';
import {preparePhoto,straighten,originalPoint,removeDetachedStrokes} from './preprocess.mjs';
import {extractContour,contourCandidate} from './contour.mjs';
import {auditProjection} from './projection.mjs';
import {analyzeVerified,projectionChecksPass} from './verified.mjs';
import {readManualLines,withManualLines} from './manual-lines.mjs';
const enhanced=images=>analyzeViews(images,[145,145],()=>{},undefined,{enhanced:true});
test('detached diagonal page edge does not count as a second contour',()=>{
 const width=400,height=240,data=new Uint8ClampedArray(width*height*4).fill(255);
 const dot=(x,y)=>data.fill(0,(y*width+x)*4,(y*width+x)*4+3);
 for(let x=40;x<=180;x++){dot(x,50);dot(x,190)}
 for(let y=50;y<=190;y++){dot(40,y);dot(180,y);if(y%12<7)dot(100,y)}
 for(let y=0;y<230;y++)for(let d=0;d<3;d++)dot(260+Math.floor(y*.45)+d,y);
 const source={width,height,data};
 assert.throws(()=>extractContour(source),/两个分离轮廓/);
 const result=removeDetachedStrokes(source);
 assert.equal(result.removed,1);assert.doesNotThrow(()=>extractContour(result.image));
 for(let y=50;y<=190;y++)assert.equal(result.image.data[(y*width+100)*4],data[(y*width+100)*4]);
 assert.equal(data[(100*width+305)*4],0,'source pixels remain intact');
});
test('a second closed part is preserved rather than erased as noise',()=>{
 const width=400,height=240,data=new Uint8ClampedArray(width*height*4).fill(255);
 const dot=(x,y)=>data.fill(0,(y*width+x)*4,(y*width+x)*4+3);
 for(const left of [30,230]){
  for(let x=left;x<=left+100;x++){dot(x,40);dot(x,190)}
  for(let y=40;y<=190;y++){dot(left,y);dot(left+100,y)}
 }
 const result=removeDetachedStrokes({width,height,data});
 assert.equal(result.removed,0);assert.throws(()=>extractContour(result.image),/两个分离轮廓/);
});
async function fixture(name){
 const bytes=await readFile(new URL('./samples/'+name+'.png',import.meta.url));
 const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20),raw=inflateSync(bytes.subarray(41,41+bytes.readUInt32BE(33)));
 const data=new Uint8ClampedArray(width*height*4);
 for(let y=0;y<height;y++)data.set(raw.subarray(y*(width*4+1)+1,(y+1)*(width*4+1)),y*width*4);
 return {width,height,data};
}
const pair=name=>Promise.all(['front','top'].map(s=>fixture(name+'-'+s)));
for(const id of ['01-box','03-step','06-slope','09-v-groove']){
 test(id+' keeps a closed mesh and verified projections in both views',async()=>{
   const images=await pair(id);
   images.forEach(image=>assert.equal(extractContour(image).filled,0));
   const result=analyzeVerified(images,[145,145]);
   assert.ifError(result.error);
   const model=result.candidates[0];
   assert.ok(model.meshAudit.closedOrientedTriangles);
   assert.equal(model.verified,true);
   assert.equal(model.viewChecks.length,2);
   assert.ok(model.viewChecks.every(projectionChecksPass));
   if(id==='09-v-groove')assert.ok(model.viewChecks.some(view=>view.interiorPixels>0&&view.visibleMatches>0));
 });
}
test('local straight interruption is repaired and audited against the original drawing',async()=>{
 const images=await pair('01-box');
 const image=images[0],outline=extractContour(image);
 const start=Math.round((outline.l+outline.r)/2)-3;
 for(let y=outline.t-1;y<=outline.t+5;y++)for(let x=start;x<start+7;x++){
   image.data.fill(255,(y*image.width+x)*4,(y*image.width+x+1)*4);
 }
 const result=analyzeVerified(images,[145,145]);
 const model=result.studyCandidate??result.candidates?.[0];
 assert.ok(result.contourDiagnostics?.views[0].repairs.some(mark=>mark.kind==='repaired'));
 assert.ok(model?.meshAudit.closedOrientedTriangles);
 assert.equal(model.approximate,true);
 assert.equal(model.verified,false);
 assert.equal(model.viewChecks.length,2);
});
test('complex unresolved geometry remains a closed study with both conflicts visible',async()=>{
 const result=analyzeVerified(await pair('30-groove-double'),[145,145]);
 assert.ok(result.error);
 assert.ok(result.studyCandidate?.meshAudit.closedOrientedTriangles);
 assert.equal(result.studyCandidate.verified,false);
 assert.equal(result.studyCandidate.viewChecks.length,2);
 assert.ok(result.studyCandidate.viewChecks.some(view=>!projectionChecksPass(view)&&
   (view.missingPixels>0||view.extraPixels>0||view.lineTypeConflicts>0||view.dashedVisiblePixels>0)));
});
test('a gap between incompatible upper edges is recorded without joining them',()=>{
 const width=124,height=72,data=new Uint8ClampedArray(width*height*4).fill(255);
 const dot=(x,y)=>data.fill(0,(y*width+x)*4,(y*width+x)*4+3);
 for(let x=10;x<=110;x++){
   if(x<49)dot(x,10);
   if(x>60)dot(x,23);
   dot(x,60);
 }
 for(let y=10;y<=60;y++){dot(10,y);if(y>=23)dot(110,y)}
 assert.throws(()=>extractContour({width,height,data},{provisional:true}),error=>{
   assert.match(error.message,/走向不一致/);
   return error.contourRepairs.some(mark=>mark.kind==='uncertain'&&mark.columns.join(',')==='49,60');
 });
});

test('a thin extreme raster column is excluded only when enclosure is unchanged',()=>{
 const width=96,height=70,data=new Uint8ClampedArray(width*height*4).fill(255);
 const dot=(x,y)=>data.fill(0,(y*width+x)*4,(y*width+x)*4+3);
 for(let x=12;x<=80;x++){dot(x,10);dot(x,56)}
 for(let y=10;y<=56;y++){dot(12,y);dot(80,y)}
 dot(11,31);
 for(let x=13;x<=80;x++)for(let y=10;y<=56;y++){
   if(y===10||y===56||x===80)continue;
   // An internal line must not be used as a replacement closure.
   if(y===33)dot(x,y);
 }
 const closed=extractContour({width,height,data});
 assert.equal(closed.l,12);
 assert.ok(closed.contourRepairs.some(mark=>mark.kind==='uncertain'&&mark.enclosedPixels>0));
 data.fill(255,(31*width+12)*4,(31*width+13)*4);
 assert.throws(()=>extractContour({width,height,data}),/端点缺少/);
});

test('manual contour strokes are separate from original evidence and never verify a mesh',async()=>{
 const images=await pair('01-box');
 const image=images[0],view=extractContour(image);
 const start=Math.round((view.l+view.r)/2)-24;
 for(let y=view.t-1;y<=view.t+5;y++)for(let x=start;x<start+49;x++){
   image.data.fill(255,(y*image.width+x)*4,(y*image.width+x+1)*4);
 }
 assert.equal(analyzeVerified(images,[145,145]).failureStage,'contour');
 const line={view:0,width:image.width,height:image.height,from:[start-1,view.t+1],to:[start+49,view.t+1]};
 const original=image.data.slice();
 assert.notEqual(withManualLines(image,[line]).data,image.data);
 assert.deepEqual(image.data,original);
 assert.throws(()=>readManualLines([{...line,to:[image.width,0]}]),/端点无效/);
 const result=analyzeVerified(images,[145,145],()=>{},undefined,[line]);
 const model=result.studyCandidate??result.candidates?.[0];
 assert.ok(result.contourDiagnostics.views[0].repairs.some(mark=>mark.kind==='manual'));
 assert.ok(model.meshAudit.closedOrientedTriangles);
 assert.equal(model.approximate,true);
 assert.equal(model.verified,false);
 assert.ok(model.viewChecks[0].extraPixels>0,'drawn stroke is not counted as original evidence');
 assert.deepEqual(image.data,original);
});
function photographed(image,blue=false){
 const {width,height}=image,data=new Uint8ClampedArray(image.data.length);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const p=(y*width+x)*4,shade=155+35*x/width+12*Math.cos(y/height*3);
  const ink=image.data[p]<180;
  data.set(ink?(blue?[48,73,93,255]:[55,55,55,255]):[shade+5,shade+2,shade,255],p);
 }
 return {width,height,data};
}
for(const id of ['01-box','03-step','04-boss','06-slope','09-v-groove','10-u-groove','31-slope-combination','32-rectangular-slot','33-bracket','37-stacked','38-combined-cut']){
 for(const blue of [false,true])test(id+' shadow '+(blue?'blue':'black'),async()=>{
  const images=(await pair(id)).map(i=>photographed(i,blue));const result=enhanced(images);
  assert.ifError(result.error);assert.ok(result.candidates.length);
  assert.ok(result.candidates[0].vertices.every(Number.isFinite));
  assert.ok(result.candidates[0].projection.every(p=>p.rms<.02));
  assert.ok(result.notes.some(n=>/阴影/.test(n)));
 });
}
for(const id of ['08-conflict','27-both-changing','30-groove-double'])test(id+' remains a conditional candidate, never a solved answer',async()=>{
 const result=enhanced(await pair(id));assert.ifError(result.error);
 assert.equal(result.candidates[0].approximate,true);
 assert.equal(result.candidates[0].evidence.validation,'silhouette-only');
 assert.ok(result.candidates[0].lineAudit.length===2);
});
for(const id of ['23-empty','26-dark-photo','29-open-outline'])test(id+' no fabricated solid',async()=>{
 const result=enhanced(await pair(id));assert.ok(result.error);assert.ok(!result.candidates);
});
test('photo enhancement never edits source pixels',async()=>{
 const image=photographed(await fixture('01-box-front'));const original=image.data.slice();preparePhoto(image);assert.deepEqual(image.data,original);
});
test('deskew overlay transformation round trips',async()=>{
 const image=photographed(await fixture('01-box-front'));
 const {transform:t}=straighten(preparePhoto(image).image);
 for(const [x,y] of [[30,40],[70,120],[190,37]]){
   const q=originalPoint([x-t.sx*(y-t.cy),y-t.sy*(x-t.cx)],t);
   assert.ok(Math.abs(q[0]-x)<1e-8&&Math.abs(q[1]-y)<1e-8);
 }
});
test('silhouette meshes have outward faces and positive volume',async()=>{
 const views=(await pair('27-both-changing')).map(extractContour),m=contourCandidate(...views);
 let volume=0;const v=m.vertices;
 for(let i=0;i<m.indices.length;i+=3){
  const p=m.indices.slice(i,i+3).map(j=>v.slice(j*3,j*3+3));
  const [a,b,c]=p;volume+=(a[0]*(b[1]*c[2]-b[2]*c[1])+a[1]*(b[2]*c[0]-b[0]*c[2])+a[2]*(b[0]*c[1]-b[1]*c[0]))/6;
 }
 assert.ok(volume>0&&volume<1);
});
test('projection audit locates unsupported internal lines instead of claiming full validation',async()=>{
 const images=await pair('24-dimension-line');const result=enhanced(images);
 assert.equal(result.candidates[0].approximate,true);
 assert.ok(result.candidates[0].lineAudit[0].unresolvedPixels>0);
 assert.ok(result.candidates[0].conflicts.some(s=>s.startsWith('主视图')));
});
test('extra large silhouette gaps are not silently filled',async()=>{
 const image=await fixture('01-box-front');
 for(let y=0;y<image.height;y++)for(let x=106;x<128;x++)image.data.fill(255,(y*image.width+x)*4,(y*image.width+x)*4+4);
 assert.throws(()=>extractContour(image),/缺口/);
});
for(const id of ['16-hole-conflict','17-hole-near-edge'])test(id+' cannot be overridden by a silhouette candidate',async()=>{
 const result=enhanced(await pair(id));assert.ok(result.error);assert.ok(!result.candidates);
});
