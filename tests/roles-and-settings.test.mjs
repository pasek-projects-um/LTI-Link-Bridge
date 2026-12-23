import {test} from 'node:test';
import assert from 'node:assert/strict';
import {staffAccess,launchRole} from '../src/roles.ts';
import {normalizeBound} from '../src/time-range.ts';
import {assertSwitches,browserStateRequired} from '../src/policy.ts';
import {inspectDeployment} from '../scripts/preflight.mjs';
const m='http://purl.imsglobal.org/vocab/lis/v2/membership',admin='http://purl.imsglobal.org/vocab/lis/v2/institution/person#Administrator';
const teacher=[m+'#Instructor'],ta=[m+'/Instructor#TeachingAssistant',m+'#Instructor'],learner=[m+'#Learner'];
test('Canvas teaching assistants are recognized although they also carry the Instructor role',()=>{
  for(const pilot of [true,false]){
    assert.equal(staffAccess(teacher,pilot),'instructor');
    for(const roles of [ta,[m+'/instructor#TeachingAssistant',m+'#Instructor'],[...ta,admin]])assert.equal(staffAccess(roles,pilot),'teaching_assistant',JSON.stringify(roles));
    for(const roles of [learner,undefined,['https://example.invalid/vocab#Instructor']])assert.equal(staffAccess(roles,pilot),null);
  }
  assert.equal(staffAccess([admin],true),null);assert.equal(staffAccess([admin],false),'instructor');
  assert.equal(launchRole(ta),'teaching_assistant');
  assert.equal(launchRole([...learner,'http://purl.imsglobal.org/vocab/lti/system/person#TestUser']),'test_student');
  assert.equal(launchRole([m+'#Mentor']),'other');
});
test('filter bounds become exact UTC timestamps that cover what was named',()=>{
  assert.equal(normalizeBound('2026-01-31','since'),'2026-01-31T00:00:00.000Z');
  assert.equal(normalizeBound('2026-01-31','until'),'2026-01-31T23:59:59.999Z');
  assert.equal(normalizeBound('2026-01-31T14:30','until'),'2026-01-31T14:30:59.999Z');
  assert.equal(normalizeBound('2026-01-31T14:30:15Z','until'),'2026-01-31T14:30:15.999Z');
  assert.equal(normalizeBound('2026-01-31T14:30-05:00','since'),'2026-01-31T19:30:00.000Z');
  assert.equal(normalizeBound('  ','since'),'');
  for(const bad of ['yesterday','2026-02-30','2026-13-01','01/31/2026',"2026-01-31' OR 1=1"])assert.equal(normalizeBound(bad,'since'),null,bad);
});
test('a safety switch that is not "0" or "1" is refused instead of being read as off',()=>{
  for(const env of [{},{RESTRICTED_PILOT:'1'},{RESTRICTED_PILOT:'0',REQUIRE_BROWSER_STATE:''}])assertSwitches(env);
  for(const value of [1,true,'true','yes'])assert.throws(()=>assertSwitches({RESTRICTED_PILOT:value}),/RESTRICTED_PILOT/);
  const issues=inspectDeployment({vars:{RESTRICTED_PILOT:1}},null).join(' ');
  assert.match(issues,/RESTRICTED_PILOT must be the text/);
});
test('every hosted deployment ties a launch to the browser that began it',()=>{
  assert.equal(browserStateRequired({PUBLIC_BASE_URL:'https://bridge.example.edu'}),true);
  assert.equal(browserStateRequired({PUBLIC_BASE_URL:'https://bridge.example.edu',ENABLE_LOCAL_HTTP:'1'}),true);
  assert.equal(browserStateRequired({PUBLIC_BASE_URL:'http://localhost:8787',ENABLE_LOCAL_HTTP:'1'}),false);
});
