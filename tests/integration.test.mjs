import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const sim = 'http://localhost:8788';
const bridge = 'http://localhost:8787';
function decodeHtml(text) { return text.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'"); }
function hidden(html, key) {
  const match = html.match(new RegExp('<input[^>]*name="' + key + '"[^>]*value="([^"]*)"'));
  if (!match) throw new Error('Missing hidden input ' + key);
  return decodeHtml(match[1]);
}
async function launch(query, opts = {}) {
  const first = await fetch(sim + '/start?' + new URLSearchParams(query), { redirect: 'manual' });
  assert.equal(first.status, 302);
  const second = await fetch(first.headers.get('location'), { redirect: 'manual' });
  assert.equal(second.status, 302);
  const authorize = await fetch(second.headers.get('location'));
  assert.equal(authorize.status, 200);
  const html = await authorize.text();
  const token = hidden(html, 'id_token');
  const state = opts.stateOverride || hidden(html, 'state');
  const post = await fetch(bridge + '/lti/launch', { method: 'POST', body: new URLSearchParams({ state, id_token: token }), redirect: 'manual' });
  if (post.status !== 303 && !query.bad && query.kind !== 'dashboard' && query.kind !== 'deep') console.error('LAUNCH RESPONSE', post.status, (await post.clone().text()).slice(0,500));
  if (post.status !== 200 && !query.bad && (query.kind === 'dashboard' || query.kind === 'deep')) console.error('INSTRUCTOR RESPONSE', post.status, (await post.clone().text()).slice(0,500));
  return { post, token, state, html };
}
before(async () => {
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      const [a, b] = await Promise.all([fetch(sim + '/health'), fetch(bridge + '/health')]);
      if (a.ok && b.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('Simulator and Worker not running');
});
test('every distinct launch redirects and receives its own recorded UUID', async () => {
  const a = await launch({ role: 'student', user: 'student-1', link: 'sim-activity-a' });
  const b = await launch({ role: 'student', user: 'student-1', link: 'sim-activity-a' });
  assert.equal(a.post.status, 303);
  assert.equal(b.post.status, 303);
  const ua = new URL(a.post.headers.get('location')), ub = new URL(b.post.headers.get('location'));
  assert.equal(ua.searchParams.get('keep'), 'yes');
  assert.equal(ua.hash, '#test');
  assert.match(ua.searchParams.get('user'), /^U_[A-Za-z0-9_-]+$/);
  assert.match(ua.searchParams.get('course'), /^C_[A-Za-z0-9_-]+$/);
  assert.match(ua.searchParams.get('section'), /^S_[A-Za-z0-9_-]+$/);
  assert.equal(ua.searchParams.get('user'), ub.searchParams.get('user'));
  assert.notEqual(ua.searchParams.get('launch'), ub.searchParams.get('launch'));
  assert.equal(ua.searchParams.get('course'), ub.searchParams.get('course'));
  assert.ok(!ua.search.includes('student-1'));
});
test('Canvas framing policy is restricted to explicit simulator origin, not all HTTPS sites',async()=>{
  const home=await fetch(bridge+'/');
  assert.equal(home.status,200);
  const policy=home.headers.get('content-security-policy')||'';
  assert.match(policy,/frame-ancestors http:\/\/localhost:8788/);
  assert.match(policy,/form-action 'self' http:\/\/localhost:8788/);
  assert.doesNotMatch(policy,/frame-ancestors https:/);
  assert.doesNotMatch(policy,/form-action 'self' https:/);
});
test('durable outbound query evidence matches the exact redirected query, including duplicates',async()=>{
  const item=await launch({user:'evidence-student-1',link:'sim-activity-a'});
  assert.equal(item.post.status,303);
  const destination=new URL(item.post.headers.get('location'));
  const id=destination.searchParams.get('launch');
  const teacher=await launch({role:'instructor',kind:'dashboard',user:'teacher-1'});
  const cookie=teacher.post.headers.get('set-cookie').split(';')[0];
  const exported=await fetch(bridge+'/instructor/export?course=course-a&deployment=sim-1&type=launches',{
    headers:{Cookie:cookie}
  });
  assert.equal(exported.status,200);
  const text=await exported.text();
  assert.match(text,/outbound_query_json/);
  const row=text.split('\r\n').find(x=>x.includes(id));
  assert.ok(row,'Expected launch must exist in the export');
  const expected=JSON.stringify([...destination.searchParams.entries()]);
  // CSV doubles quotes around embedded JSON strings.
  assert.ok(row.includes(expected.replaceAll('"','""')),'Exact outgoing query pairs must be durable');
  assert.ok(row.includes('"issued"'));
});
test('course and activity scopes differ and missing identity is allowed', async () => {
  const a = await launch({ user: 'student-1', link: 'sim-activity-a', missing: 'identity' });
  const b = await launch({ user: 'student-1', link: 'sim-activity-b' });
  const c = await launch({ user: 'student-1', link: 'sim-activity-c', course: 'course-b' });
  for (const result of [a,b,c]) assert.equal(result.post.status,303);
  const codes=[a,b,c].map(x=>new URL(x.post.headers.get('location')).searchParams.get('user'));
  assert.equal(new Set(codes).size,3);
});
test('invalid signature, issuer, audience, deployment and expiry are rejected', async t => {
  for (const bad of ['signature','issuer','audience','deployment','expired','target']) {
    await t.test(bad, async () => {
      const {post} = await launch({ bad });
      assert.equal(post.status,403);
      assert.equal(post.headers.get('location'),null);
    });
  }
});
test('same OIDC token/state cannot be replayed', async () => {
  const r=await launch({ user:'student-2' });
  assert.equal(r.post.status,303);
  const repeat=await fetch(bridge+'/lti/launch',{method:'POST',body:new URLSearchParams({state:r.state,id_token:r.token}),redirect:'manual'});
  assert.equal(repeat.status,403);
});
test('verified instructor sees history but student cannot retrieve protected CSV', async () => {
  const teacher=await launch({role:'instructor',kind:'dashboard',user:'teacher-1'});
  assert.equal(teacher.post.status,200);
  const cookie=teacher.post.headers.get('set-cookie').split(';')[0];
  const dashboard=await fetch(bridge+'/instructor?course=course-a&deployment=sim-1',{headers:{Cookie:cookie}});
  assert.equal(dashboard.status,200);
  const body=await dashboard.text();
  assert.match(body,/Course dashboard/);
  assert.match(body,/Simulation Activity A/);
  assert.match(body,/Launches by day/);
  assert.match(body,/Activity summary/);
  assert.match(body,/Student summary/);
  assert.match(body,/data-local-timezone/);
  assert.match(body,/<time datetime=/);
  const localization=await fetch(bridge+'/static/dashboard.js');
  assert.equal(localization.status,200);
  assert.match(await localization.text(),/Intl.DateTimeFormat/);
  const exports=await fetch(bridge+'/instructor/export?course=course-a&deployment=sim-1&type=launches',{headers:{Cookie:cookie}});
  assert.equal(exports.status,200);
  const csv=await exports.text();
  assert.match(csv,/event_time/);
  assert.ok(csv.split('\r\n').length>3);
  const mapping=await fetch(bridge+'/instructor/export?course=course-a&deployment=sim-1&type=identities',{headers:{Cookie:cookie}});
  assert.equal(mapping.status,200);
  assert.match(await mapping.text(),/student-1/);
  const wrongCourse=await fetch(bridge+'/instructor?course=course-b&deployment=sim-1',{headers:{Cookie:cookie}});
  assert.equal(wrongCourse.status,403);
  const unauth=await fetch(bridge+'/instructor/export?course=course-a&deployment=sim-1&type=identities');
  assert.equal(unauth.status,403);
});
/** Deep Linking as Canvas does it: the builder is the launch response itself. */
async function openBuilder(query={}) {
  const initiated=await launch({role:'instructor',kind:'deep',user:'teacher-1',...query});
  assert.equal(initiated.post.status,200);
  const html=await initiated.post.text();
  assert.match(html,/Save and return to Canvas/);
  const challenge=hidden(html,'deep_challenge');
  // No cookie: Canvas shows this page in a frame, where the browser may keep none.
  const save=fields=>fetch(bridge+'/instructor/create',{method:'POST',headers:{Origin:bridge},body:new URLSearchParams({deep_challenge:challenge,...fields})});
  return {html,challenge,save,response:initiated.post};
}
const dashboardCookie=(user='teacher-1',course='course-a')=>dashboardCookieAs('instructor',user,course);
async function dashboardCookieAs(role,user,course) {
  const teacher=await launch({role,kind:'dashboard',user,course});
  assert.equal(teacher.post.status,200);
  return teacher.post.headers.get('set-cookie').split(';')[0];
}
test('Deep Linking builds, saves and returns a signed link without a cookie or a second tab', async () => {
  const {html,save,response}=await openBuilder();
  assert.equal(response.headers.get('set-cookie'),null);
  assert.doesNotMatch(html,/target="_blank"/);
  assert.doesNotMatch(html,/\/return/,'Canvas return address must not travel through the browser form');
  const created=await save({title:'Created by integration test',destination:sim+'/activity?preexisting=ok',
    scope:'course',user:'on',course_code:'on',link:'on',launch:'on'});
  assert.equal(created.status,200);
  const formHtml=await created.text();
  assert.equal(decodeHtml(formHtml.match(/id="return" method="post" action="([^"]+)"/)[1]),sim+'/return');
  const returned=await fetch(sim+'/return',{method:'POST',body:new URLSearchParams({JWT:hidden(formHtml,'JWT')})});
  assert.equal(returned.status,200);
  const items=await (await fetch(sim+'/links')).json();
  const createdLink=items['course-a'].at(-1).link;
  const student=await launch({user:'student-1',link:createdLink});
  assert.equal(student.post.status,303);
  const location=new URL(student.post.headers.get('location'));
  assert.equal(location.searchParams.get('preexisting'),'ok');
  assert.equal(location.searchParams.get('link'),createdLink);
});

test('instructor can manage multiple section memberships for observed students', async () => {
  const first=await launch({user:'student-99',link:'sim-activity-a'});
  assert.equal(first.post.status,303);
  assert.equal(new URL(first.post.headers.get('location')).searchParams.get('section'),null);
  const teacher=await launch({role:'instructor',kind:'dashboard',user:'teacher-1'});
  assert.equal(teacher.post.status,200);
  const cookie=teacher.post.headers.get('set-cookie').split(';')[0];
  const uri=bridge+'/instructor/sections?course=course-a&deployment=sim-1';
  const screen=await fetch(uri,{headers:{Cookie:cookie}});
  assert.equal(screen.status,200);
  const page=await screen.text();
  assert.match(page,/student-99/);
  const form={course:'course-a',deployment:'sim-1',csrf:hidden(page,'csrf'),user_id:'student-99',section_id:'section-99',action:'add'};
  const save=await fetch(bridge+'/instructor/sections',{method:'POST',redirect:'manual',headers:{Cookie:cookie,Origin:bridge},body:new URLSearchParams(form)});
  assert.equal(save.status,303);
  form.section_id='section-88';
  const extra=await fetch(bridge+'/instructor/sections',{method:'POST',redirect:'manual',headers:{Cookie:cookie,Origin:bridge},body:new URLSearchParams(form)});
  assert.equal(extra.status,303);
  const second=await launch({user:'student-99',link:'sim-activity-a'});
  assert.equal(second.post.status,303);
  assert.match(new URL(second.post.headers.get('location')).searchParams.get('section'),/^S_/);
  const roster=await (await fetch(uri,{headers:{Cookie:cookie}})).text();
  assert.match(roster,/section-88 \[instructor\].*section-99 \[instructor\]|section-99 \[instructor\].*section-88 \[instructor\]/);
  const student=await fetch(uri);
  assert.equal(student.status,403);
  const incorrect=await fetch(bridge+'/instructor/sections',{method:'POST',redirect:'manual',headers:{Cookie:cookie,Origin:bridge},body:new URLSearchParams({...form, user_id:'student-not-seen'})});
  assert.equal(incorrect.status,400);
  const exportData=await fetch(bridge+'/instructor/export?course=course-a&deployment=sim-1&type=identities',{headers:{Cookie:cookie}});
  assert.equal(exportData.status,200);
  assert.match(await exportData.text(),/section-88/);
});

test('known resource placement resolves even if the optional custom claim is absent', async () => {
  const seeded=await launch({user:'student-1',link:'sim-activity-a'});
  assert.equal(seeded.post.status,303);
  const fallback=await launch({user:'student-1',link:'sim-activity-a',missing:'custom'});
  assert.equal(fallback.post.status,303);
  const target=new URL(fallback.post.headers.get('location'));
  assert.equal(target.searchParams.get('link'),'sim-activity-a');
});

test('Deep Linking refuses platform-signed callback to an unregistered origin',async()=>{
  const attempt=await launch({role:'instructor',kind:'deep',user:'teacher-1',bad:'return'});
  assert.equal(attempt.post.status,403);
  assert.equal(attempt.post.headers.get('set-cookie'),null);
  assert.equal(attempt.post.headers.get('location'),null);
});
test('a builder form cannot choose its course, return address or signed data',async()=>{
  const {save}=await openBuilder();
  const created=await save({title:'Tampered fields',destination:sim+'/activity',user:'on',
    return:'https://attacker.invalid/steal',data:'forged',course:'course-b',deployment:'sim-2'});
  assert.equal(created.status,200);
  const html=await created.text();
  assert.doesNotMatch(html,/attacker/);
  const claims=JSON.parse(Buffer.from(hidden(html,'JWT').split('.')[1],'base64url'));
  assert.notEqual(claims['https://purl.imsglobal.org/spec/lti-dl/claim/data'],'forged');
  assert.equal(claims['https://purl.imsglobal.org/spec/lti/claim/deployment_id'],'sim-deployment');
  const id=claims['https://purl.imsglobal.org/spec/lti-dl/claim/content_items'][0].custom.bridge_link_id;
  assert.equal((await launch({user:'student-1',link:id})).post.status,303);
  assert.equal((await launch({user:'student-1',link:id,course:'course-b',bad:''})).post.status,403);
  const guess=await fetch(bridge+'/instructor/create',{method:'POST',headers:{Origin:bridge},body:new URLSearchParams({deep_challenge:'A'.repeat(43),title:'x',destination:sim+'/activity'})});
  assert.equal(guess.status,403);
  const foreign=await fetch(bridge+'/instructor/create',{method:'POST',headers:{Origin:'https://attacker.invalid'},body:new URLSearchParams({title:'x'})});
  assert.equal(foreign.status,403);
});

test('optional destination-side arrivals require per-link credentials and resist replay',async()=>{
  const student=await launch({user:'student-arrival',link:'sim-activity-a'});
  assert.equal(student.post.status,303);
  const destination=new URL(student.post.headers.get('location'));
  const launchId=destination.searchParams.get('launch');
  const teacher=await launch({role:'instructor',kind:'dashboard',user:'teacher-1'});
  assert.equal(teacher.post.status,200);
  const cookie=teacher.post.headers.get('set-cookie').split(';')[0];
  const settingsUrl=bridge+'/instructor/arrival?course=course-a&deployment=sim-1';
  const settings=await fetch(settingsUrl,{headers:{Cookie:cookie}});
  assert.equal(settings.status,200);
  const settingsHtml=await settings.text();
  assert.match(settingsHtml,/Destination arrival callbacks/);
  assert.doesNotMatch(settingsHtml,/id="callback-token"/);
  const form={course:'course-a',deployment:'sim-1',csrf:hidden(settingsHtml,'csrf'),link_id:'sim-activity-a',action:'rotate'};
  const created=await fetch(bridge+'/instructor/arrival',{method:'POST',headers:{Cookie:cookie,Origin:bridge},body:new URLSearchParams(form)});
  assert.equal(created.status,200);
  const credentialHtml=await created.text();
  const token=credentialHtml.match(/id="callback-token">([^<]+)/)?.[1];
  assert.match(token,/^[A-Za-z0-9_-]{43}$/);
  assert.ok(!credentialHtml.includes('student-arrival'));
  const event={link:'sim-activity-a',launch:launchId,event:'opened',nonce:crypto.randomUUID(),observed_at:new Date().toISOString()};
  const send=(key,body)=>fetch(bridge+'/api/arrival',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await send('a'.repeat(43),event)).status,401);
  const valid=await send(token,event);
  assert.equal(valid.status,201);
  assert.equal((await valid.json()).recorded,true);
  assert.equal((await send(token,event)).status,409);
  assert.equal((await send(token,{...event,link:'sim-activity-b',nonce:crypto.randomUUID()})).status,401);
  assert.equal((await send(token,{...event,launch:crypto.randomUUID(),nonce:crypto.randomUUID()})).status,403);
  assert.equal((await send(token,{...event,nonce:crypto.randomUUID(),observed_at:'2020-01-01T00:00:00Z'})).status,400);
  const dash=await fetch(bridge+'/instructor?course=course-a&deployment=sim-1',{headers:{Cookie:cookie}});
  assert.equal(dash.status,200);
  const dashHtml=await dash.text();
  assert.match(dashHtml,/reported arrivals/);
  assert.match(dashHtml,/Destination opened \(UTC\)/);
  const csv=await fetch(bridge+'/instructor/export?course=course-a&deployment=sim-1&type=launches',{headers:{Cookie:cookie}});
  assert.equal(csv.status,200);
  const text=await csv.text();
  assert.match(text,/destination_opened_at/);
  const line=text.split('\r\n').find(row=>row.includes(launchId));
  assert.ok(line);
  assert.ok(line.split(',').at(-1).replaceAll('"','').trim().startsWith('20'));
  const newKey=await fetch(bridge+'/instructor/arrival',{method:'POST',headers:{Cookie:cookie,Origin:bridge},body:new URLSearchParams(form)});
  assert.equal(newKey.status,200);
  const replacement=(await newKey.text()).match(/id="callback-token">([^<]+)/)?.[1];
  assert.notEqual(replacement,token);
  assert.equal((await send(token,{...event,nonce:crypto.randomUUID()})).status,401);
  assert.equal((await send(replacement,{...event,event:'finished',nonce:crypto.randomUUID(),observed_at:new Date().toISOString()})).status,201);
  assert.equal((await fetch(settingsUrl)).status,403);
});

test('only exact recognized LTI instructor roles grant course dashboard access',async()=>{
  const spoof=await launch({role:'spoof',kind:'dashboard',user:'role-spoof'});
  assert.equal(spoof.post.status,403);
  const assistant=await launch({role:'ta',kind:'dashboard',user:'ta-1',bad:''});
  assert.equal(assistant.post.status,403);
  assert.match(await assistant.post.text(),/after the course instructor allows it/);
});
test('concurrent genuine student launches yield distinct durable events',async()=>{
  const launches=await Promise.all(Array.from({length:12},(_,i)=>launch({user:'concurrent-'+i,link:'sim-activity-a'})));
  for(const result of launches)assert.equal(result.post.status,303);
  const uuids=launches.map(x=>new URL(x.post.headers.get('location')).searchParams.get('launch'));
  assert.equal(new Set(uuids).size,12);
  const instructor=await launch({role:'instructor',kind:'dashboard',user:'teacher-1'});
  const cookie=instructor.post.headers.get('set-cookie').split(';')[0];
  const history=await fetch(bridge+'/instructor/export?course=course-a&deployment=sim-1&type=launches',{headers:{Cookie:cookie}});
  assert.equal(history.status,200);
  const csv=await history.text();
  for(const launchId of uuids)assert.ok(csv.includes(launchId),'Missing durable launch '+launchId);
});
test('new courses use the explicitly active HMAC version; existing courses stay pinned',async()=>{
  const {save}=await openBuilder({user:'teacher-c',course:'course-c'});
  const cookie=await dashboardCookie('teacher-c','course-c');
  const created=await save({title:'V2 Test Activity',destination:sim+'/activity',scope:'course',user:'on',course_code:'on',link:'on',launch:'on'});
  assert.equal(created.status,200);
  const jwt=hidden(await created.text(),'JWT');
  const finish=await fetch(sim+'/return',{method:'POST',body:new URLSearchParams({JWT:jwt})});
  assert.equal(finish.status,200);
  const placements=await (await fetch(sim+'/links')).json();
  const link=placements['course-c'].at(-1).link;
  const student=await launch({role:'student',course:'course-c',user:'student-1',link});
  assert.equal(student.post.status,303);
  const mapping=await fetch(bridge+'/instructor/export?course=course-c&deployment=sim-1&type=identities',{headers:{Cookie:cookie}});
  assert.equal(mapping.status,200);
  const mappingCsv=await mapping.text();
  assert.ok(mappingCsv.includes('"v2"'),'New course should use active v2');
  const oldInstructor=await launch({role:'instructor',kind:'dashboard',user:'teacher-1',course:'course-a'});
  const oldCookie=oldInstructor.post.headers.get('set-cookie').split(';')[0];
  const oldMapping=await fetch(bridge+'/instructor/export?course=course-a&deployment=sim-1&type=identities',{headers:{Cookie:oldCookie}});
  assert.equal(oldMapping.status,200);
  assert.ok((await oldMapping.text()).includes('"v1"'),'Preexisting links must remain on v1');
});

test('scheduled retention removes aged activity and mapping records while preserving current students',async()=>{
  const teacher=await launch({role:'instructor',kind:'dashboard',user:'teacher-1'});
  assert.equal(teacher.post.status,200);
  const cookie=teacher.post.headers.get('set-cookie').split(';')[0];
  const historyUrl=bridge+'/instructor/export?course=course-a&deployment=sim-1&type=launches';
  const identitiesUrl=bridge+'/instructor/export?course=course-a&deployment=sim-1&type=identities';
  const beforeLaunches=await (await fetch(historyUrl,{headers:{Cookie:cookie}})).text();
  const beforeIdentities=await (await fetch(identitiesUrl,{headers:{Cookie:cookie}})).text();
  assert.match(beforeLaunches,/00000000-0000-4000-8000-000000000101/);
  assert.match(beforeIdentities,/old-student/);
  assert.match(beforeLaunches,/student|course-a/);
  const cron=await fetch(bridge+'/cdn-cgi/local/scheduled?cron=0+5+*+*+*');
  assert.equal(cron.status,200,'Local Wrangler scheduled invocation failed');
  const afterLaunches=await (await fetch(historyUrl,{headers:{Cookie:cookie}})).text();
  const afterIdentities=await (await fetch(identitiesUrl,{headers:{Cookie:cookie}})).text();
  assert.doesNotMatch(afterLaunches,/00000000-0000-4000-8000-000000000101/);
  assert.doesNotMatch(afterIdentities,/old-student/);
  assert.match(afterLaunches,/sim-activity-a/);
  assert.match(afterIdentities,/student-1/);
  assert.equal((await fetch(bridge+'/health')).status,200);
});

test('retention still preserves active launch history and the Worker remains healthy',async()=>{
  const item=await launch({user:'retention-live-user',link:'sim-activity-a'});
  assert.equal(item.post.status,303);
  const cron=await fetch(bridge+'/cdn-cgi/local/scheduled?cron=0+5+*+*+*');
  assert.equal(cron.status,200);
  const teacher=await launch({role:'instructor',kind:'dashboard',user:'teacher-1'});
  const cookie=teacher.post.headers.get('set-cookie').split(';')[0];
  const csv=await fetch(bridge+'/instructor/export?course=course-a&deployment=sim-1&type=launches',{
    headers:{Cookie:cookie}
  });
  assert.equal(csv.status,200);
  assert.ok((await csv.text()).includes(new URL(item.post.headers.get('location')).searchParams.get('launch')));
});
test('Canvas enrollment API resolves verified student sections, sorts multiple memberships, and excludes unrelated enrollments',async()=>{
  const single=await launch({user:'api-1',link:'sim-activity-a'});
  assert.equal(single.post.status,303);
  const first=new URL(single.post.headers.get('location')).searchParams.get('section');
  assert.match(first,/^S_[A-Za-z0-9_-]+$/);
  const multi=await launch({user:'api-multi',link:'sim-activity-a'});
  assert.equal(multi.post.status,303);
  const multiSection=new URL(multi.post.headers.get('location')).searchParams.get('section');
  assert.match(multiSection,/^S_[A-Za-z0-9_-]+$/);
  const teacher=await launch({role:'instructor',kind:'dashboard',user:'teacher-1'});
  const cookie=teacher.post.headers.get('set-cookie').split(';')[0];
  const sections=await fetch(bridge+'/instructor/sections?course=course-a&deployment=sim-1',{headers:{Cookie:cookie}});
  assert.equal(sections.status,200);
  const html=await sections.text();
  assert.match(html,/api-1/);
  assert.match(html,/section-api/);
  assert.match(html,/section-api \[canvas\]/);
  assert.match(html,/Canvas API origin configured/);
  assert.match(html,/api-multi/);
  assert.match(html,/section-a/);
  assert.match(html,/section-z/);
  assert.doesNotMatch(html,/unrelated-section/);
  const again=await launch({user:'api-multi',link:'sim-activity-a'});
  assert.equal(again.post.status,303);
  assert.equal(new URL(again.post.headers.get('location')).searchParams.get('section'),multiSection);
});
test('Canvas API errors and redirects fail safely without preventing an optional-section launch',async()=>{
  for(const user of ['api-down','api-redirect','api-empty']){
    const result=await launch({user,link:'sim-activity-a'});
    assert.equal(result.post.status,303);
    assert.equal(new URL(result.post.headers.get('location')).searchParams.get('section'),null);
  }
});

test('identity export keyset retains all 900 rows including 450 codes owned by one user',async()=>{
  // These identities are seeded in the local D1 for deterministic cursor-boundary testing.
  const teacher=await launch({role:'instructor',kind:'dashboard',user:'teacher-1'});
  assert.equal(teacher.post.status,200);
  const cookie=teacher.post.headers.get('set-cookie').split(';')[0];
  const result=await fetch(bridge+'/instructor/export?course=course-a&deployment=sim-1&type=identities',{headers:{Cookie:cookie}});
  assert.equal(result.status,200);
  const csv=await result.text();
  for(const suffix of ['000','399','400','401','449']){
    assert.ok(csv.includes('cursor-student-'+suffix),'Missing identity export row '+suffix);
  }
  const lines=csv.trim().split('\r\n').filter(line=>line.includes('cursor-student-'));
  assert.equal(lines.length,900,'Identity cursor must not drop or duplicate boundary rows');
  for(const suffix of ['000','399','400','449'])assert.ok(csv.includes('U_shared_'+suffix),'Missing activity-scoped code '+suffix);
  const shared=lines.filter(line=>line.startsWith('"cursor-student-000"'));
  assert.equal(shared.length,451,'All codes from the same user must survive cross-page continuation');
});

test('rejects noncanonical OIDC target link URLs before platform authorization',async()=>{
  const origin=sim,client='bridge-simulator';
  for(const target of [bridge+'/lti/launch?extra=1',bridge+'/lti/launch#fragment',bridge+'/lti/launch/extra']){
    const response=await fetch(bridge+'/lti/login?'+new URLSearchParams({
      iss:origin,client_id:client,target_link_uri:target,login_hint:'test'
    }),{redirect:'manual'});
    assert.equal(response.status,400,'Noncanonical target must be refused: '+target);
  }
});

test('conflicting resource placement refuses an alternate custom link after first binding',async()=>{
  const initial=await launch({user:'resource-binding-user',link:'sim-activity-a'});
  assert.equal(initial.post.status,303);
  // Use the same signed resource_link_id but a different configured custom link.
  const conflict=await launch({user:'resource-binding-user',link:'sim-activity-a',customLink:'sim-activity-b'});
  assert.equal(conflict.post.status,403);
});

test('activity creation rejects overly long titles and unsafe section IDs server-side',async()=>{
  const teacher=await launch({role:'instructor',kind:'dashboard',user:'teacher-1'});
  assert.equal(teacher.post.status,200);
  const cookie=teacher.post.headers.get('set-cookie').split(';')[0];
  const builder=await fetch(bridge+'/instructor/create?course=course-a&deployment=sim-1',{headers:{Cookie:cookie}});
  const html=await builder.text();
  const result=await fetch(bridge+'/instructor/create',{method:'POST',headers:{Cookie:cookie,Origin:bridge},body:new URLSearchParams({
    course:'course-a',deployment:'sim-1',return:'',data:'',csrf:hidden(html,'csrf'),
    title:'X'.repeat(121),destination:sim+'/activity',scope:'course',user:'on'
  })});
  assert.equal(result.status,400);
  const screen=await fetch(bridge+'/instructor/sections?course=course-a&deployment=sim-1',{headers:{Cookie:cookie}});
  const csrf=hidden(await screen.text(),'csrf');
  const unsafe=await fetch(bridge+'/instructor/sections',{method:'POST',headers:{Cookie:cookie,Origin:bridge},body:new URLSearchParams({
    course:'course-a',deployment:'sim-1',csrf,user_id:'student-1',section_id:'section;injection',action:'add'
  })});
  assert.equal(unsafe.status,400);
});

test('disabled forwarding strips stale bridge-managed query parameters',async()=>{
  const {save}=await openBuilder();
  const created=await save({title:'No User Forwarding',destination:sim+'/activity?keep=1&user=U_fake&section=S_fake',
    scope:'course',course_code:'on',link:'on',launch:'on'});
  assert.equal(created.status,200);
  const signed=hidden(await created.text(),'JWT');
  assert.equal((await fetch(sim+'/return',{method:'POST',body:new URLSearchParams({JWT:signed})})).status,200);
  const items=await (await fetch(sim+'/links')).json();
  const newLink=items['course-a'].at(-1).link;
  const student=await launch({user:'forward-disabled-student',link:newLink});
  assert.equal(student.post.status,303);
  const destination=new URL(student.post.headers.get('location'));
  assert.equal(destination.searchParams.get('keep'),'1');
  assert.equal(destination.searchParams.get('user'),null);
  assert.equal(destination.searchParams.get('section'),null);
});

test('rejects requiring a section when section forwarding is disabled',async()=>{
  const teacher=await launch({role:'instructor',kind:'dashboard',user:'teacher-1'});
  assert.equal(teacher.post.status,200);
  const cookie=teacher.post.headers.get('set-cookie').split(';')[0];
  const builder=await fetch(bridge+'/instructor/create?course=course-a&deployment=sim-1',{headers:{Cookie:cookie}});
  const html=await builder.text();
  const bad=await fetch(bridge+'/instructor/create',{method:'POST',headers:{Cookie:cookie,Origin:bridge},body:new URLSearchParams({
    course:'course-a',deployment:'sim-1',return:'',data:'',csrf:hidden(html,'csrf'),
    title:'Required section without forwarding',destination:sim+'/activity',
    scope:'course',user:'on',section_required:'on'
  })});
  assert.equal(bad.status,400);
});

test('a builder form sent twice returns the same activity and never creates a second one',async()=>{
  const {save}=await openBuilder();
  const linkOf=async res=>{
    assert.equal(res.status,200);
    const claims=JSON.parse(Buffer.from(hidden(await res.text(),'JWT').split('.')[1],'base64url'));
    return claims['https://purl.imsglobal.org/spec/lti-dl/claim/content_items'][0].custom.bridge_link_id;
  };
  const title='One time only '+crypto.randomUUID();
  const fields={title,destination:sim+'/activity',scope:'course',user:'on'};
  const ids=await Promise.all([save(fields),save(fields),save(fields)].map(async p=>linkOf(await p)));
  ids.push(await linkOf(await save({...fields,title:'Something else'})));
  assert.equal(new Set(ids).size,1);
  const page=await (await fetch(bridge+'/instructor?course=course-a&deployment=sim-1',{headers:{Cookie:await dashboardCookie()}})).text();
  assert.equal(page.split('>'+title+'</option>').length-1,1);
  assert.doesNotMatch(page,/Something else/);
});

/**
 * Create a configured activity using the same instructor workflow as Canvas.
 * The simulator signs student launches; this helper does not bypass LTI.
 */
async function createActivityWithMode(mode) {
  const teacher=await launch({role:'instructor',kind:'dashboard',user:'teacher-1'});
  assert.equal(teacher.post.status,200);
  const cookie=teacher.post.headers.get('set-cookie').split(';')[0];
  const form=await fetch(bridge+'/instructor/create?course=course-a&deployment=sim-1',{headers:{Cookie:cookie}});
  assert.equal(form.status,200);
  const html=await form.text();
  const saved=await fetch(bridge+'/instructor/create',{
    method:'POST',
    headers:{Cookie:cookie,Origin:bridge},
    body:new URLSearchParams({
      course:'course-a',deployment:'sim-1',return:'',data:'',
      csrf:hidden(html,'csrf'),title:'Generation policy '+mode,
      destination:sim+'/activity?keep=yes',scope:'course',
      user:'on',course_code:'on',link:'on',launch:'on',
      generation_mode:mode
    })
  });
  assert.equal(saved.status,200);
  const result=await saved.text();
  const id=result.match(/Link ID: <code>([^<]+)<\/code>/)?.[1];
  assert.ok(id,'Created activity must return its link ID');
  return id;
}

/**
 * Exercise the classroom code UI with the same verified instructor
 * cookie used by the existing dashboard tests.
 */
async function createLiveActivity() {
  const teacher=await launch({role:'instructor',kind:'dashboard',user:'teacher-1'});
  assert.equal(teacher.post.status,200);
  const cookie=teacher.post.headers.get('set-cookie').split(';')[0];
  const createPage=await fetch(bridge+'/instructor/create?course=course-a&deployment=sim-1',
    {headers:{Cookie:cookie}});
  const formHtml=await createPage.text();
  const saved=await fetch(bridge+'/instructor/create',{
    method:'POST',headers:{Cookie:cookie,Origin:bridge},
    body:new URLSearchParams({
      course:'course-a',deployment:'sim-1',csrf:hidden(formHtml,'csrf'),
      title:'Code-gated live activity',destination:sim+'/activity?keep=yes',
      scope:'course',generation_mode:'reuse_generation',user:'on',
      course_code:'on',link:'on',launch:'on',live_code:'on'
    })
  });
  assert.equal(saved.status,200);
  const savedHtml=await saved.text();
  const link=savedHtml.match(/Link ID: <code>([^<]+)<\/code>/)?.[1];
  assert.ok(link,'Created live activity should return an ID');
  return {cookie,link};
}

async function startLiveSession(cookie,link,code='MAPLE-47268',label='Lecture cohort'){
  const page=await fetch(bridge+'/instructor/live?course=course-a&deployment=sim-1',
    {headers:{Cookie:cookie}});
  assert.equal(page.status,200);
  const screen=await page.text();
  const result=await fetch(bridge+'/instructor/live',{
    method:'POST',headers:{Cookie:cookie,Origin:bridge},
    body:new URLSearchParams({
      course:'course-a',deployment:'sim-1',link_id:link,
      csrf:hidden(screen,'csrf'),action:'start',label,code
    })
  });
  assert.equal(result.status,200);
  const html=await result.text();
  assert.match(html,new RegExp(code));
  return html;
}

test('classroom code gates a Canvas launch and admitted students reenter without a second code',async()=>{
  const {cookie,link}=await createLiveActivity();
  await startLiveSession(cookie,link);
  const waiting=await launch({user:'student-live-one',link});
  assert.equal(waiting.post.status,200);
  const entryPage=await waiting.post.text();
  assert.match(entryPage,/Join live class session/);
  const wrong=await fetch(bridge+'/lti/live-code',{
    method:'POST',headers:{Origin:bridge},
    body:new URLSearchParams({ticket:hidden(entryPage,'ticket'),code:'WRONG-77777'})
  });
  assert.equal(wrong.status,403);
  const admitted=await fetch(bridge+'/lti/live-code',{
    method:'POST',headers:{Origin:bridge},
    body:new URLSearchParams({ticket:hidden(entryPage,'ticket'),code:'MAPLE-47268'})
  });
  assert.equal(admitted.status,200);
  assert.match(await admitted.text(),/Return to the activity in Canvas/);
  const opened=await launch({user:'student-live-one',link});
  assert.equal(opened.post.status,303);
  const url=new URL(opened.post.headers.get('location'));
  assert.match(url.searchParams.get('live_session'),/^[a-f0-9-]{36}$/);
  const again=await launch({user:'student-live-one',link});
  assert.equal(again.post.status,303);
  const secondUrl=new URL(again.post.headers.get('location'));
  assert.equal(url.searchParams.get('live_session'),secondUrl.searchParams.get('live_session'));
  assert.equal(url.searchParams.get('generation'),secondUrl.searchParams.get('generation'));
  assert.notEqual(url.searchParams.get('launch'),secondUrl.searchParams.get('launch'));
  const outsider=await launch({user:'student-live-two',link});
  assert.equal(outsider.post.status,200);
  assert.match(await outsider.post.text(),/in-class code/);

  const dashboard=await fetch(bridge+'/instructor/live?course=course-a&deployment=sim-1',
    {headers:{Cookie:cookie}});
  assert.equal(dashboard.status,200);
  const dashboardHtml=await dashboard.text();
  assert.match(dashboardHtml,/>1<\/td>/);
  assert.match(dashboardHtml,/Incorrect codes/);
  assert.doesNotMatch(dashboardHtml,/MAPLE-47268/);
  const csv=await fetch(bridge+
    '/instructor/export?course=course-a&deployment=sim-1&link='+encodeURIComponent(link)+
    '&type=launches',{headers:{Cookie:cookie}});
  assert.equal(csv.status,200);
  assert.match((await csv.text()).split('\r\n')[0],/live_session_id/);
});

test('closed live sessions forbid new admissions and optionally allow admitted students to resume',async()=>{
  const {cookie,link}=await createLiveActivity();
  await startLiveSession(cookie,link,'MARCH-24683','Closed demo');
  const first=await launch({user:'student-live-closed',link});
  const page=await first.post.text();
  const admission=await fetch(bridge+'/lti/live-code',{
    method:'POST',headers:{Origin:bridge},
    body:new URLSearchParams({ticket:hidden(page,'ticket'),code:'MARCH-24683'})
  });
  assert.equal(admission.status,200);
  const member=await launch({user:'student-live-closed',link});
  assert.equal(member.post.status,303);
  const control=await fetch(bridge+'/instructor/live?course=course-a&deployment=sim-1',
    {headers:{Cookie:cookie}});
  const screen=await control.text();
  const sessionId=new URL(member.post.headers.get('location')).searchParams.get('live_session');
  const close=await fetch(bridge+'/instructor/live',{
    method:'POST',headers:{Cookie:cookie,Origin:bridge},
    body:new URLSearchParams({course:'course-a',deployment:'sim-1',
      link_id:link,csrf:hidden(screen,'csrf'),action:'close',
      session_id:sessionId,allow_resume:'on'})
  });
  assert.equal(close.status,200);
  const resume=await launch({user:'student-live-closed',link});
  assert.equal(resume.post.status,303);
  const excluded=await launch({user:'student-live-excluded',link});
  assert.equal(excluded.post.status,409);
});

test('once per student blocks a second use but allows another student',async()=>{
  const link=await createActivityWithMode('once_per_student');
  const first=await launch({user:'once-student-a',link});
  const second=await launch({user:'once-student-a',link});
  const other=await launch({user:'once-student-b',link});
  assert.equal(first.post.status,303);
  assert.equal(second.post.status,409);
  assert.equal(other.post.status,303);
  assert.match(new URL(first.post.headers.get('location')).searchParams.get('generation'),/^stable-/);
});

test('reusable generation retains its identifier across separate launches',async()=>{
  const link=await createActivityWithMode('reuse_generation');
  const first=await launch({user:'reuse-student',link});
  const second=await launch({user:'reuse-student',link});
  assert.equal(first.post.status,303);
  assert.equal(second.post.status,303);
  const a=new URL(first.post.headers.get('location'));
  const b=new URL(second.post.headers.get('location'));
  assert.equal(a.searchParams.get('generation'),b.searchParams.get('generation'));
  assert.notEqual(a.searchParams.get('launch'),b.searchParams.get('launch'));
});

test('new generation mode creates a fresh generation for each launch',async()=>{
  const link=await createActivityWithMode('new_each_time');
  const first=await launch({user:'new-student',link});
  const second=await launch({user:'new-student',link});
  assert.equal(first.post.status,303);
  assert.equal(second.post.status,303);
  const a=new URL(first.post.headers.get('location'));
  const b=new URL(second.post.headers.get('location'));
  assert.notEqual(a.searchParams.get('generation'),b.searchParams.get('generation'));
  assert.equal(a.searchParams.get('user'),b.searchParams.get('user'));
});

test('instructor-defined outbound field names, fixed values and participation code survive repeat visits',async()=>{
  const teacher=await launch({role:'instructor',kind:'dashboard',user:'teacher-1'});
  const cookie=teacher.post.headers.get('set-cookie').split(';')[0];
  const builder=await fetch(bridge+'/instructor/create?course=course-a&deployment=sim-1',{headers:{Cookie:cookie}});
  assert.equal(builder.status,200);
  const page=await builder.text();
  assert.match(page,/URL parameter name/);
  assert.match(page,/fixed URL parameters/i);
  const form={
    course:'course-a',deployment:'sim-1',csrf:hidden(page,'csrf'),
    title:'Named field contract',destination:sim+'/activity?keep=yes&user=spoofed',
    scope:'course',generation_mode:'reuse_generation',
    user:'on',course_code:'on',link:'on',launch:'on',participation:'on',
    param_user:'student_code',param_course:'class_code',param_launch:'visit',
    param_participation:'survey_participant',
    fixed_params:'study=survey\nwave=2'
  };
  const created=await fetch(bridge+'/instructor/create',{
    method:'POST',headers:{Cookie:cookie,Origin:bridge},body:new URLSearchParams(form)
  });
  assert.equal(created.status,200);
  const id=(await created.text()).match(/Link ID: <code>([^<]+)<\/code>/)?.[1];
  assert.ok(id);
  const one=await launch({user:'named-contract-student',link:id});
  const twice=await launch({user:'named-contract-student',link:id});
  const other=await launch({user:'named-contract-other',link:id});
  for(const result of [one,twice,other])assert.equal(result.post.status,303);
  const a=new URL(one.post.headers.get('location'));
  const b=new URL(twice.post.headers.get('location'));
  const c=new URL(other.post.headers.get('location'));
  assert.equal(a.searchParams.get('keep'),'yes');
  assert.equal(a.searchParams.get('user'),null,'A preexisting spoofed user field must be stripped');
  assert.match(a.searchParams.get('student_code'),/^U_/);
  assert.match(a.searchParams.get('class_code'),/^C_/);
  assert.match(a.searchParams.get('survey_participant'),/^P_/);
  assert.equal(a.searchParams.get('study'),'survey');
  assert.equal(a.searchParams.get('wave'),'2');
  assert.equal(a.searchParams.get('survey_participant'),b.searchParams.get('survey_participant'));
  assert.notEqual(a.searchParams.get('survey_participant'),c.searchParams.get('survey_participant'));
  assert.notEqual(a.searchParams.get('visit'),b.searchParams.get('visit'));
  assert.equal(a.searchParams.get('generation'),b.searchParams.get('generation'));
});

test('outbound configuration rejects colliding fields and reserved-name spoofing',async()=>{
  const teacher=await launch({role:'instructor',kind:'dashboard',user:'teacher-1'});
  const cookie=teacher.post.headers.get('set-cookie').split(';')[0];
  const builder=await fetch(bridge+'/instructor/create?course=course-a&deployment=sim-1',{headers:{Cookie:cookie}});
  const html=await builder.text();
  const base={course:'course-a',deployment:'sim-1',csrf:hidden(html,'csrf'),
    title:'Rejected forwarding fields',destination:sim+'/activity'};
  for(const unsafe of [{param_user:'launch'}, {param_user:'bad name'}, {fixed_params:'user=forged'},
    {fixed_params:'study=one\nstudy=two'}, {fixed_params:'launch=bad'}]){
    const result=await fetch(bridge+'/instructor/create',{
      method:'POST',headers:{Cookie:cookie,Origin:bridge},
      body:new URLSearchParams({...base,...unsafe})
    });
    assert.equal(result.status,400,JSON.stringify(unsafe));
  }
});

test('unknown generation policies are rejected rather than silently defaulted',async()=>{
  const teacher=await launch({role:'instructor',kind:'dashboard',user:'teacher-1'});
  const cookie=teacher.post.headers.get('set-cookie').split(';')[0];
  const form=await fetch(bridge+'/instructor/create?course=course-a&deployment=sim-1',{headers:{Cookie:cookie}});
  const html=await form.text();
  const result=await fetch(bridge+'/instructor/create',{method:'POST',
    headers:{Cookie:cookie,Origin:bridge},
    body:new URLSearchParams({course:'course-a',deployment:'sim-1',
      csrf:hidden(html,'csrf'),title:'Bad policy',destination:sim+'/activity',
      generation_mode:'unlimited_without_tracking'})
  });
  assert.equal(result.status,400);
});

test('simultaneous once-per-student launches cannot both be accepted',async()=>{
  const link=await createActivityWithMode('once_per_student');
  const results=await Promise.all([
    launch({user:'concurrent-once-student',link}),
    launch({user:'concurrent-once-student',link})
  ]);
  const statuses=results.map(result=>result.post.status).sort();
  assert.deepEqual(statuses,[303,409]);
});

test('simultaneous reusable launches resolve to the same committed generation',async()=>{
  const link=await createActivityWithMode('reuse_generation');
  const results=await Promise.all([
    launch({user:'concurrent-reuse-student',link}),
    launch({user:'concurrent-reuse-student',link})
  ]);
  assert.deepEqual(results.map(result=>result.post.status),[303,303]);
  const urls=results.map(result=>new URL(result.post.headers.get('location')));
  assert.equal(urls[0].searchParams.get('generation'),urls[1].searchParams.get('generation'));
  assert.notEqual(urls[0].searchParams.get('launch'),urls[1].searchParams.get('launch'));
});

test('every verified single-use click is visible even when only one launch succeeds',async()=>{
  const link=await createActivityWithMode('once_per_student');
  const student='tracked-repeat-student';
  const first=await launch({user:student,link});
  const second=await launch({user:student,link});
  const third=await launch({user:student,link});
  assert.deepEqual([first.post.status,second.post.status,third.post.status],[303,409,409]);

  const teacher=await launch({role:'instructor',kind:'dashboard',user:'teacher-1'});
  const cookie=teacher.post.headers.get('set-cookie').split(';')[0];
  const query=new URLSearchParams({course:'course-a',deployment:'sim-1',link});
  const dashboard=await fetch(bridge+'/instructor?'+query,{headers:{Cookie:cookie}});
  assert.equal(dashboard.status,200);
  const page=await dashboard.text();
  assert.match(page,/verified click attempts/i);
  assert.match(page,/blocked_single_use/);

  const attempts=await fetch(bridge+'/instructor/export?'+query+'&type=attempts',{headers:{Cookie:cookie}});
  assert.equal(attempts.status,200);
  const csv=await attempts.text();
  const lines=csv.trim().split(/\r?\n/);
  assert.equal(lines.length,4,'Three click attempts plus CSV header');
  assert.equal(lines.filter(line=>line.includes('blocked_single_use')).length,2);
  assert.equal(lines.filter(line=>line.includes('launched')).length,1);

  const launches=await fetch(bridge+'/instructor/export?'+query+'&type=launches',{headers:{Cookie:cookie}});
  assert.equal(launches.status,200);
  assert.equal((await launches.text()).trim().split(/\r?\n/).length,2,
    'Only the accepted click creates a successful launch');
});

test('single-use limits are independent for separate Canvas placements',async()=>{
  const link=await createActivityWithMode('once_per_student');
  const student='same-student-two-assignments';
  const a=await launch({user:student,link,placement:'assignment-a'});
  const again=await launch({user:student,link,placement:'assignment-a'});
  const b=await launch({user:student,link,placement:'assignment-b'});
  assert.deepEqual([a.post.status,again.post.status,b.post.status],[303,409,303]);
  const first=new URL(a.post.headers.get('location'));
  const second=new URL(b.post.headers.get('location'));
  assert.notEqual(first.searchParams.get('generation'),second.searchParams.get('generation'));
  assert.equal(first.searchParams.get('user'),second.searchParams.get('user'));
});

test('a rejected builder form keeps what was typed and says what to correct',async()=>{
  const {save}=await openBuilder();
  const bad=await save({title:'Week 3 <survey>',destination:'https://not-approved.example/x',scope:'activity',generation_mode:'reuse_generation',participation:'on',param_participation:'pid'});
  assert.equal(bad.status,400);
  const html=await bad.text();
  assert.match(html,/not on the approved list/);
  assert.equal(hidden(html,'title'),'Week 3 &lt;survey&gt;');
  assert.equal(hidden(html,'param_participation'),'pid');
  assert.match(html,/<option value="activity" selected>/);
  assert.match(html,/<option value="reuse_generation" selected>/);
  assert.match(html,/name="participation" checked/);
  assert.match(html,/name="user" >/,'An unticked box must stay unticked');
  const fixed=await save({title:'Week 3',destination:sim+'/activity',scope:'activity'});
  assert.equal(fixed.status,200,'The same request from Canvas must still be usable');
});

test('an assignment pointed at another activity reopens after an instructor visits it',async()=>{
  const placement='repointed-'+crypto.randomUUID();
  assert.equal((await launch({user:'repoint-student',link:'sim-activity-a',placement})).post.status,303);
  const changed={link:'sim-activity-a',placement,customLink:'sim-activity-b'};
  const before=await launch({user:'repoint-student',...changed});
  assert.equal(before.post.status,403);
  assert.match(await before.post.text(),/Ask them to open it once/);
  assert.equal((await launch({role:'instructor',user:'teacher-1',...changed})).post.status,303);
  const after=await launch({user:'repoint-student',...changed});
  assert.equal(after.post.status,303);
  assert.equal(new URL(after.post.headers.get('location')).searchParams.get('link'),'sim-activity-b');
});

test('an activity copied into another course explains itself to students and instructors',async()=>{
  const student=await launch({user:'copy-student',course:'course-copy',link:'sim-activity-a'});
  assert.equal(student.post.status,403);
  assert.match(await student.post.text(),/copied from another course.*tell your instructor/);
  const teacher=await launch({role:'instructor',user:'teacher-9',course:'course-copy',link:'sim-activity-a'});
  assert.equal(teacher.post.status,403);
  assert.ok(teacher.post.headers.get('x-bridge-reference'));
  assert.match(await teacher.post.text(),/create the activity for this course/);
});

test('staff and Student View visits are recorded but never counted as students',async()=>{
  const link=await createActivityWithMode('new_each_time');
  await launch({user:'counted-student',link});
  await launch({role:'instructor',user:'teacher-1',link});
  await launch({role:'ta',user:'ta-count',link});
  await launch({role:'testuser',user:'student-view',link});
  const cookie=await dashboardCookie();
  const at=bridge+'/instructor?course=course-a&deployment=sim-1&link='+link;
  const page=await (await fetch(at,{headers:{Cookie:cookie}})).text();
  assert.match(page,/<b>4<\/b> launches/);
  assert.match(page,/<b>1<\/b> students/);
  for(const role of ['Learner','Instructor','Teaching assistant','Test student'])assert.match(page,new RegExp('<td>'+role+'</td>'));
  const csv=await (await fetch(bridge+'/instructor/export?course=course-a&deployment=sim-1&type=launches&link='+link,{headers:{Cookie:cookie}})).text();
  assert.match(csv.split('\r\n')[0],/launch_role/);
  assert.equal(csv.split('"learner"').length-1,1);
});

test('date filters include the whole last day and refuse a value that is not a date',async()=>{
  const link=await createActivityWithMode('new_each_time');
  await launch({user:'date-student',link});
  const cookie=await dashboardCookie(),today=new Date().toISOString().slice(0,10);
  const get=(path,range)=>fetch(bridge+path+'?course=course-a&deployment=sim-1&link='+link+'&'+new URLSearchParams(range),{headers:{Cookie:cookie}});
  assert.match(await (await get('/instructor',{since:today,until:today})).text(),/<b>1<\/b> launches/);
  assert.match(await (await get('/instructor',{until:'2020-01-01'})).text(),/<b>0<\/b> launches/);
  const csv=await (await get('/instructor/export',{type:'launches',since:today,until:today})).text();
  assert.equal(csv.trim().split('\r\n').length,2);
  for(const path of ['/instructor','/instructor/export'])assert.equal((await get(path,{since:'last week'})).status,400);
});

test('two courses can stay open in one browser, and a changed role ends the session',async()=>{
  const a=await dashboardCookie('teacher-two'),b=await dashboardCookie('teacher-two','course-b');
  assert.notEqual(a.split('=')[0],b.split('=')[0]);
  const open=course=>fetch(bridge+'/instructor?course='+course+'&deployment=sim-1',{headers:{Cookie:a+'; '+b}});
  assert.equal((await open('course-a')).status,200);
  assert.equal((await open('course-b')).status,200);
  const swapped=await fetch(bridge+'/instructor?course=course-b&deployment=sim-1',{headers:{Cookie:b.split('=')[0]+'='+a.slice(a.indexOf('=')+1)}});
  assert.equal(swapped.status,403,'A session signed for one course must not open another');
  assert.equal((await launch({role:'student',user:'teacher-two',link:'sim-activity-a'})).post.status,303);
  assert.equal((await open('course-a')).status,403);
  assert.equal((await open('course-b')).status,200);
});

test('participation codes are in the protected mapping export',async()=>{
  const {save}=await openBuilder();
  const html=await (await save({title:'Survey',destination:sim+'/activity',participation:'on'})).text();
  const id=JSON.parse(Buffer.from(hidden(html,'JWT').split('.')[1],'base64url'))['https://purl.imsglobal.org/spec/lti-dl/claim/content_items'][0].custom.bridge_link_id;
  const visit=await launch({user:'survey-student',link:id});
  const code=new URL(visit.post.headers.get('location')).searchParams.get('participation');
  const csv=await (await fetch(bridge+'/instructor/export?course=course-a&deployment=sim-1&type=identities',{headers:{Cookie:await dashboardCookie()}})).text();
  const row=csv.split('\r\n').find(line=>line.includes(code));
  assert.match(row,/"survey-student".*"participation"/);
});

test('a storage launch accepts either proof, and forwards without a redirect the browser can block',async()=>{
  const begin=async()=>{
    const first=await fetch(sim+'/start?'+new URLSearchParams({user:'either-proof',link:'sim-activity-external',storage:'1'}),{redirect:'manual'});
    const page=await fetch(first.headers.get('location'),{redirect:'manual'});
    assert.equal(page.status,200);
    const html=await page.text(),attr=name=>decodeHtml(html.match(new RegExp('data-'+name+'="([^"]*)"'))[1]);
    const form=await (await fetch(attr('redirect'))).text();
    return {cookie:page.headers.get('set-cookie').split(';')[0],proof:attr('proof'),
      body:{state:hidden(form,'state'),id_token:hidden(form,'id_token'),lti_storage_target:'post_message_forwarding'}};
  };
  const post=(body,headers={})=>fetch(bridge+'/lti/launch',{method:'POST',headers,body:new URLSearchParams(body),redirect:'manual'});
  // New tab: first-party cookie, no storage frame.
  const tab=await begin();
  assert.equal((await post(tab.body,{Cookie:tab.cookie})).status,303);
  // Embedded: no cookie. The first answer asks the frame for the proof.
  const frame=await begin();
  const ask=await post(frame.body);
  assert.equal(ask.status,200);
  assert.match(await ask.text(),/data-mode="get"/);
  assert.equal((await post({...frame.body,storage_proof:'A'.repeat(27)},{Origin:bridge})).status,403);
  assert.equal((await post({...frame.body,storage_proof:frame.proof},{Origin:'https://attacker.invalid'})).status,403);
  const opened=await post({...frame.body,storage_proof:frame.proof},{Origin:bridge});
  assert.equal(opened.status,200);
  const target=decodeHtml((await opened.text()).match(/id="forward-link" href="([^"]+)"/)[1]);
  assert.match(target,/^http:\/\/127\.0\.0\.1:8791\/activity\?/);
  // Another person's cookie is no proof.
  const other=await begin();
  assert.match(await (await post(other.body,{Cookie:tab.cookie})).text(),/data-mode="get"/);
});

test('an unreadable request gets the normal error page with a reference',async()=>{
  for(const path of ['/lti/live-code','/instructor/create','/instructor/continue?interactive=1']){
    const res=await fetch(bridge+path,{method:'POST',headers:{'Content-Type':'application/json',Origin:bridge},body:'{}'});
    assert.equal(res.status,500,path);
    assert.ok(res.headers.get('x-bridge-reference'),path);
    assert.match(res.headers.get('content-security-policy')||'',/default-src 'none'/);
  }
});

/** Course settings as the instructor's own form sends them. */
async function saveSettings(cookie,course,fields){
  const at=bridge+'/instructor/settings?course='+course+'&deployment=sim-1';
  const page=await (await fetch(at,{headers:{Cookie:cookie}})).text();
  const saved=await fetch(bridge+'/instructor/settings',{method:'POST',headers:{Cookie:cookie,Origin:bridge},
    body:new URLSearchParams({course,deployment:'sim-1',csrf:hidden(page,'csrf'),...fields})});
  assert.equal(saved.status,200);
  return {before:page,after:await saved.text()};
}
test('an instructor can let teaching assistants in, and turning it off ends their open sessions',async()=>{
  const course='course-ta',teacher=await dashboardCookie('teacher-ta',course);
  assert.equal((await launch({role:'ta',kind:'dashboard',user:'ta-2',course})).post.status,403);
  const {before,after}=await saveSettings(teacher,course,{assistant_access:'on'});
  assert.match(before,/name="assistant_access" >/,'Off until chosen');
  assert.match(after,/name="assistant_access" checked>/);
  const ta=await dashboardCookieAs('ta','ta-2',course);
  const open=path=>fetch(bridge+path+'?course='+course+'&deployment=sim-1&type=identities',{headers:{Cookie:ta}});
  const page=await open('/instructor');
  assert.equal(page.status,200);
  assert.doesNotMatch(await page.text(),/instructor\/settings/);
  assert.equal((await open('/instructor/export')).status,200);
  assert.equal((await open('/instructor/settings')).status,403,'An assistant cannot change the settings');
  assert.equal((await launch({role:'ta',kind:'deep',user:'ta-2',course})).post.status,200);
  assert.equal((await launch({role:'ta',kind:'dashboard',user:'ta-2',course:'course-b'})).post.status,403,'Other courses are unaffected');
  await saveSettings(teacher,course,{});
  for(const path of ['/instructor','/instructor/export'])assert.equal((await open(path)).status,403);
});
test('Canvas user IDs are kept only when the instructor chooses, and are deleted when that is turned off',async()=>{
  const cookie=await dashboardCookie(),user='roster-student',visit={user,link:'sim-activity-a',canvasId:'555001'};
  const row=async()=>(await (await fetch(bridge+'/instructor/export?course=course-a&deployment=sim-1&type=identities',{headers:{Cookie:cookie}})).text()).split('\r\n').find(line=>line.startsWith('"'+user+'"'));
  assert.equal((await launch(visit)).post.status,303);
  assert.doesNotMatch(await row(),/555001/);
  await saveSettings(cookie,'course-a',{keep_canvas_user_id:'on'});
  const sent=await launch(visit);
  assert.match(await row(),/^"roster-student","555001"/);
  assert.ok(!sent.post.headers.get('location').includes('555001'),'The ID must never reach the activity');
  await launch({user:'roster-unresolved',link:'sim-activity-a',canvasId:'$Canvas.user.id'});
  await saveSettings(cookie,'course-a',{});
  assert.match(await row(),/^"roster-student","",/);
  await launch(visit);
  assert.doesNotMatch(await row(),/555001/);
});
