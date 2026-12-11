import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import AxeBuilder from '@axe-core/playwright';
const sim='http://localhost:8788';
let browser;
before(async()=>{
 for(let i=0;i<80;i++){
   try{if((await fetch(sim+'/health')).ok&&(await fetch('http://localhost:8787/health')).ok){browser=await chromium.launch({headless:true});return;}}catch{}
   await new Promise(r=>setTimeout(r,250));
 }
 throw Error('local listeners unavailable');
});
after(async()=>{await browser?.close();});
async function scan(page,label){
 const result=await new AxeBuilder({page}).analyze();
 // Preliminary evidence only: report rule IDs and impact, never DOM content.
 console.log('AXE '+label+' '+JSON.stringify(result.violations.map(v=>({id:v.id,impact:v.impact,count:v.nodes.length}))));
}
test('Chromium can launch signed student activity and instructor dashboard',async()=>{
 const context=await browser.newContext({viewport:{width:1000,height:800}});
 try{
  const page=await context.newPage();
  await page.goto(sim+'/start?user=browser-student&sectionIds=42');
  await page.getByRole('heading',{name:'External activity opened'}).waitFor();
  const location=new URL(page.url());assert.match(location.searchParams.get('user'),/^U_/);assert.match(location.searchParams.get('section'),/^S_/);
  assert.ok(!location.search.includes('browser-student'));
  await page.goto(sim+'/start?role=instructor&kind=dashboard');
  const open=page.getByRole('link',{name:'Open course dashboard'});
  await open.waitFor();await open.focus();assert.equal(await open.evaluate(el=>el===document.activeElement),true);
  const [dashboard]=await Promise.all([page.waitForEvent('popup'),open.press('Enter')]);
  await dashboard.getByRole('heading',{name:'Course dashboard'}).waitFor();
  await scan(dashboard,'dashboard');
  await dashboard.setViewportSize({width:390,height:844});
  await dashboard.getByRole('heading',{name:'Course dashboard'}).waitFor();
 }finally{await context.close();}
});
test('Chromium instructor can complete Deep Linking and return to simulator',async()=>{
 const context=await browser.newContext();
 try{
  const page=await context.newPage();
  await page.goto(sim+'/start?role=instructor&kind=deep');
  const [builder]=await Promise.all([page.waitForEvent('popup'),page.getByRole('link',{name:'Create link'}).click()]);
  await builder.getByRole('heading',{name:'Create external activity link'}).waitFor();
  await scan(builder,'builder');
  await builder.getByLabel('Activity name').fill('Browser pilot activity');
  await builder.getByLabel('Destination URL').fill(sim+'/activity');
  const [saveResponse]=await Promise.all([builder.waitForResponse(res=>res.request().method()==='POST'&&new URL(res.url()).pathname==='/instructor/create'),builder.getByRole('button',{name:'Save and return to Canvas'}).click()]);
  assert.equal(saveResponse.status(),200,'Builder returned '+saveResponse.status()+': '+(await builder.locator('body').innerText()).slice(0,300));
  await builder.getByRole('heading',{name:'Return to Canvas'}).waitFor({timeout:5000});
  await builder.getByRole('button',{name:'Return link to Canvas'}).click();
  await builder.getByRole('heading',{name:'Link inserted into simulated Canvas'}).waitFor();
 }finally{await context.close();}
});
