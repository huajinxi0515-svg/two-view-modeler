import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {preview} from 'vite';
import {loadKernel} from '../workbench/kernel-node.mjs';
import {verifyStep} from '../workbench/step-projection.mjs';

const require=createRequire(import.meta.url);
const {chromium}=require(process.env.BUNDLED_PLAYWRIGHT??'playwright');
const [photo,browserPath,name='browser',entry]=process.argv.slice(2);
assert.ok(photo&&browserPath,'Supply the original page photograph and browser executable.');
const server=entry?null:await preview({configFile:'vite.config.mjs',preview:{host:'127.0.0.1',port:4191,strictPort:true},
  build:{outDir:'materials/v1-release/dist'}});
const url=entry?pathToFileURL(resolve(entry)).href:'http://127.0.0.1:4191/';
const crossBore=process.env.V2_TEST_CASE==='cross-bore';
const route=crossBore?'cross-bore-photo':'frustum-slot-photo';
const panel=crossBore?'cross-bore':'frustum';
const output=resolve('materials',crossBore?'v2b':'v2a',name);
await mkdir(output,{recursive:true});
let browser;
const evidence=[];
try{
  browser=await chromium.launch({executablePath:browserPath,args:['--enable-unsafe-swiftshader']});
  for(const width of [1440,390]){
    const mobile=width<600;
    const page=await browser.newPage({viewport:{width,height:mobile?844:940},hasTouch:mobile,isMobile:mobile,
      locale:'zh-CN',offline:Boolean(entry)});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    const state=page.locator('#status');
    const screenshot=label=>page.screenshot({path:join(output,width+'-'+label+'.png'),fullPage:true});
    const model=page.locator('#model');
    const layout=()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth);
    const generated=async()=>{
      await page.waitForFunction(()=>['completed','error'].includes(document.querySelector('#status').dataset.stage),null,{timeout:55000});
      assert.equal(await state.getAttribute('data-stage'),'completed',await state.textContent()+' '+await page.locator('#note').textContent());
      assert.equal(await state.getAttribute('data-route'),route);
      await page.locator('#model[data-ready=true]').waitFor();
    };
    const download=async(selector,filename)=>{
      const pending=page.waitForEvent('download');
      await page.locator(selector).click();
      await (await pending).saveAs(join(output,width+'-'+filename));
    };
    try{
      await page.goto(url);
      assert.ok(await layout());
      await page.locator('#sheet-file').setInputFiles(resolve(photo));
      await page.locator('#sheet-status[data-state=ready]').waitFor({timeout:30000});
      await screenshot('detected');
      await page.locator('#v1-next').click();
      const front=page.locator('.region-row[data-role=front]');
      await front.waitFor();
      await page.locator('.region-row[data-role=top]').waitFor();
      const beforeCrop=await front.getAttribute('data-crop');
      if(!mobile){
        await page.locator('#v1-confirmation').check();
        await page.locator('#v1-next').click();
        await generated();
        await screenshot('auto-model');
        await page.locator('.product-steps [data-v1-step="2"]').click();
      }
      await front.getByRole('button',{name:'调整选区'}).click();
      const region=page.locator('#selection-overlay');
      await region.focus();
      await page.keyboard.press('Shift+ArrowRight');
      await screenshot('crop');
      await page.locator('#selection-confirm').click();
      assert.notEqual(await front.getAttribute('data-crop'),beforeCrop);
      await page.locator('#v1-confirmation').check();
      await page.locator('#v1-next').click();
      await generated();
      const statusFor=role=>page.locator('.projected[data-view='+role+'] .view-status').textContent();
      assert.match(await statusFor('front'),/原图核对通过/);
      assert.match(await statusFor('top'),/给定圆线核对通过 · 其余由实体补全/);
      assert.match(await statusFor('left'),/由实体推导/);
      assert.ok(await layout());
      const before=await model.screenshot(),box=await model.boundingBox();
      const x=box.x+box.width/2,y=box.y+box.height/2;
      if(mobile){
        const cdp=await page.context().newCDPSession(page);
        await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
        await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+33,y:y+20}]});
        await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await cdp.detach();
      }else{
        await page.mouse.move(x,y);
        await page.mouse.down();
        await page.mouse.move(x+48,y+27,{steps:5});
        await page.mouse.up();
      }
      assert.notDeepEqual(await model.screenshot(),before);
      const rotated=await model.screenshot();
      await page.getByRole('button',{name:'放大模型'}).click();
      assert.notDeepEqual(await model.screenshot(),rotated);
      await page.locator('#reset').click();
      await screenshot('model');
      await page.locator('.model-frame').screenshot({path:join(output,width+'-model-only.png')});
      await page.locator('.projections').screenshot({path:join(output,width+'-projections.png')});
      await page.locator('#'+panel+'-controls summary').click();
      await download('#'+panel+'-download','observations.json');
      if(!mobile){
        if(crossBore){
          await page.locator('#cross-bore-parameters select[name=direction]').selectOption('x');
          await page.getByRole('button',{name:'应用双孔参数并重新生成'}).click();
        }else{
          const widthInput=page.locator('#frustum-parameters input[name=width]');
          const original=Number(await widthInput.inputValue());
          await widthInput.fill(String(original+5));
          await page.getByRole('button',{name:'应用参数并重新生成'}).click();
        }
        await generated();
        await page.locator('#'+panel+'-controls summary').click();
        assert.match(await page.locator('#candidate-status').textContent(),/手调参数/);
        assert.match(await statusFor('front'),/有差异/);
        await screenshot('manual');
        await page.locator('#'+panel+'-reset').click();
        await generated();
        assert.match(await statusFor('front'),/原图核对通过/);
      }
      await page.locator('#v1-next').click();
      await download('#step','model.step');
      await download('#stl','model.stl');
      await screenshot('export');
      assert.deepEqual(errors,[]);
      const details=JSON.parse(await readFile(join(output,width+'-observations.json'),'utf8'));
      if(crossBore){
        assert.ok(details.observations.front.every(line=>line.originalPixels.length));
        assert.ok(details.observations.top.every(r=>r.originalPixels.length));
        const p=details.parameters;
        assert.equal(p.outerBottom,p.outerTop);
        assert.equal(p.depth,p.height);
        assert.equal(p.direction,'y');
        assert.equal(details.checks.top.matched,3);
        assert.equal(details.front.lines.filter(line=>line.kind==='hidden').length,2);
      }else{
        assert.ok(details.source.front.originalPixels.length);
        assert.ok(details.source.top.every(r=>r.originalPixels.length));
      }
      assert.ok(details.checks.front.passed&&details.checks.top.passed);
      assert.equal(details.checks.top.partial,true);
      assert.ok(details.roundTrip.every(check=>check.passed&&check.tolerance===1e-6));
      evidence.push({width,photo:resolve(photo),cropBefore:beforeCrop,parameters:details.parameters,
        calibration:details.geometryEvidence??details.features,checks:details.checks,roundTrip:details.roundTrip.map(({view,passed})=>({view,passed}))});
    }catch(error){await screenshot('failure');throw error;}
    finally{await page.close();}
  }
  const kernel=await loadKernel();
  for(const row of evidence){
    const file=await readFile(join(output,row.width+'-model.step'));
    const shape=await kernel.importSTEP(new Blob([file]));
    try{
      const replay=await verifyStep(kernel,shape);
      try{
        assert.ok(replay.audit.valid&&replay.audit.solids===1);
        assert.ok(replay.roundTripChecks.every(check=>check.passed));
        assert.ok(replay.projections.top.curves.filter(({geometry})=>geometry==='CIRCLE').length>=3);
        if(crossBore)assert.ok(replay.projections.left.lines.some(line=>line.kind==='hidden'));
        const stl=await readFile(join(output,row.width+'-model.stl'));
        assert.equal(stl.length,84+stl.readUInt32LE(80)*50);
        Object.assign(row,{readback:replay.audit,stepBytes:file.length,stlTriangles:stl.readUInt32LE(80)});
      }finally{replay.readback.delete();}
    }finally{shape.delete();}
    console.log(name,row.width,JSON.stringify({parameters:row.parameters,readback:row.readback}));
  }
  await writeFile(join(output,'results.json'),JSON.stringify(evidence,null,2)+'\n');
}finally{
  await browser?.close();
  if(server)await new Promise(close=>server.httpServer.close(close));
}
