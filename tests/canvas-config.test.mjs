import {test} from 'node:test';
import assert from 'node:assert/strict';
import {canvasDeveloperKey,signedSectionIds,signedUserId} from '../src/canvas-config.ts';
test('Canvas configuration uses one exact launch URI, anonymous claims, zero scopes and signed sections',()=>{
  const c=canvasDeveloperKey('https://bridge.example.edu');
  assert.deepEqual(c.redirect_uris,[c.target_link_uri]);
  assert.equal(c.public_jwk_url,'https://bridge.example.edu/lti/jwks');
  assert.equal(c.extensions[0].privacy_level,'anonymous');
  assert.deepEqual(c.scopes,[]);
  assert.equal(c.custom_fields.bridge_section_ids,'$Canvas.course.sectionIds');
  assert.deepEqual(c.extensions[0].settings.placements.map(p=>p.placement),['course_navigation','assignment_selection','link_selection']);
  for(const p of c.extensions[0].settings.placements)assert.equal(p.target_link_uri,c.target_link_uri);
});
test('reject nonpublic or noncanonical configuration URLs',()=>{
  for(const u of ['http://bridge.example.edu','https://localhost','https://bridge.example.edu/path','https://user@bridge.example.edu'])assert.throws(()=>canvasDeveloperKey(u));
});
test('signed section claim accepts numeric comma-separated IDs only',()=>{
  assert.deepEqual(signedSectionIds('43, 42,42'),['42','43']);
  assert.deepEqual(signedSectionIds(''),[]);
  for(const value of [undefined,42,'$Canvas.course.sectionIds','1, nope','1,','<script>'])assert.equal(signedSectionIds(value),null);
});
test('the numeric Canvas user ID is requested only when the installation turns it on',()=>{
  assert.deepEqual(Object.keys(canvasDeveloperKey('https://bridge.example.edu').custom_fields),['bridge_section_ids']);
  assert.equal(canvasDeveloperKey('https://bridge.example.edu',true).custom_fields.bridge_canvas_user_id,'$Canvas.user.id');
  assert.equal(signedUserId('420000000000042'),'420000000000042');
  for(const value of [undefined,42,'','$Canvas.user.id','12a','1'.repeat(31)])assert.equal(signedUserId(value),null);
});
