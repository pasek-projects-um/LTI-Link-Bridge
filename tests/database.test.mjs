import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from './helpers/d1.mjs';
import {recordVerifiedLaunch,finalizeVerifiedLaunch} from '../src/launch-recording.ts';
import {runRetention} from '../src/retention.ts';
const DAY=86400000,now=Date.now(),ago=days=>new Date(now-days*DAY).toISOString();
function database(){
  const db=openDatabase();
  db.sqlite.exec(`INSERT INTO deployments(id,institution,issuer,client_id,deployment_id,auth_url,jwks_url) VALUES('d','u','https://i','c','x','https://a','https://j');
    INSERT INTO links(id,deployment_id,course_id,title,destination,created_by,created_at) VALUES('link','d','course','T','https://x','teacher','${ago(400)}')`);
  return db;
}
let serial=0;
const visit=(over={})=>({deploymentId:'d',institution:'u',courseId:'course',canvasUserId:'student',fullName:null,email:null,canvasNumericId:null,linkId:'link',userScope:'course',
  keyVersion:'v1',courseCode:'C',userCode:'U_student',sectionCode:null,resourceLinkId:'placement',destinationOrigin:'https://x',tokenFingerprint:'t'+(++serial),
  launchId:'launch-'+serial,generationId:'stable-'+serial,generationMode:'once_per_student',liveSessionId:null,launchRole:'learner',participationCode:null,occurredAt:new Date().toISOString(),...over});
const quiet=async run=>{const log=console.log;console.log=()=>{};try{return await run();}finally{console.log=log;}};
const policy=DB=>({DB,RETENTION_ENABLED:'1',RETENTION_LAUNCH_DAYS:'90',RETENTION_IDENTITY_DAYS:'180',RETENTION_AUDIT_DAYS:'365'});

test('a visit whose redirect was never issued does not use up the one allowed visit',async()=>{
  const db=database(),old=new Date(Date.now()-120000).toISOString();
  const lost=visit({occurredAt:old});
  assert.equal((await recordVerifiedLaunch(db,lost)).status,'recorded');
  // The evidence write failed, so no redirect was sent and the row is still pending.
  const [a,b]=[visit(),visit()];
  assert.equal((await recordVerifiedLaunch(db,a)).status,'recorded');
  assert.equal((await recordVerifiedLaunch(db,b)).status,'already_used','Only one retry may be under way');
  assert.equal(await finalizeVerifiedLaunch(db,lost.launchId,'https://x/?a=1'),false,'The abandoned visit cannot come back');
  assert.equal(await finalizeVerifiedLaunch(db,a.launchId,'https://x/?a=1'),true);
  assert.equal((await recordVerifiedLaunch(db,visit({occurredAt:new Date(Date.now()+300000).toISOString()}))).status,'already_used');
});
test('a name released later replaces an empty one and is never blanked again',async()=>{
  const db=database(),mode={generationMode:'reuse_generation'};
  await recordVerifiedLaunch(db,visit(mode));
  await recordVerifiedLaunch(db,visit({...mode,fullName:'Ada',email:'ada@example.edu'}));
  await recordVerifiedLaunch(db,visit(mode));
  assert.deepEqual({...db.sqlite.prepare('SELECT full_name,email FROM identities').get()},{full_name:'Ada',email:'ada@example.edu'});
});
test('retention clears more than one batch a night and says when it could not finish',async()=>{
  const db=database();
  const add=db.sqlite.prepare("INSERT INTO launch_attempts(attempt_id,attempted_at,deployment_id,course_id,link_id,resource_link_id,user_code,token_fingerprint,outcome) VALUES(?,?,'d','course','link','p','U',?,'launched')");
  for(let i=0;i<950;i++)add.run('old'+i,ago(100),'t'+i);
  add.run('recent',ago(10),'recent');
  const partial=await quiet(()=>runRetention(policy(db),now,{rows:100,rounds:2}));
  assert.deepEqual(partial.unfinished,['launches']);
  assert.equal(db.count('launch_attempts'),751);
  const rest=await quiet(()=>runRetention(policy(db),now,{rows:100,rounds:20}));
  assert.deepEqual(rest.unfinished,[]);
  assert.equal(db.count('launch_attempts'),1);
});
test('a live session with recent code attempts does not stop the rest of the cleanup',async()=>{
  const db=database();
  db.sqlite.exec(`INSERT INTO live_sessions(id,deployment_id,course_id,link_id,label,code_hash,code_salt,state,created_by,created_at) VALUES('s','d','course','link','L','h','s','closed','teacher','${ago(200)}');
    INSERT INTO live_code_attempts VALUES('a','s','U','${ago(5)}','incorrect');
    INSERT INTO identities(deployment_id,course_id,user_id,full_name,email,first_seen,last_seen) VALUES('d','course','left','Name','e','${ago(400)}','${ago(300)}');
    INSERT INTO audit_events VALUES('e','${ago(400)}','d','course','teacher','x','{}')`);
  await quiet(()=>runRetention(policy(db),now));
  assert.equal(db.count('live_sessions'),1);
  assert.equal(db.count('identities'),0);
  assert.equal(db.count('audit_events'),0);
});
test('retention removes expired instructor access and Canvas IDs left by refused launches',async()=>{
  const db=database();
  db.sqlite.exec(`INSERT INTO instructors(deployment_id,course_id,user_id,last_verified_at) VALUES('d','course','gone','${ago(300)}'),('d','course','current','${ago(1)}');
    INSERT INTO identities(deployment_id,course_id,user_id,full_name,email,first_seen,last_seen) VALUES('d','course','kept',NULL,NULL,'${ago(1)}','${ago(1)}');
    INSERT INTO section_memberships VALUES('d','course','refused','1','canvas'),('d','course','kept','1','canvas')`);
  await quiet(()=>runRetention({DB:db},now));
  assert.equal(db.count('instructors'),2,'Nothing educational is removed before a policy is configured');
  await quiet(()=>runRetention(policy(db),now));
  assert.deepEqual(db.sqlite.prepare('SELECT user_id FROM instructors').all().map(r=>r.user_id),['current']);
  assert.deepEqual(db.sqlite.prepare('SELECT user_id FROM section_memberships').all().map(r=>r.user_id),['kept']);
});
test('one failing stage is reported and the others still run',async()=>{
  const db=database();
  db.sqlite.exec(`INSERT INTO audit_events VALUES('e','${ago(400)}','d','course','teacher','x','{}');DROP TABLE link_generations`);
  await assert.rejects(()=>quiet(()=>runRetention(policy(db),now)),/generations/);
  assert.equal(db.count('audit_events'),0);
});
test('a numeric Canvas ID is written only while the course keeps it',async()=>{
  const db=database(),mode={generationMode:'reuse_generation',canvasNumericId:'4242'};
  const kept=()=>db.sqlite.prepare('SELECT canvas_user_id AS id FROM identities').get().id;
  await recordVerifiedLaunch(db,visit(mode));assert.equal(kept(),null);
  db.sqlite.exec(`INSERT INTO course_settings VALUES('d','course',0,1,'${ago(0)}')`);
  await recordVerifiedLaunch(db,visit(mode));assert.equal(kept(),'4242');
  await recordVerifiedLaunch(db,visit({...mode,canvasNumericId:null}));assert.equal(kept(),'4242');
  await recordVerifiedLaunch(db,visit({...mode,courseId:'other',canvasUserId:'elsewhere'}));
  assert.equal(db.count('identities',"course_id='other' AND canvas_user_id IS NOT NULL"),0,'One course cannot decide for another');
});
