// Run against a disposable local database only, never the user's workspace.
import assert from 'node:assert/strict';
const base = process.env.TEST_BASE || 'http://127.0.0.1:8788';
let cookie = '';
async function call(path, method = 'GET', body, extra = {}, retry = 0) {
  let response;
  try {
    response = await fetch(base + path, { signal: AbortSignal.timeout(15_000), method, headers: { 'Content-Type': 'application/json', Connection: 'close', ...(cookie ? { Cookie: cookie } : {}), ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (error) {
    if (retry < 3) { await new Promise(resolve => setTimeout(resolve, 250)); return call(path, method, body, extra, retry + 1); }
    throw error;
  }
  const text = await response.text(); if(response.status===503 && text.startsWith('Your worker restarted') && retry<3) return call(path,method,body,extra,retry+1); let data; try { data = JSON.parse(text); } catch { data = {error:text}; }
  return { status: response.status, data, cookie: response.headers.get('set-cookie') };
}
for (const [path, method] of [['/api/configuration','GET'],['/api/data','GET'],['/api/data','POST'],['/api/answer','POST'],['/api/transcript/refine','POST'],['/api/import','POST'],['/api/connection','POST'],['/api/transcribe','POST']]) {
  assert.equal((await call(path, method, method === 'POST' ? {} : undefined)).status, 401, `${path} rejects unauthenticated/spoofed requests`);
}
assert.equal((await call('/api/data','GET',undefined,{'oai-authenticated-user-id':'spoof','oai-authenticated-user-email':'spoof@example.com'})).status,401);
assert.equal((await call('/api/auth','POST',{username:'admin',password:'wrong'})).status,401);
assert.equal((await call('/api/auth','POST',{username:'admin',password:'admin'},{Origin:'https://untrusted.invalid'})).status,403);
let result=await call('/api/auth','POST',{username:'admin',password:'admin'});
assert.equal(result.status,200);
assert.match(result.cookie,/HttpOnly/);assert.match(result.cookie,/SameSite=Strict/);
cookie=result.cookie.split(';')[0];
assert.equal((await call('/api/auth')).data.username,'admin');
result=await call('/api/data');assert.equal(result.status,200);assert.ok(!JSON.stringify(result.data).includes('apiKey'));
const configuration=await call('/api/configuration');assert.equal(configuration.status,200);assert.equal(typeof configuration.data.defaults.ai.apiKey,'string','Signed-in settings may read the project key');
assert.equal(result.data.data.sessions.length,0,'Use a fresh isolated database');
if(process.env.TEST_PROJECT_CONFIG==='1') { assert.equal(result.data.aiReady,true); assert.equal(result.data.asrMode,'realtime'); }
const doc={id:crypto.randomUUID(),name:'账号迁移测试',content:'改密后仍应保留',kind:'resume',tags:'',updatedAt:new Date().toISOString()};
assert.equal((await call('/api/data','POST',{kind:'documents',record:doc})).status,200);
assert.equal((await call('/api/auth','PATCH',{username:'regression-admin',currentPassword:'wrong',newPassword:'regression-pass-42'})).status,400);
assert.equal((await call('/api/auth','PATCH',{username:'regression-admin',currentPassword:'admin',newPassword:'regression-pass-42'})).status,200);
assert.equal((await call('/api/data')).status,401,'Old session revoked after password change');
cookie='';
assert.equal((await call('/api/auth','POST',{username:'admin',password:'admin'})).status,401);
result=await call('/api/auth','POST',{username:'regression-admin',password:'regression-pass-42'});assert.equal(result.status,200);
cookie=result.cookie.split(';')[0];
assert.equal((await call('/api/data')).data.data.documents[0].id,doc.id,'Renaming preserves workspace');
assert.equal((await call('/api/auth','DELETE')).status,200);
assert.equal((await call('/api/data')).status,401,'Logout revokes cookie on server');
console.log('PASS: login, incorrect password, CSRF, all API authentication, spoofed identity rejection, HttpOnly cookie, project configuration detection, password change, old-session revocation, rename preserves data, logout.');
