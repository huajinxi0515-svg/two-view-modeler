import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {preview} from 'vite';
import {loadKernel} from '../workbench/kernel-node.mjs';

const require=createRequire(import.meta.url);
const {chromium}=require(process.env.BUNDLED_PLAYWRIGHT??'playwright');
const offlineEntry=process.env.V1_TEST_ENTRY;
const external=process.env.V1_TEST_URL;
const server=offlineEntry||external?null:await preview({configFile:'vite.config.mjs',preview:{host:'127.0.0.1',port:4189,strictPort:true},
  build:{outDir:'materials/v1-release/dist'}});
const address=offlineEntry?pathToFileURL(resolve(offlineEntry)).href:external??'http://127.0.0.1:4189/';
const output=resolve('materials/v1-release',offlineEntry?'qa-offline':'qa');
const photo=resolve(process.argv[2]??'samples/benchmark-v1/cases/holdout/4-18/input/question_region_candidate.jpg');
const models=[];
await mkdir(output,{recursive:true});
let browser;
try{
  browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_EXECUTABLE,args:['--enable-unsafe-swiftshader']});
  for(const width of [1440,1024,390,375]){
    const mobile=width<600;
    const page=await browser.newPage({viewport:{width,height:mobile?844:1000},hasTouch:mobile,isMobile:mobile,locale:'zh-CN',
      offline:Boolean(offlineEntry)});
    try{
      const errors=[];
      page.on('pageerror',err=>errors.push(err.message));
      page.on('response',r=>{if(!r.ok())errors.push(r.status()+' '+r.url());});
      const step=i=>page.locator('body[data-v1-step="'+i+'"]');
      const screenshot=(suffix,fullPage=false)=>page.screenshot({path:join(output,width+'-'+suffix+'.png'),fullPage});
      const assertLayout=async()=>{
        const size=await page.evaluate(()=>({body:document.documentElement.scrollWidth,viewport:innerWidth}));
        assert.ok(size.body<=size.viewport,JSON.stringify(size));
      };
      const ready=page.locator('#sheet-status[data-state=ready]');
      await page.goto(address);
      await step(1).waitFor();
      await assertLayout();
      if(width===1440||width===390)await screenshot('upload');
      await page.locator('#sheet-file').setInputFiles(photo);
      await ready.waitFor({timeout:30000});
      await page.locator('#sheet-preview svg rect').first().waitFor();
      assert.equal(await page.locator('#status').getAttribute('data-stage'),'waiting');
      await page.locator('#v1-next').click();
      await step(2).waitFor();
      await assertLayout();
      const front=page.locator('.region-row[data-role=front]');
      const top=page.locator('.region-row[data-role=top]');
      assert.equal(await front.count(),1);
      assert.equal(await top.count(),1);
      await top.locator('select').selectOption('');
      await page.locator('.region-row[data-suggested=top] select').selectOption('top');
      assert.equal(await top.count(),1);
      const original=await front.getAttribute('data-crop');
      await front.getByRole('button',{name:'调整选区'}).click();
      await page.locator('#selection-dialog[open]').waitFor();
      await assertLayout();
      if(mobile){
        const target=page.locator('#selection-overlay .selection-handle[data-handle=se]');
        const b=await target.boundingBox();
        assert.ok(b);
        const client=await page.context().newCDPSession(page);
        const x=b.x+b.width/2,y=b.y+b.height/2;
        await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
        await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+3,y:y+3}]});
        await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await client.detach();
      }else{
        const box=await page.locator('#selection-overlay .selection-handle[data-handle=se]').boundingBox();
        const x=box.x+box.width/2,y=box.y+box.height/2;
        await page.mouse.move(x,y);
        await page.mouse.down();
        await page.mouse.move(x+3,y+3,{steps:4});
        await page.mouse.up();
      }
      await page.locator('#selection-overlay').focus();
      await page.keyboard.press('Shift+ArrowRight');
      if(width===1440)await screenshot('crop');
      await page.locator('#selection-confirm').click();
      await page.waitForFunction(()=>document.querySelector('#status').dataset.stage==='waiting');
      assert.notEqual(await front.getAttribute('data-crop'),original);
      if(width===1440||width===390)await screenshot('classification');
      assert.equal(await page.locator('#v1-next').isEnabled(),false);
      await page.locator('#v1-confirmation').check();
      await page.locator('#v1-next').click();
      await step(3).waitFor();
      await page.waitForFunction(()=>['completed','error'].includes(document.querySelector('#status').dataset.stage),null,{timeout:55000});
      assert.equal(await page.locator('#status').getAttribute('data-stage'),'completed',await page.locator('#status').textContent());
      const model=page.locator('#model[data-ready=true]');
      await model.waitFor();
      await assertLayout();
      const before=await model.screenshot();
      const b=await model.boundingBox();
      if(mobile){
        const client=await page.context().newCDPSession(page);
        const x=b.x+b.width/2,y=b.y+b.height/2;
        await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
        await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+42,y:y+24}]});
        await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await client.detach();
      }else{
        await page.mouse.move(b.x+b.width/2,b.y+b.height/2);
        await page.mouse.down();
        await page.mouse.move(b.x+b.width/2+43,b.y+b.height/2+28,{steps:8});
        await page.mouse.up();
        await page.mouse.wheel(0,-160);
      }
      assert.notDeepEqual(await model.screenshot(),before);
      const beforeZoom=await model.screenshot();
      await page.getByRole('button',{name:'放大模型'}).click();
      assert.notDeepEqual(await model.screenshot(),beforeZoom);
      await page.locator('#reset').click();
      for(const view of ['front','top','left'])
        assert.ok(await page.locator('.projected[data-view='+view+'] polyline').count()>0);
      assert.equal(await page.locator('.projected[data-view=left] .view-status').textContent(),'由实体推导');
      const candidateCount=await page.locator('#candidate option').count();
      if(candidateCount>1){
        await page.locator('#candidate').selectOption('1');
        assert.equal(await page.locator('.projected[data-candidate="1"]').count(),3);
        await page.locator('#candidate').selectOption('0');
      }
      await page.evaluate(()=>window.scrollTo(0,0));
      await screenshot('model',true);
      await page.locator('#v1-next').click();
      await step(4).waitFor();
      await assertLayout();
      for(const format of ['step','stl']){
        const pending=page.waitForEvent('download');
        await page.locator('#'+format).click();
        const file=await pending;
        await file.saveAs(join(output,width+'-model.'+format));
      }
      if(width===1440||width===390)await screenshot('export',true);
      await page.locator('#v1-back').click();
      await step(3).waitFor();
      await page.locator('.product-steps [data-v1-step="2"]').click();
      await step(2).waitFor();
      assert.deepEqual(errors,[]);
      models.push({width,source:photo,original,updated:await front.getAttribute('data-crop'),
        candidates:candidateCount,route:await page.locator('#status').getAttribute('data-route')});
    }finally{await page.close();}
  }
  const kernel=await loadKernel();
  for(const record of models){
    const bytes=await readFile(join(output,record.width+'-model.step'));
    const shape=await kernel.importSTEP(new Blob([bytes]));
    try{
      const audit=kernel.check(shape);
      assert.ok(audit.valid&&audit.solids===1&&audit.volume>0);
      const stl=await readFile(join(output,record.width+'-model.stl'));
      assert.equal(stl.length,84+stl.readUInt32LE(80)*50);
      Object.assign(record,{volume:audit.volume,stepSize:bytes.length,stlSize:stl.length});
    }finally{shape.delete();}
    console.log(JSON.stringify(record));
  }
  await writeFile(join(output,'browser-results.json'),JSON.stringify(models,null,2)+'\n');
}finally{
  await browser?.close();
  if(server)await new Promise(onClose=>server.httpServer.close(onClose));
}
