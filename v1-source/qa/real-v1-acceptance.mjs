import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,readFile,writeFile,access} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {preview} from 'vite';
import {loadKernel} from '../workbench/kernel-node.mjs';

const suite=JSON.parse(await readFile(process.argv[2],'utf8'));
const out=resolve(process.argv[3]??'materials/v1-release/real-acceptance');
const {chromium}=createRequire(import.meta.url)(process.env.BUNDLED_PLAYWRIGHT??'playwright');
const base='/two-view-modeler/v1/';
const port=4196;
const server=await preview({configFile:false,base,preview:{host:'127.0.0.1',port,strictPort:true},
  build:{outDir:'materials/v1-release/dist'}});
const kernel=await loadKernel();
const results=[];
await mkdir(out,{recursive:true});
let browser;
try{
  browser=await chromium.launch({executablePath:process.env.TEST_BROWSER_EXECUTABLE,args:['--enable-unsafe-swiftshader']});
  for(const {id,kind,source,sheet,files,projection,regions={},suggested=[],threshold,lateUpload=false} of suite){
    const inputs=sheet?[sheet]:Object.values(files);
    const row={id,kind,source,inputs,errors:[],candidates:[]};
    results.push(row);
    if(!(await Promise.all(inputs.map(path=>access(path).then(()=>true,()=>false)))).every(Boolean)){
      row.stage='sample-unavailable';
      continue;
    }
    const page=await browser.newPage({viewport:{width:1440,height:990},acceptDownloads:true});
    try{
      const $=selector=>page.locator(selector);
      page.on('pageerror',error=>row.errors.push(error.message));
      page.on('response',response=>{if(!response.ok())row.errors.push(response.status()+' '+response.url());});
      await page.goto('http://127.0.0.1:'+port+base);
      if(sheet){
        if(projection)await $('#projection-rule').selectOption(projection);
        await $('#sheet-file').setInputFiles(sheet);
        await page.waitForFunction(()=>['ready','error'].includes(document.querySelector('#sheet-status').dataset.state));
        row.detection=await $('#sheet-status').textContent();
        row.automatic=await $('.region-row').evaluateAll(items=>items.map(item=>({...item.dataset})));
        if(await $('#v1-next').isEnabled()){
          await $('#v1-next').click();
          for(const [role,id] of Object.entries(regions))await $('.region-row').nth(id-1).locator('select').selectOption(role);
          for(const role of suggested)await $('.region-row[data-suggested='+role+'] select').selectOption(role);
        }
      }else{
        await $('#v1-separate').click();
        for(const [index,[role,file]] of Object.entries(files).entries()){
          if(lateUpload&&index===1){
            await $('#v1-next').click();
            assert.equal(await $('#v1-confirmation').isDisabled(),true);
            await $('#'+role+'-file').waitFor({state:'visible'});
          }
          await $('#'+role+'-file').setInputFiles(file);
          await $('.photo[data-view='+role+'] .upload-placeholder').waitFor({state:'hidden'});
        }
        if(!lateUpload)await $('#v1-next').click();
        row.lateUploadChecked=lateUpload;
      }
      row.assigned=await $('.photo').evaluateAll(items=>items.filter(item=>item.querySelector('.upload-placeholder').hidden)
        .map(item=>({role:item.dataset.view,description:item.querySelector('.source-caption').textContent})));
      if(threshold)await $('#threshold').fill(String(threshold));
      if(!(await $('#v1-confirmation').isEnabled())){
        row.stage='classification-unconfirmed';
      }else{
        await $('#v1-confirmation').check();
        await $('#v1-next').click();
        await page.waitForFunction(()=>['completed','error'].includes(document.querySelector('#status').dataset.stage),null,{timeout:55000});
        row.stage=await $('#status').getAttribute('data-stage');
        row.route=await $('#status').getAttribute('data-route');
        row.status=await $('#status').textContent();
        row.note=await $('#note').textContent();
        row.roundEvidence=await $('#round-audit pre').textContent();
        if(row.stage==='completed'){
          await $('#v1-next').click();
          const options=await $('#candidate option').allTextContents();
          for(const [index,label] of options.entries()){
            await $('#candidate').selectOption(String(index));
            const views=await $('.projected').evaluateAll(items=>Object.fromEntries(items.map(item=>[item.dataset.view,
              {status:item.querySelector('.view-status').textContent,lines:item.querySelectorAll('polyline').length}])));
            const candidate={label,views,step:false};
            row.candidates.push(candidate);
            const button=$('#step');
            if(!(await button.isEnabled()))continue;
            const pending=page.waitForEvent('download');
            await button.click();
            const file=join(out,id+'-'+(index+1)+'.step');
            await (await pending).saveAs(file);
            const shape=await kernel.importSTEP(new Blob([await readFile(file)]));
            try{
              const audit=kernel.check(shape);
              candidate.step=audit.valid&&audit.solids===1&&audit.volume>0;
              candidate.audit=audit;
            }finally{shape.delete();}
          }
          await $('#candidate').selectOption('0');
        }
      }
      await page.screenshot({path:join(out,id+'.png'),fullPage:true});
    }catch(error){row.error=error.message;}finally{await page.close();}
    console.log(JSON.stringify({id,stage:row.stage,route:row.route,status:row.status,exact:row.candidates.filter(c=>c.step).length}));
    await writeFile(join(out,'results.json'),JSON.stringify(results,null,2)+'\n');
  }
  assert.ok(results.every(result=>!result.error&&!result.errors.length),'Unexpected browser or test error');
}finally{
  await browser?.close();
  await new Promise(done=>server.httpServer.close(done));
}
