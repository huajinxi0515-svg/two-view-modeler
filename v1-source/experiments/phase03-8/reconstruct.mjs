import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {loadGeometry} from '../phase03-7a/geometry.mjs';
import {normalizeProjection} from '../phase03-5a/projection-lines.mjs';
import {compareEvidence} from '../phase03-1/evidence.mjs';
import {readTopology,traceProjection} from '../phase03-7a-round3/edges.mjs';
import {recognizeTwoViews,hypotheses} from './recognize.mjs';

export const root=new URL('../../',import.meta.url);
export const local=new URL('./',import.meta.url);
export const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export const load=(path)=>readFile(new URL(path,root));
export const tolerance=.018;
export const views=['front','top','left','iso'];
export async function pinned(path,digest) {
  const data=await load(path);
  assert.equal(sha(data),digest,'Frozen file hash mismatch for '+path);
  return data;
}

export async function loadSource() {
  const folder='materials/phase03-6b/frozen/';
  const bytes=await load(folder+'holdout.json');
  const {cases,setup}=JSON.parse(bytes);
  assert.equal(setup.manualLines,0);
  const source=cases.find(c=>c.id==='4-18');
  await pinned(source.original,source.originalSha256);
  await pinned(source.photo,source.photoSha256);
  const inputs=await Promise.all(source.views.map(async metadata=>{
    const data=await pinned(folder+metadata.rgba,metadata.rgbaSha256);
    assert.equal(data.length,metadata.width*metadata.height*4);
    return {metadata,image:{width:metadata.width,height:metadata.height,data}};
  }));
  return {source,inputs,freezeSha256:sha(bytes)};
}

export function buildGroove(r,{height,floor,walls,depth}) {
  const [a,b]=walls;
  if (![height,floor,a,b,depth].every(Number.isFinite)||
      floor<=0||floor>=height||depth<=0||a<=0||b>=1||a>=b)
    throw Error('Groove leaves no supported solid or cut');
  const sketch=r.draw([0,0]).lineTo([.5,-depth/2]).lineTo([1,0]).lineTo([.5,depth/2]).close();
  const blank=sketch.sketchOnPlane('XY').extrude(height);
  let tool;
  try {
    tool=r.makeBox([a,-depth,floor],[b,depth,height+1]);
    return blank.cut(tool);
  } finally {
    tool?.delete();
    blank.delete();
  }
}

export function controlledDrawing(kernel,shape,view,topology) {
  const drawing=kernel.projection(shape,view);
  assert.equal(drawing.curves.length,0);
  const normalized={...drawing,lines:normalizeProjection(drawing.lines).strokes};
  return topology?traceProjection(normalized,topology):normalized;
}

async function candidate(kernel,r,parameters,reference) {
  const shape=buildGroove(r,parameters);
  const step=parameters.id+'.step';
  let back;
  try {
    const bytes=Buffer.from(await (await shape.blobSTEP()).arrayBuffer());
    await writeFile(new URL(step,local),bytes);
    const readback=await readFile(new URL(step,local));
    assert.equal(sha(bytes),sha(readback));
    back=await kernel.importSTEP(new Blob([readback]));
    const audit=kernel.check(back),boundary=readTopology(back);
    const volumeError=Math.abs(audit.volume-kernel.check(shape).volume);
    assert.ok(audit.valid&&audit.solids===1&&audit.volume>0&&volumeError<1e-9);
    assert.ok(boundary.edges.every(line=>line.faces.length===2));
    const projections=Object.fromEntries(views.map(view=>[view,controlledDrawing(kernel,back,view,boundary)]));
    const roundTrip=views.map(view=>compareEvidence(controlledDrawing(kernel,shape,view),projections[view],1e-6));
    assert.ok(roundTrip.every(check=>check.passed));
    const inputChecks=reference.map(drawing=>compareEvidence(drawing,projections[drawing.view],tolerance));
    const mesh=back.mesh({tolerance:.001,angularTolerance:.12});
    return {parameters,step,sha256:sha(readback),audit:{...audit,volumeError,faces:boundary.faces.length,edges:boundary.edges.length},
      roundTrip,inputChecks,projections,boundary,mesh:{vertices:Array.from(mesh.vertices),triangles:Array.from(mesh.triangles)}};
  } finally {
    back?.delete();
    shape.delete();
  }
}

export async function generate() {
  const {source,inputs,freezeSha256}=await loadSource();
  const recognized=recognizeTwoViews(inputs);
  const {kernel,r}=await loadGeometry();
  const alternatives=[];
  const reference=[recognized.paper.drawing,recognized.top.drawing].map(drawing=>({...drawing,
    // Unknown and centerline candidates remain in the evidence ledger.
    lines:drawing.lines.filter(line=>['outline','edge','hidden'].includes(line.kind))}));
  for (const parameters of hypotheses(recognized)) alternatives.push(await candidate(kernel,r,parameters,reference));
  const report={tolerance,source:{photo:source.photo,sha256:source.photoSha256,original:source.original,
    originalSha256:source.originalSha256,freezeSha256,views:source.views,manualLines:0},
    evidence:recognized,alternatives,baseline:{stage:source.run.failureStage,accepted:source.run.accepted,error:source.run.error}};
  await writeFile(new URL('photo-only-results.json',local),JSON.stringify(report,null,2)+'\n');
  return report;
}
