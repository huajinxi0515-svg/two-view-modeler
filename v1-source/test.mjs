import {auditProjection} from './projection.mjs';
import {auditMesh} from './mesh-audit.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inflateSync,deflateSync} from 'node:zlib';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {detect,ReconstructionEngine,validate,buildSweep} from './engine.mjs';
import {reconstructRound} from './round.mjs';
import {analyzeViews} from './analyze.mjs';
import {analyzeVerified,projectionChecksPass} from './verified.mjs';
import {repairProjection} from './repair-projection.mjs';
import {splitViews,estimateTilt,estimateKeystone,photoQuality} from './photo.mjs';
import {stlBlob} from './export.mjs';
import {cameraBasis,directions} from './viewer.mjs';
const rect=(y=36,end=202)=>[[26,y],[end,y],[end,142],[26,142]];
const top=rect(64);
const uProfile=Array.from({length:21},(_,i)=>[64+i*5,Math.round(38+44*Math.sqrt(1-((i-10)/10)**2))]);
const cases=[
  ['01-box',rect(),top,'长方体',6],
  ['02-tall',rect(22),rect(88),'长方体',6],
  ['03-step',[[26,40],[102,40],[102,80],[202,80],[202,142],[26,142]],top,'阶梯体',11],
  ['04-boss',[[26,74],[80,74],[80,36],[148,36],[148,74],[202,74],[202,142],[26,142]],top,'简单凸台或缺口',16],
  ['05-notch',[[26,34],[74,34],[74,68],[148,68],[148,34],[202,34],[202,142],[26,142]],top,'简单凸台或缺口',16],
  ['06-slope',[[26,35],[202,85],[202,142],[26,142]],top,'单斜面体',6],
  ['07-depth-step',rect(),[[26,62],[202,62],[202,142],[123,142],[123,112],[26,112]],'阶梯体',11],
  ['08-conflict',[[26,40],[102,40],[102,80],[202,80],[202,142],[26,142]],[[26,62],[202,62],[202,142],[123,142],[123,112],[26,112]],null,0],
  ['09-v-groove',[[26,38],[61,38],[111,88],[161,38],[202,38],[202,142],[26,142]],top,'V 形贯通槽',null],
  ['10-u-groove',[[26,38],...uProfile,[202,38],[202,142],[26,142]],top,'U 形贯通槽',null]
];
const w=230,h=172;
function raster(poly){
  const paths=Array.isArray(poly[0]?.[0])?poly:[poly];
  const data=new Uint8Array(w*h*4).fill(255);
  for(const path of paths)path.forEach(([a,b],i)=>{
    const [c,d]=path[(i+1)%path.length],steps=Math.max(1,Math.abs(a-c),Math.abs(b-d));
    for(let j=0;j<=steps;j++){
      const x=Math.round(a+(c-a)*j/steps),y=Math.round(b+(d-b)*j/steps);
      for(let yy=y-1;yy<=y+1;yy++)for(let xx=x-1;xx<=x+1;xx++)data.fill(22,(yy*w+xx)*4,(yy*w+xx)*4+3);
    }
  });
  return data;
}
const circle=(x,y,rx,ry=rx)=>Array.from({length:80},(_,i)=>{
  const a=i*Math.PI/40;
  return [Math.round(x+rx*Math.cos(a)),Math.round(y+ry*Math.sin(a))];
});
const dash=(x,y)=>Array.from({length:4},(_,i)=>[[x,y+i*22],[x,y+10+i*22]]);
const seam=x=>[[x,66],[x,140]];
cases[3][2]=[top,seam(80),seam(148)];
cases[8][2]=[top,seam(61),seam(111),seam(161)];
cases[9][2]=[top,seam(64),seam(164)];
for(const [description,name,edit] of [
  ['groove depth','10-u-groove',upper=>upper.map(([x,a,b])=>[x,a+.10,b+.10])],
  ['groove width','10-u-groove',upper=>upper.map(([x,a,b])=>[x===0?0:.5+(x-.5)*.66,a,b])],
  ['missing groove','09-v-groove',upper=>[[0,upper[0][1],upper[0][1]]]],
  ['slope direction','06-slope',upper=>[[0,upper[0][2],upper[0][1]]]],
  ['step location','03-step',upper=>upper.map(([x,a,b])=>[x===0?0:x+.16,a,b])]
]){
  test('projection conflicts repair '+description,()=>{
    const [,front,plan]=cases.find(([id])=>id===name);
    const images=[front,plan].map(paths=>({width:w,height:h,data:raster(paths)}));
    const expected=analyzeVerified(images,[145,145]);
    assert.ifError(expected.error);
    const [base]=expected.candidates;
    const profiles=[edit(base.profiles[0]),...base.profiles.slice(1)];
    const cuts=[...new Set([0,1,...profiles.flatMap(parts=>parts.map(([x])=>x))])].sort((a,b)=>a-b);
    const wrong={...buildSweep(profiles,cuts),type:base.type,profiles};
    const inspect=model=>({model,meshAudit:auditMesh(model),viewChecks:auditProjection(model,images,expected.overlays)});
    const before=inspect(wrong);
    assert.equal(before.viewChecks.every(projectionChecksPass),false);
    const repaired=repairProjection([before],expected.overlays,inspect,projectionChecksPass);
    const winner=repaired.attempts.find(attempt=>attempt.accepted);
    assert.ok(winner,JSON.stringify(repaired.attempts));
    assert.notEqual(winner.beforeId,winner.afterId);
    const conflictCount=checks=>checks.reduce((sum,view)=>sum+view.unmatchedPixels+view.extraPixels,0);
    assert.ok(conflictCount(winner.after)<conflictCount(winner.before));
    if(process.env.REPAIR_TEST_METRICS)console.log(JSON.stringify({description,operation:winner.operation,
      before:winner.beforeId,after:winner.afterId,initialConflicts:conflictCount(winner.before),
      finalConflicts:conflictCount(winner.after),elapsedMs:winner.elapsedMs}));
  });
}
cases.push(
  ['31-slope-combination',[[26,40],[74,40],[130,75],[202,87],[202,142],[26,142]],[top,seam(74),seam(130)],'组合斜面体',null],
  ['32-rectangular-slot',cases[4][1],[top,seam(74),seam(148)],'贯通矩形槽',16],
  ['33-bracket',[[26,34],[92,34],[92,63],[202,63],[202,119],[147,119],[147,142],[26,142]],[top,seam(92),seam(147)],'阶梯支架',16],
  ['35-outside-annotation',[rect(),[[88,14],[147,14]]],top,'长方体',6],
  ['36-faded',rect(),top,'长方体',6],
  ['37-stacked',cases[3][1],[[26,64],[202,64],[202,124],[148,124],[148,142],[80,142],[80,124],[26,124]],'叠加体',null],
  ['38-combined-cut',cases[4][1],[[26,64],[202,64],[202,142],[148,142],[148,118],[74,118],[74,142],[26,142]],'组合切割体',null]
);
const roundCases=[
  ['11-cylinder',rect(),circle(113,86,63),1],
  ['12-cylinder-short',rect(97),circle(112,82,55),1],
  ['13-hole-unknown',rect(),[top,circle(110,104,21)],2],
  ['14-hole-offset',rect(),[top,circle(72,106,15)],2],
  ['15-hole-hidden', [rect(),...dash(89,48),...dash(131,48)],[top,circle(110,104,21)],1],
  ['16-hole-conflict',[rect(),...dash(70,48),...dash(134,48)],[top,circle(110,104,21)],-1],
  ['17-hole-near-edge',rect(),[top,circle(45,104,15)],-1],
  ['18-oval-reject',rect(),[top,circle(110,104,27,13)],0]
];
for(let i=0;i<4;i++){
  const [name,front,plan,shape]=cases[i+2];
  const map=poly=>poly.map(([x,y])=>[x-7,Math.round((y-85)*.84+83)]);
  const rescale=paths=>Array.isArray(paths[0][0])?paths.map(map):map(paths);
  cases.push([String(19+i).padStart(2,'0')+'-'+name.slice(3)+'-rescaled',rescale(front),rescale(plan),shape,null]);
}
const imageRejects=[
  ['23-empty',[],top],
  ['24-dimension-line',[rect(),[[52,94],[171,94]]],top],
  ['25-single-hidden-line',[rect(),...dash(116,46)],top],
  ['26-dark-photo',[[2,2],[224,2],[224,169],[2,169]],top],
  ['27-both-changing',cases[8][1],cases[7][2]],
  ['28-narrow-feature',[[26,36],[91,36],[91,77],[97,77],[97,36],[202,36],[202,142],[26,142]],top],
  ['29-open-outline',[[26,36],[202,36],[202,43],[26,43]],top],
  ['30-groove-double',[[26,32],[52,32],[72,75],[91,32],[116,32],[133,80],[161,32],[202,32],[202,142],[26,142]],top],
  ['34-blur',rect(),top]
];
const crc=bytes=>{
  let value=0xffffffff;
  for(const byte of bytes){value^=byte;for(let j=0;j<8;j++)value=(value>>>1)^((value&1)?0xedb88320:0)}
  return (value^0xffffffff)>>>0;
};
function png(data){
  function chunk(name,bytes){
    const body=Buffer.concat([Buffer.from(name),bytes]), result=Buffer.alloc(body.length+8);
    result.writeUInt32BE(bytes.length);body.copy(result,4);result.writeUInt32BE(crc(body),result.length-4);return result;
  }
  const header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=6;
  const rows=Buffer.alloc(h*(w*4+1));
  for(let y=0;y<h;y++)rows.set(data.subarray(y*w*4,(y+1)*w*4),y*(w*4+1)+1);
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
}
async function fixture(name,poly){
  const url=new URL('./samples/'+name+'.png',import.meta.url);
  if(process.argv.includes('--fixtures')){
    const data=raster(poly);
    if(name==='26-dark-photo-front')for(let i=0;i<data.length;i+=4)data.fill(20,i,i+3);
    if(name==='36-faded-front')for(let i=0;i<data.length;i+=4){if(data[i]===22)data.fill(157,i,i+3)}
    if(name==='34-blur-front'){
      const copy=data.slice();
      for(let y=5;y<h-5;y++)for(let x=5;x<w-5;x++){
        let sum=0;
        for(let dy=-5;dy<=5;dy++)for(let dx=-5;dx<=5;dx++)sum+=copy[((y+dy)*w+x+dx)*4];
        data.fill(Math.round(sum/121),(y*w+x)*4,(y*w+x)*4+3);
      }
    }
    await writeFile(url,png(data));
  }
  const bytes=await readFile(url);
  const decoded=inflateSync(bytes.subarray(41,41+bytes.readUInt32BE(33)));
  const data=Buffer.alloc(w*h*4);
  for(let y=0;y<h;y++)decoded.copy(data,y*w*4,y*(w*4+1)+1,(y+1)*(w*4+1));
  return {width:w,height:h,data};
}
if(process.argv.includes('--fixtures'))await mkdir(new URL('./samples/',import.meta.url),{recursive:true});
for(const [name,front,plan,shape,quads] of cases){
  test(name,async()=>{
    const observations=await Promise.all([fixture(name+'-front',front),fixture(name+'-top',plan)]);
    const analyzed=analyzeViews(observations,[145,145]);
    if(!shape){assert.match(analyzed.error,/歧义|多个轮廓/);return}
    assert.ifError(analyzed.error);
    const [result]=analyzed.candidates;
    assert.equal(result.type,shape);
    if(quads!==null)assert.equal(result.indices.length,quads*6);
    else assert.ok(result.indices.length>=36);
    assert.ok(result.vertices.every(Number.isFinite));
    const height=Math.max(...result.vertices.filter((_,i)=>i%3===1));
    const ratio=paths=>{
      const poly=Array.isArray(paths[0][0])?paths[0]:paths;
      return (Math.max(...poly.map(p=>p[1]))-Math.min(...poly.map(p=>p[1]))+2)/(Math.max(...poly.map(p=>p[0]))-Math.min(...poly.map(p=>p[0]))+2);
    };
    const expected=ratio(front);
    assert.ok(Math.abs(height-expected)<.02);
    const depth=Math.max(...result.vertices.filter((_,i)=>i%3===2));
    assert.ok(Math.abs(depth-ratio(plan))<.02);
  });
}
for(const [name,front,plan,count] of roundCases){
  test(name,async()=>{
    const images=await Promise.all([fixture(name+'-front',front),fixture(name+'-top',plan)]);
    if(count<0){assert.throws(()=>reconstructRound(images,[145,145]),/不符|外边缘/);return}
    const result=reconstructRound(images,[145,145]);
    if(!count){assert.equal(result,null);return}
    assert.equal(result.length,count);
    for(const model of result){
      assert.ok(model.vertices.every(Number.isFinite)&&model.indices.length>=384);
      assert.ok(model.round.radius>0&&model.round.height>0);
      if(model.round.depth){
        const {cx,cz,radius}=model.round;
        assert.ok(Math.min(...model.vertices.filter((_,i)=>i%3===0).map((x,i)=>Math.hypot(x-cx,model.vertices[i*3+2]-cz)))>radius-.0001||model.round.blind);
      }
    }
    if(count===2)assert.notDeepEqual(result[0].vertices,result[1].vertices);
    assert.equal(analyzeViews(images,[145,145]).candidates.length,count);
  });
}
for(const [name,front,plan] of imageRejects){
  test(name,async()=>{
    const images=await Promise.all([fixture(name+'-front',front),fixture(name+'-top',plan)]);
    assert.ok(analyzeViews(images,[145,145]).error);
  });
}
test('empty raster and invalid mesh are rejected',()=>{
  assert.throws(()=>detect({width:w,height:h,data:raster([])}),/过小/);
  assert.throws(()=>validate([],[0,1],[[0,1]],[.01]),/回投影/);
});

