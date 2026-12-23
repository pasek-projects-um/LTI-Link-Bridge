// Local Canvas-like LTI 1.3 simulator. Test keys only; never deploy this server.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { SignJWT, importJWK, jwtVerify, createRemoteJWKSet } from 'jose';

const keys = JSON.parse(readFileSync('.simulator/keys.json', 'utf8'));
const port = Number(process.env.SIM_PORT || 8788);
const bridge = process.env.BRIDGE_URL || 'http://localhost:8787';
const issuer = 'http://localhost:' + port;
const client = 'bridge-simulator';
const claim = 'https://purl.imsglobal.org/spec/lti/claim/';
const deepClaim = 'https://purl.imsglobal.org/spec/lti-dl/claim/';
const instructorRole = 'http://purl.imsglobal.org/vocab/lis/v2/membership#Instructor';
const learnerRole = 'http://purl.imsglobal.org/vocab/lis/v2/membership#Learner';
// The role combinations that Canvas itself sends (lib/lti/substitutions_helper.rb):
// a teaching assistant carries the plain Instructor role as well.
const canvasRoles = {
  instructor: [instructorRole],
  ta: ['http://purl.imsglobal.org/vocab/lis/v2/membership/Instructor#TeachingAssistant', instructorRole],
  testuser: [learnerRole, 'http://purl.imsglobal.org/vocab/lti/system/person#TestUser'],
  spoof: ['https://example.invalid/vocab#Instructor']
};
const placements = new Map();
const htmlEscape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const send = (res, code, body, headers = {}) => { res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...headers }); res.end(body); };
const landing = (title, body) => '<!doctype html><html lang="en"><meta charset="utf-8"><title>' + htmlEscape(title) + '</title><style>body{font:16px system-ui;margin:3rem auto;max-width:960px;padding:0 1rem}a{color:#2158a5}li{margin:.6rem 0}</style><h1>' + htmlEscape(title) + '</h1>' + body + '</html>';
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const decode = text => JSON.parse(Buffer.from(text, 'base64url').toString());
async function parseBody(req) {
  let content = '';
  for await (const chunk of req) {
    content += chunk;
    if (content.length > 200000) throw new Error('Too large');
  }
  return new URLSearchParams(content);
}
function formPost(url, params) {
  const inputs = Object.entries(params).map(([name, value]) => '<input type="hidden" name="' + htmlEscape(name) + '" value="' + htmlEscape(value) + '">').join('');
  return landing('Completing Canvas LTI launch', '<p>Posting a signed LTI launch to the link bridge.</p><form id="lti-post" method="post" action="' + htmlEscape(url) + '">' + inputs + '<button>Continue</button></form><script>document.getElementById("lti-post").submit()</script>');
}
function hintFrom(url) {
  return {
    role: url.searchParams.get('role') || 'student',
    user: url.searchParams.get('user') || (url.searchParams.get('role') === 'instructor' ? 'teacher-1' : 'student-1'),
    course: url.searchParams.get('course') || 'course-a',
    link: url.searchParams.get('link') || 'sim-activity-a',
    placement: url.searchParams.get('placement') || '',
    kind: url.searchParams.get('kind') || 'resource',
    bad: url.searchParams.get('bad') || '',
    customLink: url.searchParams.get('customLink') || '',
    sectionIds: url.searchParams.get('sectionIds'),
    canvasId: url.searchParams.get('canvasId'),
    storage: url.searchParams.get('storage')||'',
    missing: url.searchParams.get('missing') || '',
    deployment: url.searchParams.get('deployment') || 'sim-deployment'
  };
}
async function makeToken(query) {
  const hint = decode(query.get('login_hint'));
  const bad = hint.bad;
  const deep = hint.kind === 'deep';
  const now = Math.floor(Date.now() / 1000);
  const custom = deep || hint.kind === 'dashboard' || hint.missing === 'custom' ? undefined : { bridge_link_id: hint.customLink || hint.link, ...(hint.sectionIds!==null?{bridge_section_ids:hint.sectionIds}:{}),...(hint.canvasId!==null?{bridge_canvas_user_id:hint.canvasId}:{}) };
  const claims = {
    nonce: query.get('nonce'),
    [claim + 'target_link_uri']: bad==='target'?'https://wrong.example/launch':bridge+'/lti/launch',
    [claim + 'version']: '1.3.0',
    [claim + 'message_type']: deep ? 'LtiDeepLinkingRequest' : 'LtiResourceLinkRequest',
    [claim + 'deployment_id']: bad === 'deployment' ? 'unknown-deployment' : hint.deployment,
    [claim + 'context']: { id: hint.course, title: 'Simulated ' + hint.course },
    [claim + 'resource_link']: { id: deep ? 'instructor-deep-link' : hint.kind === 'dashboard' ? 'instructor-dashboard' : 'resource:' + hint.course + ':' + (hint.placement || hint.link) },
    [claim + 'roles']: canvasRoles[hint.role] || [learnerRole],
    ...(custom ? { [claim + 'custom']: custom } : {}),
    ...(deep ? { [deepClaim + 'deep_linking_settings']: { deep_link_return_url: hint.bad === 'return' ? 'https://attacker.invalid/steal' : issuer + '/return', data: encode({ course: hint.course, user: hint.user }), accept_types: ['ltiResourceLink'], accept_presentation_document_targets: ['iframe', 'window'] } } : {})
  };
  if (hint.missing !== 'identity') { claims.name = hint.user + ' (Simulated)'; claims.email = hint.user + '@example.invalid'; }
  const key = await importJWK(bad === 'signature' ? keys.alternate.privateJwk : keys.platform.privateJwk, 'RS256');
  const jwt = new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: 'simulator-test-v1' })
    .setIssuer(bad === 'issuer' ? 'https://invalid-issuer.invalid' : issuer)
    .setSubject(hint.user)
    .setAudience(bad === 'audience' ? 'wrong-client' : client)
    .setIssuedAt(bad === 'expired' ? now - 1800 : now)
    .setExpirationTime(bad === 'expired' ? now - 1200 : now + 300);
  return jwt.sign(key);
}
const app = createServer(async (req, res) => {
  const url = new URL(req.url, issuer);
  try {
    if (url.pathname.match(/^\/api\/v1\/courses\/[^/]+\/enrollments$/)) {
      if (req.headers.authorization !== 'Bearer simulator-canvas-api-token') return send(res,401,'Unauthorized');
      const course=url.pathname.split('/')[4],user=url.searchParams.get('user_id');
      if (user==='api-down') return send(res,503,'Canvas temporarily unavailable');
      if (user==='api-redirect') return send(res,302,'',{Location:'http://localhost:9999/stolen'});
      const sectionIds=user==='api-multi'?['section-z','section-a']:user==='api-empty'?[]:user==='api-1'?['section-api']:[];
      const rows=sectionIds.map((id,i)=>({id:i+1,user_id:user,course_id:course,course_section_id:id,enrollment_state:'active'}));
      // Deliberate irrelevant enrollment must not be included in the result.
      rows.push({id:999,user_id:'different-user',course_id:course,course_section_id:'unrelated-section',enrollment_state:'active'});
      return send(res,200,JSON.stringify(rows),{'Content-Type':'application/json'});
    }
    if(url.pathname==='/storage-frame'){
      const requested=url.searchParams.get('mode')||'normal';
      const mode=['normal','timeout','deny','bad-id','bad-key','bad-proof','wrong-source','wrong-origin','relay'].includes(requested)?requested:'normal';
      const script=`const mode=${JSON.stringify(mode)}, tool=${JSON.stringify(new URL(bridge).origin)}, store=new Map();
      addEventListener('message',e=>{
        const m=e.data;if(e.origin!==tool||!m||typeof m.key!=='string')return;
        if(mode==='timeout')return;
        if(mode==='relay'){e.source.postMessage(m,e.origin);return;}
        const reply={subject:m.subject+'.response',message_id:m.message_id,key:m.key};
        if(mode==='deny'){reply.error={code:'denied'};}
        else if(m.subject==='lti.put_data'){if(m.value===null)store.delete(m.key);else store.set(m.key,m.value);reply.value=m.value;}
        else if(m.subject==='lti.get_data'){reply.value=store.get(m.key)||null;}
        else return;
        if(mode==='bad-id')reply.message_id='wrong';
        if(mode==='bad-key')reply.key='wrong';
        if(mode==='bad-proof'&&m.subject==='lti.get_data')reply.value='A'.repeat(27);
        if(mode==='wrong-source'||mode==='wrong-origin'){
          // Relay to a different sibling or parent: matching data cannot satisfy source/origin checks.
          window.parent.postMessage({reply,relay:mode},'http://127.0.0.1:8790');return;
        }
        e.source.postMessage(reply,e.origin);
      });`;
      return send(res,200,landing('Platform storage','<script>'+script+';addEventListener("message",e=>{if(mode==="relay"&&e.origin==="http://127.0.0.1:8790"&&e.data?.reply)parent.frames.activity.postMessage(e.data.reply,tool);});</script>'));
    }
    if (url.pathname === '/health') return send(res, 200, JSON.stringify({ ok: true }), { 'Content-Type': 'application/json' });
    if (url.pathname === '/jwks') return send(res, 200, JSON.stringify({ keys: [keys.platform.publicJwk] }), { 'Content-Type': 'application/json' });
    if (url.pathname === '/start') {
      const hint = hintFrom(url);
      const target = new URL('/lti/login', bridge);
      target.searchParams.set('iss', issuer);
      target.searchParams.set('client_id', client);
      target.searchParams.set('target_link_uri', bridge + '/lti/launch');
      target.searchParams.set('login_hint', encode(hint));
      target.searchParams.set('lti_message_hint', 'simulator-message');
      if(hint.storage)target.searchParams.set('lti_storage_target','post_message_forwarding');
      return send(res, 302, '', { Location: target.toString() });
    }
    if (url.pathname === '/authorize') {
      if (!url.searchParams.get('nonce') || !url.searchParams.get('state') || !url.searchParams.get('login_hint')) return send(res, 400, 'Missing OIDC request parameters');
      const token = await makeToken(url.searchParams);
      const hint=decode(url.searchParams.get('login_hint'));
      return send(res, 200, formPost(url.searchParams.get('redirect_uri'), { id_token: token, state: url.searchParams.get('state'), ...(hint.storage?{lti_storage_target:'post_message_forwarding'}:{}) }));
    }
    if (url.pathname === '/return' && req.method === 'POST') {
      const post = await parseBody(req);
      const token = post.get('JWT');
      if (!token) return send(res, 400, 'Missing Deep Linking JWT');
      const set = createRemoteJWKSet(new URL('/lti/jwks', bridge));
      const verified = await jwtVerify(token, set, { issuer: client, audience: issuer, algorithms: ['RS256'] });
      const items = verified.payload[deepClaim + 'content_items'];
      const original = decode(verified.payload[deepClaim + 'data']);
      if (!Array.isArray(items) || items.some(x => x.type !== 'ltiResourceLink' || !x.custom?.bridge_link_id)) return send(res, 400, 'Invalid content items');
      const list = placements.get(original.course) || [];
      for (const item of items) list.push({ title: item.title, link: item.custom.bridge_link_id, course: original.course });
      placements.set(original.course, list);
      return send(res, 200, landing('Link inserted into simulated Canvas', '<p>Deep Linking response verified and activity saved in simulated course ' + htmlEscape(original.course) + '.</p><a href="/">Simulator home</a>' +
        // Canvas's own return page hands the link to window.opener || window.parent.
        // Returned from a separate tab, that message reaches nobody.
        '<script>(window.opener||window.parent).postMessage({subject:"LtiDeepLinkingResponse"},"*")</script>'));
    }
    if (url.pathname === '/links') return send(res, 200, JSON.stringify(Object.fromEntries(placements)), { 'Content-Type': 'application/json' });
    if (url.pathname === '/activity') {
      const params = Object.fromEntries(url.searchParams);
      return send(res, 200, landing('External activity opened', '<p>Destination arrived. Pseudonymous URL parameters:</p><pre>' + htmlEscape(JSON.stringify(params, null, 2)) + '</pre>'));
    }
    if (url.pathname === '/') {
      const sample = [
        ['Instructor dashboard', '/start?role=instructor&kind=dashboard'],
        ['Instructor Deep Linking', '/start?role=instructor&kind=deep'],
        ['Student 1 · Activity A', '/start?role=student&user=student-1&link=sim-activity-a'],
        ['Student 2 · Activity A', '/start?role=student&user=student-2&link=sim-activity-a'],
        ['Student 1 · Activity B', '/start?role=student&user=student-1&link=sim-activity-b'],
        ['Student 1 · Course B', '/start?role=student&user=student-1&course=course-b&link=sim-activity-c']
      ];
      for (const [course, links] of placements) for (const item of links) sample.push([course + ' · ' + item.title, '/start?role=student&user=student-1&course=' + encodeURIComponent(course) + '&link=' + encodeURIComponent(item.link)]);
      return send(res, 200, landing('Canvas simulator (test keys only)', '<p>Launches use real OIDC initiation and RS256 LTI tokens. All users, courses, and activity destinations are simulated.</p><ul>' + sample.map(([title, href]) => '<li><a href="' + htmlEscape(href) + '">' + htmlEscape(title) + '</a></li>').join('') + '</ul>'));
    }
    return send(res, 404, 'Unknown simulator route');
  } catch (err) {
    console.error('Simulator error:', err.message);
    return send(res, 500, 'Simulation error: ' + htmlEscape(err.message));
  }
});
app.listen(port, 'localhost', () => console.log('Simulated Canvas platform at ' + issuer));
// Distinct site (127.0.0.1 versus localhost), loopback-only. No public demo service.
createServer((req,res)=>{
 const u=new URL(req.url,'http://127.0.0.1:8790');
 const mode=u.searchParams.get('mode')||'normal';
 const query=new URLSearchParams({storage:'1',...(u.searchParams.get('link')?{link:u.searchParams.get('link')}:{}),user:u.searchParams.get('user')||'embedded-student',sectionIds:'42',...(u.searchParams.get('kind')==='deep'?{kind:'deep',role:'instructor'}:{})});
 const frame=issuer+'/storage-frame?mode='+encodeURIComponent(mode);
 const launch=issuer+'/start?'+query.toString();
 const malicious=['wrong-source','wrong-origin'].includes(mode)?'<iframe title="Wrong source" name="relay" src="'+issuer+'/storage-frame?mode=relay"></iframe><script>addEventListener("message",e=>{if(e.origin!=="'+issuer+'"||e.source!==frames.post_message_forwarding||!e.data?.reply)return;if(e.data.relay==="wrong-source")frames.relay.postMessage({reply:e.data.reply},"'+issuer+'");else frames.activity.postMessage(e.data.reply,"'+new URL(bridge).origin+'");});</script>':'';
 send(res,200,landing('Cross-site simulated Canvas','<iframe title="Storage" name="post_message_forwarding" src="'+htmlEscape(frame)+'"></iframe><iframe title="LTI activity" name="activity" src="'+htmlEscape(launch)+'" width="900" height="700"></iframe><p id="canvas-status"></p><script>addEventListener("message",e=>{if(e.origin==="'+issuer+'"&&e.data?.subject==="LtiDeepLinkingResponse")document.getElementById("canvas-status").textContent="Canvas received the activity";});</script>'+malicious));
}).listen(8790,'127.0.0.1');

// A destination on an origin that is NOT one of the Canvas origins, as every real
// activity is. The other seeded activities live on the simulator's own origin, which
// hides anything that treats Canvas addresses and activity addresses alike.
createServer((req,res)=>{
 const u=new URL(req.url,'http://127.0.0.1:8791');
 send(res,200,landing('External activity opened','<p>Separate-origin destination.</p><pre>'+htmlEscape(JSON.stringify(Object.fromEntries(u.searchParams)))+'</pre>'));
}).listen(8791,'127.0.0.1');
