/** Public, non-secret Canvas developer-key configuration. No service scopes. */
export function canvasDeveloperKey(baseUrl:string,requestUserId=false) {
  const origin=new URL(baseUrl);
  if(origin.protocol!=='https:' || origin.username || origin.password || origin.pathname!=='/' || origin.search || origin.hash ||
     ['localhost','127.0.0.1','[::1]'].includes(origin.hostname))throw new Error('An approved public HTTPS origin is required');
  const launch=new URL('/lti/launch',origin).toString();
  const text='LTI Link Bridge (test only)';
  return {
    title:text,description:'Synthetic-account LTI launch and pseudonymous activity redirect pilot.',
    oidc_initiation_url:new URL('/lti/login',origin).toString(),
    target_link_uri:launch,redirect_uris:[launch],
    public_jwk_url:new URL('/lti/jwks',origin).toString(),
    scopes:[],custom_fields:{bridge_section_ids:'$Canvas.course.sectionIds',...(requestUserId?{bridge_canvas_user_id:'$Canvas.user.id'}:{})},
    extensions:[{domain:origin.hostname,tool_id:'lti-link-bridge-test',platform:'canvas.instructure.com',
      privacy_level:'anonymous',settings:{text,placements:[
        {placement:'course_navigation',text:'LTI Link Bridge',message_type:'LtiResourceLinkRequest',target_link_uri:launch,enabled:true,visibility:'admins',default:'disabled',windowTarget:'_blank'},
        ...['assignment_selection','link_selection'].map(placement=>({placement,text,message_type:'LtiDeepLinkingRequest',target_link_uri:launch,enabled:true,selection_width:800,selection_height:600}))
      ]}}]
  };
}
/** Only consume the signed custom claim; unresolved substitutions are not IDs. */
export function signedSectionIds(raw:unknown):string[]|null {
  if(typeof raw!=='string'||raw.length>4096)return null;
  if(!raw.trim())return [];
  const ids=raw.split(',').map(x=>x.trim());
  if(ids.length>100 || ids.some(id=>!/^\d{1,30}$/.test(id)))return null;
  return [...new Set(ids)].sort();
}
/** The numeric Canvas user ID from the signed custom claim, or null. */
export function signedUserId(raw:unknown):string|null {
  return typeof raw==='string' && /^\d{1,30}$/.test(raw) ? raw : null;
}