test('sloped front with a rear platform explains the internal creases in both drawings',()=>{
  const front=[[[26,125],[74,96],[74,25],[202,25],[202,158],[26,158]],[[74,96],[155,48],[202,48]],[[111,74],[111,158]]];
  const plan=[[[26,30],[202,30],[202,148],[111,148],[26,90]],[[74,30],[74,65],[202,117]],[[155,98],[155,148]]];
  // Open polylines are represented as separate straight segments by the fixture rasterizer.
  const split=paths=>[paths[0],...paths.slice(1).flatMap(p=>p.slice(1).map((end,i)=>[p[i],end]))];
  const result=analyzeVerified([front,plan].map(paths=>({width:w,height:h,data:raster(split(paths))})),[145,145]);
  assert.ifError(result.error);
  assert.equal(result.candidates[0].type,'斜坡与后侧平台组合体');
  assert.ok(result.viewChecks.every(view=>view.observedCoverage>.95));
});

test('solid lines cannot describe the hidden sides of a bore',()=>{
  const plan=[top,circle(110,104,21)];
  const make=paths=>({width:w,height:h,data:raster(paths)});
  const dashed=analyzeVerified([make([rect(),...dash(89,48),...dash(131,48)]),make(plan)],[145,145]);
  assert.equal(dashed.candidates?.length,1);
  const solid=analyzeVerified([make([rect(),[[89,46],[89,133]],[[131,46],[131,133]]]),make(plan)],[145,145]);
  assert.match(solid.error,/遮挡关系不符/);
  assert.equal(solid.candidates,undefined);
});

