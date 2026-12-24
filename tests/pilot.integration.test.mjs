import {test,before} from 'node:test';
import assert from 'node:assert/strict';
const sim='http://localhost:8788',bridge='http://localhost:8787';
function hidden(html,key){const match=html.match(new RegExp('<input[^>]*name="'+key+'"[^>]*value="([^"]*)"'));assert.ok(match,key);return match[1];}
async function start(query={}){
 const a=await fetch(sim+'/start?'+new URLSearchParams(query),{redirect:'manual'});
 const b=await fetch(a.headers.get('location'),{redirect:'manual'});
 assert.equal(b.status,302);
 const cookie=b.headers.get('set-cookie')?.split(';')[0];assert.match(cookie,/^bridge_oidc_/);
 const html=await (await fetch(b.headers.get('location'))).text();
 const body=new URLSearchParams({state:hidden(html,'state'),id_token:hidden(html,'id_token')});
 const post=(cookieValue=cookie)=>fetch(bridge+'/lti/launch',{method:'POST',body,headers:cookieValue?{Cookie:cookieValue}:{},redirect:'manual'});
 return {post,cookie};
}
before(async()=>{for(let i=0;i<80;i++){try{if((await fetch(sim+'/health')).ok&&(await fetch(bridge+'/health')).ok)return;}catch{}await new Promise(r=>setTimeout(r,250));}throw Error('listeners unavailable');});
test('restricted pilot browser binding, replay and signed target',async()=>{
 const s=await start({user:'pilot-browser',sectionIds:'42,43'});
 const noCookie=await s.post('');assert.equal(noCookie.status,403);assert.ok(noCookie.headers.get('x-bridge-reference'));
 assert.equal((await s.post(s.cookie+'invalid')).status,403);
 const good=await s.post();assert.equal(good.status,303);
 const target=new URL(good.headers.get('location'));assert.match(target.searchParams.get('section'),/^S_/);
 assert.equal((await s.post()).status,403);
 const wrong=await start({bad:'target'});assert.equal((await wrong.post()).status,403);
});
test('signed sections are refreshed without REST and no name/email stored',async()=>{
 const user='pilot-section-user';
 const first=await (await start({user,sectionIds:'42,43'})).post();
 const next=await (await start({user,sectionIds:'43'})).post();
 assert.equal(first.status,303);assert.equal(next.status,303);
 const a=new URL(first.headers.get('location')),b=new URL(next.headers.get('location'));
 assert.notEqual(a.searchParams.get('section'),b.searchParams.get('section'));
 assert.equal(a.searchParams.get('user'),b.searchParams.get('user'));
 const unexpanded=await (await start({user,sectionIds:'$Canvas.course.sectionIds'})).post();
 assert.equal(unexpanded.status,303);assert.equal(new URL(unexpanded.headers.get('location')).searchParams.get('section'),null);
 const ta=await (await start({role:'ta',kind:'dashboard'})).post();assert.equal(ta.status,403);
 const teacher=await (await start({role:'instructor',kind:'dashboard'})).post();assert.equal(teacher.status,200);
 const cookie=teacher.headers.get('set-cookie').split(';')[0];
 const csv=await fetch(bridge+'/instructor/export?course=course-a&deployment=sim-1&type=identities',{headers:{Cookie:cookie}});
 assert.equal(csv.status,200);
 const row=(await csv.text()).split('\r\n').find(x=>x.includes(user));assert.ok(row);assert.doesNotMatch(row,/Simulated|example\.invalid/);
 const denied=await fetch(bridge+'/instructor/arrival?course=course-a&deployment=sim-1',{headers:{Cookie:cookie}});assert.equal(denied.status,403);
});
test('restricted Deep Linking can open with verified instructor',async()=>{
 const teacher=await (await start({role:'instructor',kind:'deep'})).post();
 assert.equal(teacher.status,200);const html=await teacher.text();
 assert.match(html,/Save and return to Canvas/);assert.doesNotMatch(html,/value="global"|value="once_per_student"/);
});
test('teaching assistants, who also carry the Instructor role in Canvas, get no instructor access in the pilot unless the instructor allows it',async()=>{
 for(const kind of ['dashboard','deep'])assert.equal((await (await start({role:'ta',kind,user:'pilot-ta'})).post()).status,403,kind);
 const activity=await (await start({role:'ta',user:'pilot-ta'})).post();
 assert.equal(activity.status,403);assert.match(await activity.text(),/students and instructors only/);
 const studentView=await (await start({role:'testuser',user:'pilot-student-view'})).post();
 assert.equal(studentView.status,303);
 const teacher=await (await start({role:'instructor',kind:'dashboard',user:'pilot-teacher',course:'pilot-ta-course'})).post();
 const Cookie=teacher.headers.get('set-cookie').split(';')[0],at=bridge+'/instructor/settings',where={course:'pilot-ta-course',deployment:'sim-1'};
 const page=await (await fetch(at+'?'+new URLSearchParams(where),{headers:{Cookie}})).text();
 const saved=await fetch(at,{method:'POST',headers:{Cookie,Origin:bridge},body:new URLSearchParams({...where,csrf:hidden(page,'csrf'),assistant_access:'on'})});
 assert.equal(saved.status,200);
 assert.equal((await (await start({role:'ta',kind:'dashboard',user:'pilot-ta',course:'pilot-ta-course'})).post()).status,200);
 assert.equal((await (await start({role:'ta',kind:'dashboard',user:'pilot-ta'})).post()).status,403);
});
test('pilot dashboard offers only the tools the pilot allows',async()=>{
 const teacher=await (await start({role:'instructor',kind:'dashboard'})).post();
 const cookie=teacher.headers.get('set-cookie').split(';')[0];
 const page=await (await fetch(bridge+'/instructor?course=course-a&deployment=sim-1',{headers:{Cookie:cookie}})).text();
 assert.match(page,/Manage student sections/);assert.doesNotMatch(page,/instructor\/(live|arrival)\?/);
});
