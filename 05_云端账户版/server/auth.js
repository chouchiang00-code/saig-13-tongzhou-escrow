// 业务账号只由同舟会话识别。请求中的 role、userId 和余额不参与身份判断。
const PBKDF2_ROUNDS=100000;
const rawHex=s=>Uint8Array.from(s.match(/../g)||[],v=>parseInt(v,16));
async function keyed(env,value) {
  if(!env.TZ_PEPPER||env.TZ_PEPPER.length<48) throw unavailable();
  const key=await crypto.subtle.importKey('raw',bytes(env.TZ_PEPPER),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return hex(await crypto.subtle.sign('HMAC',key,bytes(value)));
}
function accountName(value) {
  const name=clean(value,24,'账号').normalize('NFKC');
  validate(/^[a-zA-Z0-9_\u4e00-\u9fff]{2,20}$/u.test(name),'账号需为 2 至 20 位汉字、字母、数字或下划线。');
  return {handle:name.toLowerCase(),display:name};
}
function checkPassword(p,handle) {
  validate(typeof p==='string' && p.length>=12 && p.length<=128 && p.trim().length>=10 &&
    p.toLowerCase()!==handle && new Set(Array.from(p)).size>=4,'请使用 12 至 128 位密码，避免使用账号或单一重复字符。');
}
async function passwordHash(env,password,salt) {
  // Workers 的 Web Crypto 限制单次 PBKDF2 为十万轮。盐独立生成，额外密钥只在运行环境中。
  const key=await crypto.subtle.importKey('raw',bytes(password),'PBKDF2',false,['deriveBits']);
  const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt:rawHex(salt),hash:'SHA-256',iterations:PBKDF2_ROUNDS},key,256);
  return keyed(env,'pw:v1:'+hex(bits));
}
function matches(x,y) {
  if(typeof x!=='string'||typeof y!=='string'||x.length!==64||y.length!==64)return false;
  let diff=0;for(let i=0;i<64;i++) diff|=x.charCodeAt(i)^y.charCodeAt(i);
  return diff===0;
}
function sessionCookie(ctx,value) {
  const dev=ctx.env.LOCAL_ONLY===true;
  const name=dev?'tz_local':'__Host-tz4';
  return name+'='+value+'; HttpOnly; SameSite=Lax; Path=/; Max-Age='+(value?SESSION_TTL/1000:0)+(dev?'':'; Secure');
}
async function sessionDigest(ctx) {
  const name=ctx.env.LOCAL_ONLY===true?'tz_local':'__Host-tz4';
  const pair=(ctx.req.headers.get('Cookie')||'').split(';').map(v=>v.trim()).find(s=>s.startsWith(name+'='));
  const value=pair?.slice(name.length+1);
  return value&&/^[a-f0-9]{64}$/.test(value)?sha(value):'';
}
async function identify(ctx) {
  const digest=await sessionDigest(ctx);
  const member=digest&&await first(ctx.db,`SELECT m.id,m.display,m.handle,m.is_admin,m.created,m.auth_version
    FROM sessions s JOIN members m ON s.user_id=m.id AND s.version=m.auth_version WHERE s.digest=? AND s.expires>?`,digest,ctx.at);
  requireTrue(member,401,'LOGIN','请重新登录。');
  const expected=ctx.req.headers.get('X-Account');
  requireTrue(!expected||expected===member.id,409,'SWITCHED','当前账号已经变化，请重新登录。');
  ctx.user=member;ctx.digest=digest;
}
function stillSigned(ctx) {
  return guard(ctx.db,`EXISTS(SELECT 1 FROM sessions s JOIN members m ON m.id=s.user_id
    WHERE s.digest=? AND m.id=? AND s.version=m.auth_version AND s.expires>?)`,ctx.digest,ctx.user.id,ctx.at);
}
async function signIn(ctx,op,b) {
  const {db,env,at}=ctx;
  if(op==='logout'){
    if(ctx.req.headers.has('X-Account'))await identify(ctx);
    const digest=await sessionDigest(ctx);
    if(digest)await stmt(db,'DELETE FROM sessions WHERE digest=?',digest).run();
    return success({}, {'Set-Cookie':sessionCookie(ctx,'')});
  }
  const change=op==='password';
  if(change)await identify(ctx);
  const {handle,display}=change?ctx.user:accountName(b.username);
  const ip=ctx.req.headers.get('CF-Connecting-IP')||'site';
  await limited(ctx,'auth',ip,ip==='site'?120:45,300);
  await limited(ctx,'entry',handle,15,300);
  if(op==='register') await limited(ctx,'new',ip,ip==='site'?80:12,3600);
  validate(typeof b.password==='string' && b.password.length<=128,'请输入有效密码。');
  if(op!=='login')checkPassword(b.password,handle);
  const token=rand(),digest=await sha(token);
  const recovery=rand(20),salt=rand(16);
  const resetHash=await keyed(env,'recovery:'+recovery);
  const sql=(q,...a)=>stmt(db,q,...a);
  const batch=[
    sql('DELETE FROM sessions WHERE digest IN (SELECT digest FROM sessions WHERE expires<=? LIMIT 40)',at),
    sql('DELETE FROM rate_windows WHERE key IN (SELECT key FROM rate_windows WHERE expires<=? LIMIT 40)',at)
  ];
  let id,version=1;
  if(op==='register') {
    id=rand(16);
    const verifier=await passwordHash(env,b.password,salt),grant=rand(16);
    validate(!/^(admin|administrator|system|平台管理员|管理员|同舟官方|系统|官方客服)$/.test(handle),'请换一个普通用户账号。');
    batch.push(
      sql(`INSERT INTO members(id,handle,display,salt,verifier,recovery_hash,created) VALUES(?,?,?,?,?,?,?)`,
        id,handle,display,salt,verifier,resetHash,at),
      sql('INSERT INTO accounts(user_id,available,frozen) VALUES(?,100,0)',id),
      sql("INSERT INTO events(id,actor,kind,note,at) VALUES(?,?,'grant','注册领取 100 虚拟积分',?)",grant,id,at),
      sql(`INSERT INTO journal(event_id,user_id,before_available,delta_available,available,before_frozen,delta_frozen,frozen)
        VALUES(?,?,0,100,100,0,0,0)`,grant,id)
    );
  } else {
    const row=await first(db,'SELECT id,verifier,salt,recovery_hash,auth_version FROM members WHERE handle=?',handle);
    if(op==='reset') {
      const code=String(b.recovery||'').trim().replace(/[\s-]/g,'').toLowerCase();
      const hash=await keyed(env,'recovery:'+code);
      requireTrue(row&&matches(hash,row.recovery_hash),401,'RECOVERY','账号或恢复码错误。');
    } else {
      const pwd=change?b.currentPassword:b.password;
      validate(typeof pwd==='string'&&pwd.length<=128,'请填写当前密码。');
      const actual=await passwordHash(env,pwd,row?.salt||rand(16));
      requireTrue(row&&matches(actual,row.verifier),401,'CREDENTIAL','账号或密码不正确。');
    }
    id=row.id;version=row.auth_version;
    batch.push(guard(db,'EXISTS(SELECT 1 FROM members WHERE id=? AND auth_version=?)',id,version));
    if(op!=='login') {
      if(change)batch.push(stillSigned(ctx));
      const verifier=await passwordHash(env,b.password,salt);
      batch.push(sql('UPDATE members SET salt=?,verifier=?,recovery_hash=?,auth_version=auth_version+1 WHERE id=?',salt,verifier,resetHash,id),
        sql('DELETE FROM sessions WHERE user_id=?',id));
      version++;
    }
  }
  const prior=await sessionDigest(ctx);
  if(prior)batch.push(sql('DELETE FROM sessions WHERE digest=?',prior));
  batch.push(sql('INSERT INTO sessions(digest,user_id,version,expires,created) VALUES(?,?,?,?,?)',digest,id,version,at+SESSION_TTL,at),
    sql('DELETE FROM sessions WHERE digest IN (SELECT digest FROM sessions WHERE user_id=? AND digest<>? ORDER BY created DESC LIMIT -1 OFFSET 7)',id,digest));
  try{await db.batch(batch);}
  catch(e){if(isConstraint(e)) conflict(false,op==='register'?'该账号已被使用，请换一个账号或直接登录。':'安全设置已更新，请重新登录。');throw e;}
  return success(op==='login'?{}:{recovery:recovery.match(/.{5}/g).join('-')},{'Set-Cookie':sessionCookie(ctx,token)});
}
// 在站点所有者的本机运行授权工具。首个注册用户不享有任何特殊权限。
async function appoint(ctx,b) {
  const {db,env,at}=ctx;
  const ip=ctx.req.headers.get('CF-Connecting-IP')||'site';
  await limited(ctx,'grant',ip,10,900);
  const key=ctx.req.headers.get('X-Owner-Code')||'';
  allowed(key.length===64&&matches(await sha(key),env.TZ_OWNER_SHA256),'授权无效。');
  validate(tokenId(b.memberId),'请复制账号设置中的完整账户编号。');
  const row=await first(db,'SELECT id,display FROM members WHERE id=?',b.memberId);
  requireTrue(row,404,'NOT_FOUND','找不到该账户。');
  if(b.preview===true)return success({display:row.display});
  validate(b.confirm===row.display,'账号确认不匹配。');
  const open=await first(db,"SELECT 1 FROM tasks WHERE (requester=? OR helper=?) AND state NOT IN ('released','refunded') LIMIT 1",row.id,row.id);
  conflict(!open,'该账号仍有未结订单，请先完成这些订单或使用独立新账号。');
  try{
    await db.batch([
      guard(db,"NOT EXISTS(SELECT 1 FROM tasks WHERE (requester=? OR helper=?) AND state NOT IN ('released','refunded'))",row.id,row.id),
      stmt(db,'INSERT INTO admin_grants(slot,user_id,granted) VALUES(1,?,?)',row.id,at),
      stmt(db,'UPDATE members SET is_admin=1,auth_version=auth_version+1 WHERE id=?',row.id),
      stmt(db,'DELETE FROM sessions WHERE user_id=?',row.id)
    ]);
  } catch(e){if(isConstraint(e))conflict(false,'本服务已绑定管理员，无法重复领取。');throw e;}
  return success({display:row.display});
}