test('a rear step with a sloped underside uses the hidden lines from both views',()=>{
  const stroke=(a,b)=>{
    const count=Math.max(3,Math.round(Math.hypot(b[0]-a[0],b[1]-a[1])/14));
    const at=t=>a.map((v,i)=>Math.round(v+(b[i]-v)*t));
    return Array.from({length:count},(_,i)=>[at(i/count),at((i+.42)/count)]);
  };
  const front=[[[26,30],[202,30],[202,67],[165,67],[86,142],[26,142]],...stroke([86,31],[86,140]),...stroke([137,31],[137,67]),...stroke([137,67],[165,67])];
  const plan=[[[26,70],[86,70],[86,105],[137,105],[137,44],[202,44],[202,145],[26,145]],...stroke([86,105],[86,145]),...stroke([165,105],[165,145]),...stroke([137,105],[165,105])];
  const result=analyzeVerified([front,plan].map(paths=>({width:w,height:h,data:raster(paths)})),[145,145]);
  assert.ifError(result.error);
  assert.equal(result.candidates[0].type,'斜面与后伸台阶组合体');
  assert.ok(result.candidates[0].repair?.accepted);
  assert.notEqual(result.candidates[0].repair.beforeId,result.candidates[0].repair.afterId);
  const meshCheck=auditMesh(result.candidates[0]);
  assert.equal(meshCheck.closedOrientedTriangles,true,JSON.stringify(meshCheck));
});

