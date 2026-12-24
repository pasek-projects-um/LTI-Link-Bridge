import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';
const site='http://127.0.0.1:8790';
const engines=[['Chromium',chromium],['WebKit',webkit]];
// Leaves the browser without the launch cookie, so that success can only come from Platform Storage.
// Playwright can't remove a Cookie header from a request, so the cookies themselves are cleared: at the
// platform's authorize step, which every launch passes after the cookie is set and before it is used.
// Returns how many launches carried a storage proof.
const withoutCookies=async context=>{
 const seen={proofs:0};
 context.on('request',request=>{if(request.url().endsWith('/lti/launch')&&new URLSearchParams(request.postData()||'').get('storage_proof'))seen.proofs++;});
 for(const origin of ['http://localhost:8788','http://localhost:8787'])await context.route(origin+'/**',async route=>{await context.clearCookies();await route.continue();});
 return seen;
};
before(async()=>{for(let i=0;i<80;i++){try{if((await fetch(site)).ok&&(await fetch('http://localhost:8787/health')).ok)return;}catch{}await new Promise(r=>setTimeout(r,250));}throw Error('listeners unavailable');});
for(const [name,engine] of engines){
 test(name+' cross-site storage launches without OIDC cookies and supports concurrent launches',async()=>{
  const browser=await engine.launch();try{
   const context=await browser.newContext();
   const seen=await withoutCookies(context);
   const results=await Promise.all(['embed-one','embed-two'].map(async user=>{
    const page=await context.newPage();await page.goto(site+'/?user='+user);
    const frame=page.frameLocator('iframe[name=activity]');
    await frame.getByRole('heading',{name:'External activity opened'}).waitFor({timeout:15000});
    const url=new URL(page.frames().find(f=>f.name()==='activity').url());
    assert.match(url.searchParams.get('user'),/^U_/);assert.match(url.searchParams.get('section'),/^S_/);
    return url.searchParams.get('user');
   }));
   assert.notEqual(results[0],results[1]);assert.equal(seen.proofs,2);
  }finally{await browser.close();}
 });
 test(name+' embedded launch reaches an activity on its own origin, as every real activity is',async()=>{
  const browser=await engine.launch();try{
   const context=await browser.newContext();const seen=await withoutCookies(context);
   const page=await context.newPage();await page.goto(site+'/?link=sim-activity-external&user=embed-external');
   await page.frameLocator('iframe[name=activity]').getByText('Separate-origin destination').waitFor({timeout:15000});
   const url=new URL(page.frames().find(f=>f.name()==='activity').url());
   assert.equal(url.origin,'http://127.0.0.1:8791');assert.match(url.searchParams.get('user'),/^U_/);assert.equal(seen.proofs,1);
  }finally{await browser.close();}
 });
 test(name+' embedded Deep Linking stays in the Canvas frame, and Canvas receives the activity',async()=>{
  const browser=await engine.launch();try{
   const context=await browser.newContext();const seen=await withoutCookies(context);
   const page=await context.newPage();await page.goto(site+'/?kind=deep');
   const frame=page.frameLocator('iframe[name=activity]');
   await frame.getByLabel('Activity name').fill('Embedded browser pilot',{timeout:15000});
   await frame.getByLabel('Destination URL').fill('http://localhost:8788/activity');
   await frame.getByRole('button',{name:'Save and return to Canvas'}).click();
   await frame.getByRole('button',{name:'Return link to Canvas'}).click();
   await frame.getByRole('heading',{name:'Link inserted into simulated Canvas'}).waitFor();
   // What Canvas itself listens for; a separate tab could never deliver it.
   await page.getByText('Canvas received the activity').waitFor();
   assert.equal(context.pages().length,1);assert.equal(seen.proofs,1);
  }finally{await browser.close();}
 });
}
test('storage denial, timeout, wrong response id/key and invalid proof fail closed',async()=>{
 const browser=await chromium.launch();try{
  const context=await browser.newContext();await withoutCookies(context);
  await Promise.all(['deny','timeout','bad-id','bad-key','bad-proof','wrong-source','wrong-origin'].map(async mode=>{
    const page=await context.newPage();await page.goto(site+'/?mode='+mode);
    const frame=page.frameLocator('iframe[name=activity]');
    await frame.getByText(mode==='bad-proof'?'Canvas launch unsuccessful':'Canvas browser storage is unavailable',{exact:false}).first().waitFor({timeout:20000});
    assert.equal(await frame.getByRole('heading',{name:'External activity opened'}).count(),0);
  }));
 }finally{await browser.close();}
});
test('a launch that Canvas opens in a new tab works although it carries a storage target',async()=>{
 const browser=await chromium.launch();try{
  const page=await (await browser.newContext()).newPage();
  await page.goto('http://localhost:8788/start?storage=1&role=instructor&kind=dashboard');
  await page.getByRole('link',{name:'Open course dashboard'}).waitFor({timeout:10000});
 }finally{await browser.close();}
});

test('a captured platform proof cannot be submitted cross-origin or replayed',async()=>{
 const browser=await chromium.launch();try{
  const context=await browser.newContext();await withoutCookies(context);
  const page=await context.newPage();
  let captured;
  await context.route('http://localhost:8787/lti/launch',async route=>{
    const body=route.request().postData();
    if(body&&new URLSearchParams(body).get('storage_proof')){
      captured=body;
      const attack=await fetch('http://localhost:8787/lti/launch',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Origin:'https://untrusted.invalid'},body,redirect:'manual'});
      assert.equal(attack.status,403);
    }
    await route.fallback();
  });
  await page.goto(site+'/?user=embedded-replay');
  await page.frameLocator('iframe[name=activity]').getByRole('heading',{name:'External activity opened'}).waitFor({timeout:15000});
  assert.ok(captured);
  const replay=await fetch('http://localhost:8787/lti/launch',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Origin:'http://localhost:8787'},body:captured,redirect:'manual'});
  assert.equal(replay.status,403);
 }finally{await browser.close();}
});