test('dashed strokes cannot describe an exposed platform edge',()=>{
  const make=paths=>({width:w,height:h,data:raster(paths)});
  const solid=analyzeVerified([make(cases[3][1]),make(cases[3][2])],[145,145]);
  assert.ok(solid.candidates?.length);
  const broken=x=>[70,91,112,133].map(y=>[[x,y],[x,y+6]]);
  const dashed=analyzeVerified([make(cases[3][1]),make([top,...broken(80),seam(148)])],[145,145]);
  assert.match(dashed.error,/遮挡关系不符/);
  assert.equal(dashed.candidates,undefined);
});
test('enlarged raster does not mistake thick outer borders for inner edges',()=>{
  const source=raster(rect()),width=w*3,height=h*3,data=new Uint8Array(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const index=(Math.floor(y/3)*w+Math.floor(x/3))*4;
    data.set(source.subarray(index,index+4),(y*width+x)*4);
  }
  assert.equal(detect({width,height,data}).transverse.length,0);
});
test('seven orthographic directions',()=>{
  const expected={'等轴测':[1,1,1],'主视':[0,0,1],'俯视':[0,1,0],'左视':[-1,0,0],'右视':[1,0,0],'后视':[0,0,-1],'仰视':[0,-1,0]};
  for(const [name,eye] of Object.entries(directions)){
    const [right,up,out]=cameraBasis(eye);
    assert.deepEqual(out.map(x=>Math.sign(x)||0),expected[name]);
    const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
    assert.ok(Math.abs(dot(right,out))<1e-10&&Math.abs(dot(up,out))<1e-10&&Math.abs(dot(up,right))<1e-10);
  }
  assert.equal(cameraBasis(directions['主视'])[0][0],1);
  assert.equal(cameraBasis(directions['俯视'])[0][0],1);
});
test('split, image quality and STL encoding',async()=>{
  const top=raster(rect()),image={width:w,height:h*2,data:new Uint8Array(w*h*8)};
  image.data.set(top);image.data.set(top,top.length);
  const split=splitViews(image);
  assert.equal(split.axis,1);assert.ok(split.automatic&&Math.abs(split.crops[0].h-.49)<.06);
  assert.equal(estimateTilt({width:w,height:h,data:top}),0);
  const trapezoid={width:w,height:h,data:raster([[40,25],[190,25],[205,151],[25,151]])};
  assert.ok(estimateKeystone(trapezoid)<0);
  assert.match(photoQuality(await fixture('26-dark-photo-front',[])),/暗/);
  const model=new ReconstructionEngine().reconstruct(...[top,top].map(data=>detect({width:w,height:h,data})));
  const stl=await stlBlob(model).arrayBuffer();
  assert.equal(new DataView(stl).getUint32(80,true),12);
  assert.equal(stl.byteLength,684);
});
test('manual alignment changes depth and rejects excessive shift',()=>{
  const view=detect({width:w,height:h,data:raster(rect())});
  const engine=new ReconstructionEngine(),baseline=engine.reconstruct(view,view);
  const aligned=engine.reconstruct(view,view,{scale:1.04,offset:0});
  assert.ok(Math.abs(aligned.profiles[3][0][1]/baseline.profiles[3][0][1]-1.04)<1e-6);
  assert.throws(()=>engine.reconstruct(view,view,{scale:1.06,offset:.03}),/端点偏离/);
});
test('arched bracket recognizes three bore positions and rejects a missing bore',()=>{
  const arc=(cx,cy,r,a,b)=>Array.from({length:33},(_,i)=>{
    const angle=a+(b-a)*i/32;
    return [Math.round(cx+r*Math.cos(angle)),Math.round(cy+r*Math.sin(angle))];
  });
  const head=[...arc(114,81,55,Math.PI,2*Math.PI),[169,122],[59,122]];
  const front=raster([[[26,122],[202,122],[202,145],[26,145]],head,circle(114,81,25)]);
  const outline=[[26,35],[202,35],...arc(178,127,24,0,Math.PI/2),...arc(50,127,24,Math.PI/2,Math.PI)];
  const plan=[outline,[[59,35],[59,72],[169,72],[169,35]],circle(57,109,15),circle(171,109,15)];
  const asBlue=data=>{
    for(let i=0;i<data.length;i+=4)if(data[i]===22){data[i]=55;data[i+1]=110;data[i+2]=155}
    return {width:w,height:h,data};
  };
  const grayscale=analyzeViews([front,raster(plan)].map(data=>({width:w,height:h,data})),[145,145]);
  assert.match(grayscale.candidates?.[0]?.type??grayscale.error,/圆弧耳板支架/);
  const result=analyzeViews([asBlue(front),asBlue(raster(plan))],[145,145]);
  assert.match(result.candidates?.[0]?.type??result.error,/圆弧耳板支架/);
  assert.equal(result.overlays[0].circles.length,1);
  assert.equal(result.overlays[1].circles.length,2);
  assert.ok(result.candidates[0].vertices.every(Number.isFinite));
  const meshCheck=auditMesh(result.candidates[0]);
  assert.equal(meshCheck.closedOrientedTriangles,true,JSON.stringify(meshCheck));
  const model=result.candidates[0];
  const cleanPlan=asBlue(raster(plan));
  const annotatedFront={width:w,height:h,data:new Uint8ClampedArray(front)};
  // A thin chain line is centered on the ear hole. Both intersections with
  // the ring fall inside long strokes.
  for(const [a,b] of [[78,91],[95,97],[101,114],[118,120],[124,141],[145,147]]){
    for(let x=a;x<=b;x++){
      const offset=(81*w+x)*4;
      if(annotatedFront.data[offset]===255)annotatedFront.data.fill(90,offset,offset+3);
    }
  }
  for(const x of [42,72,156,186])for(const [a,b] of [[125,129],[135,140]]){
    for(let y=a;y<=b;y++)for(const dx of [0,1]){
      const offset=(y*w+x+dx)*4;
      annotatedFront.data.fill(65,offset,offset+3);
    }
  }
  const [annotated]=auditProjection(model,[annotatedFront,cleanPlan],result.overlays,{thresholds:[145,145]});
  assert.ok(annotated.centerlines.some(line=>line.excludedPixels>0),JSON.stringify(annotated.centerlines));
  assert.ok(annotated.boreEvidence.every(bore=>bore.tangents.every(line=>line.state==='dashed')),JSON.stringify(annotated.boreEvidence));
  const [plain]=auditProjection(model,[asBlue(front),cleanPlan],result.overlays,{thresholds:[145,145]});
  assert.equal(plain.centerlines.length,0);
  assert.ok(analyzeViews([asBlue(front),asBlue(raster(plan.slice(0,-1)))],[145,145]).error);
});
if(process.argv.includes('--benchmark'))test('fixture benchmark',async()=>{
  const specification=[
    ...cases.map(([id,front,top,type])=>({id,front,top,type,accepted:Boolean(type)})),
    ...roundCases.map(([id,front,top,count])=>({id,front,top,type:count>0?(id.includes('cylinder')?'圆柱':'圆孔块体'):null,accepted:count>0})),
    ...imageRejects.map(([id,front,top])=>({id,front,top,type:null,accepted:false}))
  ];
  const results=[];
  for(const {id,front,top,type,accepted} of specification){
    const images=await Promise.all([fixture(id+'-front',front),fixture(id+'-top',top)]);
    const started=performance.now(),result=analyzeViews(images,[145,145]),ms=performance.now()-started;
    const models=result.candidates??[];
    const match=accepted?models[0]?.type.includes(type):Boolean(result.error);
    assert.ok(match,id+' '+result.error);
    results.push({id,ms,accepted,actual:models.map(model=>model.type),rejection:result.error,projection:models[0]?.projection});
  }
  const n=results.length, accepted=results.filter(result=>result.accepted);
  const rms=accepted.flatMap(result=>result.projection.map(edge=>edge.rms));
  console.log(JSON.stringify({
    samples:n, accepted:accepted.length, rejected:n-accepted.length, matches:n,
    meanMs:results.reduce((sum,r)=>sum+r.ms,0)/n,
    maxMs:Math.max(...results.map(r=>r.ms)),
    meanNormalizedRms:rms.reduce((sum,r)=>sum+r,0)/rms.length,
    peakRssMiB:process.resourceUsage().maxRSS/1024
  }));
});
