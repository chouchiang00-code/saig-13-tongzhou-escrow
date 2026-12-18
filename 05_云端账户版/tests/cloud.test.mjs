import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {environment,serve} from '../dev.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
const base='http://127.0.0.1:8413';
const start=Date.parse('2026-06-15T15:59:00Z');
const pass='Test-only 13! Clear Example';
const newcode=()=>randomBytes(32).toString('hex');
const client=(s)=>{
  let cookie='',account='';
  async function request(route,data,headers={},status=200) {
    const r=await s.e.fetch(new Request(base+'/api/'+route,{method:data?'POST':'GET',headers:{
      'Content-Type':'application/json','X-Tongzhou':'4',Origin:base,cookie,...(account?{'X-Account':account}:{}),...headers},
      body:data?JSON.stringify(data):undefined}));
    if(r.headers.has('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];
    const j=await r.json();
    if(status!==0)assert.equal(r.status,status,route+' '+JSON.stringify(j).slice(0,350));
    if(j.me)account=j.me.id;
    return {...j,status:r.status};
  }
  const auth=(route,username,password=pass,status=200)=>request(route,{username,password},{},status);
  const register=async(name)=>{const result=await auth('register',name);await request('board');return result.recovery;};
  const login=async(name,password=pass)=>{await auth('login',name,password);await request('board');};
  const act=(op,data={},status=200)=>request('act',{op,requestId:randomUUID(),...data},{},status);
  const create=(amount=12,seconds=900,extra={},status=200)=>act('create',{title:'代取一份资料',amount,seconds,...extra},status);
  const wallet=async()=>{const w=(await request('wallet')).wallet;return [w.available,w.frozen,w.spent,w.received];};
  return {request,auth,act,register,login,wallet,create,get cookie(){return cookie;},get account(){return account;}};
};
function setup(t){
  const s={owner:newcode(),time:start,errors:[]};
  s.options={owner:s.owner,clock:()=>s.time,onError:e=>s.errors.push(e)};
  s.e=environment(':memory:',s.options);
  t.after(()=>{s.e.close();assert.deepEqual(s.errors,[]);});
  s.a=client(s);s.b=client(s);s.c=client(s);s.admin=client(s);
  s.enroll=(memberId,confirm,status=200)=>s.admin.request('appoint',{memberId,confirm},{'X-Owner-Code':s.owner},status);
  s.withAdmin=async()=>{
    await s.admin.register('复核专员');await s.enroll(s.admin.account,'复核专员');await s.admin.login('复核专员');
  };
  s.people=async()=>{await s.a.register('测试同学甲');await s.b.register('测试同学乙');};
  s.audit=async()=>{const r=await s.admin.request('audit');assert.ok(r.balanced,JSON.stringify(r.stats));return r.stats;};
  return s;
}
test('01 并发注册规范化账号，唯一赠分，未登录和越权访问受限',async t=>{
  const s=setup(t),{a,b}=s;
  await a.request('wallet',undefined,{},401);
  const results=await Promise.all([a.auth('register','Ｂob',pass,0),b.auth('register','bob',pass,0)]);
  assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
  const who=results[0].ok?a:b;
  assert.deepEqual(await who.wallet(),[100,0,0,0]);
  const x=await who.request('wallet');assert.equal(x.entries.length,1);assert.equal(x.entries[0].kind,'grant');
  assert.equal(x.me.admin,false);assert.equal(JSON.stringify(x).includes('verifier'),false);
  const m=s.e.sql.prepare('SELECT * FROM members').get();
  assert.equal(m.handle,'bob');assert.equal(m.verifier.length,64);assert.ok(!JSON.stringify(m).includes(pass));
  assert.notEqual(s.e.sql.prepare('SELECT digest FROM sessions').get().digest,who.cookie.split('=')[1]);
  await who.request('audit',undefined,{},403);await who.request('wallet?all=1',undefined,{},403);
  await who.request('board?tab=admin',undefined,{},403);
});
test('02 退出、错误密码、改密、一次性恢复码与旧设备失效',async t=>{
  const s=setup(t),{a,b,c}=s;const first=await a.register('Tester');
  await b.auth('login','Tester','incorrect',401);await b.login('tester');
  await a.create(8);
  const next=await a.request('password',{currentPassword:pass,password:'Second pass 1234!'});
  await b.request('board',undefined,{},401);
  await b.request('reset',{username:'tester',password:pass,recovery:first},{},401);
  await b.request('reset',{username:'tester',password:pass,recovery:next.recovery});
  await a.request('board',undefined,{},401);
  await c.request('reset',{username:'tester',password:pass,recovery:next.recovery},{},401);
  assert.deepEqual(await b.wallet(),[92,8,0,0]);
  const saved=b.cookie;await b.request('logout',{});
  await b.request('wallet',undefined,{cookie:saved},401);
  await c.login('tester');assert.deepEqual(await c.wallet(),[92,8,0,0]);
});
test('03 同源校验、过期会话和浏览器跨账号写入被阻止',async t=>{
  const s=setup(t);await s.people();const {a,b}=s;
  await a.request('act',{op:'create'},{Origin:'https://other.invalid'},403);
  await a.request('act',{op:'create'},{'Content-Type':'text/plain'},415);
  await a.request('act',{op:'create',title:'x'.repeat(120000)},{},413);
  await a.request('act',{op:'create'},{'X-Account':b.account},409);
  await a.request('wallet',undefined,{cookie:b.cookie},409);
  await a.create(1,20,{actor:b.account},400);
  await a.request('appoint',{memberId:a.account,confirm:'测试同学甲'},{'X-Owner-Code':newcode()},403);
  s.time+=8*86400000;await b.request('board',undefined,{},401);
});
test('04 自接、提前确认、代确认与无关用户查看订单全部拦截，收入可再发单',async t=>{
  const s=setup(t);await s.people();const {a,b,c}=s;await c.register('旁观用户');
  const {id}=await a.create(12);assert.deepEqual(await a.wallet(),[88,12,0,0]);
  assert.equal((await a.request('board?tab=lobby')).tasks.length,0);
  assert.equal((await b.request('board?tab=lobby')).tasks[0].id,id);
  await a.act('accept',{id},403);await b.act('accept',{id});
  await c.request('tasks/'+id,undefined,{},404);await c.act('deliver',{id,note:'冒名'},404);
  await a.act('confirm',{id},409);await a.act('deliver',{id,note:'冒名'},403);
  await b.act('deliver',{id,note:'已送到'});await b.act('confirm',{id},403);await a.act('confirm',{id});
  assert.deepEqual(await a.wallet(),[88,0,12,0]);assert.deepEqual(await b.wallet(),[112,0,0,12]);
  const second=await b.create(20);await a.act('accept',{id:second.id});
  await a.act('deliver',{id:second.id,note:'已交接'});await b.act('confirm',{id:second.id});
  assert.deepEqual(await b.wallet(),[92,0,20,12]);assert.deepEqual(await a.wallet(),[108,0,12,20]);
  assert.equal((await c.request('wallet')).entries.length,1);
});
test('05 争议状态跨日保持冻结，专职复核员裁决退款与放款，只能绑定一次',async t=>{
  const s=setup(t);await s.people();const {a,b,admin}=s;
  const {id}=await a.create(30);await s.enroll(a.account,'测试同学甲',409);
  await s.withAdmin();await s.enroll(b.account,'测试同学乙',409);
  await admin.create(5,120,{},403);
  await b.act('accept',{id});await b.act('dispute',{id,note:'地点变化'});
  s.time+=86400000;await a.create(11);assert.deepEqual(await a.wallet(),[59,41,0,0]);
  const dispute={id,note:'核实双方说明',decision:'refund'};
  await b.act('resolve',dispute,403);await a.act('confirm',{id},409);await admin.act('resolve',dispute);
  assert.equal((await a.request('board')).wallet.used,11);
  assert.deepEqual(await a.wallet(),[89,11,0,0]);
  const o=await a.create(7);await b.act('accept',{id:o.id});await b.act('deliver',{id:o.id,note:'到达'});
  await a.act('dispute',{id:o.id,note:'待核查'});await admin.act('resolve',{...dispute,id:o.id,decision:'release'});
  await admin.act('resolve',{...dispute,id:o.id},409);
  assert.deepEqual(await b.wallet(),[107,0,0,7]);await s.audit();
});
test('06 重放、多人抢单和并发确认，订单只冻结和结算一次',async t=>{
  const s=setup(t);await s.people();await s.c.register('备用接单人');
  const {a,b,c}=s;const requestId=randomUUID();
  const starts=await Promise.all(Array.from({length:6},()=>a.create(23,120,{requestId})));
  assert.equal(starts.filter(v=>!v.replay).length,1);
  const id=starts[0].id;await a.create(4,120,{requestId},409);
  const take=await Promise.all([b,c].map(w=>w.act('accept',{id},0)));
  assert.equal(take.filter(v=>v.ok).length,1);
  const winner=take[0].ok?b:c;
  await winner.act('deliver',{id,note:'完成'});
  const pays=await Promise.all(Array.from({length:10},()=>a.act('confirm',{id},0)));
  assert.equal(pays.filter(v=>v.ok).length,1);
  assert.deepEqual(await a.wallet(),[77,0,23,0]);assert.deepEqual(await winner.wallet(),[123,0,0,23]);
  assert.equal(s.e.sql.prepare("SELECT count(*) n FROM events WHERE kind='release'").get().n,1);
  assert.equal(s.e.sql.prepare("SELECT count(*) n FROM journal WHERE event_id IN(SELECT id FROM events WHERE kind='release')").get().n,2);
});
test('07 限额约束按人和北京时间计算，原日未接订单退款不冲减新日用量',async t=>{
  const s=setup(t);await s.people();await s.withAdmin();
  const {a,b,admin}=s;
  await a.create(51,60,{},400);await a.act('limits',{single:8,daily:50},403);
  await admin.act('limits',{single:21,daily:32});
  await a.create(22,60,{},409);
  const o=await a.create(20,90);await a.create(12,120);
  await a.create(1,60,{},409);await b.create(17,60);
  s.time+=61000;await a.create(18,120);s.time+=29000;
  await b.act('accept',{id:o.id},409);
  const w=(await a.request('board')).wallet;
  assert.equal(w.used,18);assert.equal(w.remaining,14);assert.equal(w.frozen,30);
  assert.equal(w.returned,20);assert.equal(w.maxNext,14);await s.audit();
});
test('08 原子回滚第二个账户写入，重试相同请求只产生一笔收款',async t=>{
  const s=setup(t);await s.people();const {a,b}=s;
  const {id}=await a.create(19);await b.act('accept',{id});await b.act('deliver',{id,note:'交付'});
  s.e.sql.exec("CREATE TEMP TRIGGER test_failure BEFORE UPDATE ON accounts WHEN NEW.received>0 BEGIN SELECT RAISE(ABORT,'test rollback'); END;");
  const requestId=randomUUID();await a.act('confirm',{id,requestId},503);
  assert.match(s.errors.shift().message,/test rollback/);
  assert.deepEqual(await a.wallet(),[81,19,0,0]);assert.deepEqual(await b.wallet(),[100,0,0,0]);
  assert.equal((await a.request('tasks/'+id)).order.state,'delivered');
  s.e.sql.exec('DROP TRIGGER test_failure;');await a.act('confirm',{id,requestId});
  assert.ok((await a.act('confirm',{id,requestId})).replay);
  assert.deepEqual(await b.wallet(),[119,0,0,19]);
});
test('09 同一用户同时发起多单不突破额度，两个用户各自计算',async t=>{
  const s=setup(t);await s.people();const {a,b}=s;
  const rows=await Promise.all(Array.from({length:9},()=>a.create(20,70,{},0)));
  assert.equal(rows.filter(x=>x.ok).length,4);
  assert.deepEqual(await a.wallet(),[20,80,0,0]);assert.deepEqual(await b.wallet(),[100,0,0,0]);
  await b.create(50);assert.deepEqual(await b.wallet(),[50,50,0,0]);
  s.time+=70000;
  assert.deepEqual(await a.wallet(),[100,0,0,0]);
  assert.equal((await a.request('wallet')).entries.length,9);
});
const samplePhoto='data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD8qqKKKAP/2Q==';
test('10 图片凭证限制查看范围，错误照片不入库，不相关用户不可访问',async t=>{
  const s=setup(t);await s.people();await s.c.register('观众同学');
  const {a,b,c}=s;
  const {id}=await a.create(14);await b.act('accept',{id});
  await b.act('deliver',{id,note:'不正确',photo:'data:image/png;base64,AAAA'},400);
  const photo=samplePhoto;
  await b.act('deliver',{id,note:'请核对',photo});
  const d=await a.request('tasks/'+id);const event=d.events.at(-1);
  const image=async f=>s.e.fetch(new Request(base+'/api/photo/'+event.id,{headers:{cookie:f.cookie}}));
  assert.equal(event.photo,1);assert.equal(event.image_key,undefined);
  assert.equal((await image(c)).status,404);
  for(const viewer of [a,b]){
    const r=await image(viewer);assert.equal(r.status,200);assert.equal(r.headers.get('Content-Type'),'image/jpeg');
    assert.equal('data:image/jpeg;base64,'+Buffer.from(await r.arrayBuffer()).toString('base64'),photo);
  }
  s.e.sql.exec("UPDATE local_photos SET body=zeroblob(16)");
  const damaged=await image(a);assert.equal(damaged.status,503);assert.equal((await damaged.json()).code,'DATABASE');
});
test('11 真实 HTTP 的本机预演使用隔离数据库，重启仍保留账号、登录、订单和积分',async t=>{
  const parent=path.resolve(os.tmpdir()),folder=fs.mkdtempSync(path.join(parent,'tz4-http-'));
  const file=path.join(folder,'account.sqlite');
  let db=environment(file),h=await serve(db);
  t.after(async()=>{
    await h.stop();db.close();
    if(path.dirname(folder)!==parent||!path.basename(folder).startsWith('tz4-http-'))throw Error('测试目录异常。');
    fs.rmSync(folder,{recursive:true,force:true,maxRetries:3});
  });
  let cookie='';
  const call=async(p,data)=>{
    const result=await fetch(h.url+'api/'+p,{method:data?'POST':'GET',headers:{cookie,'X-Tongzhou':'4',Origin:new URL(h.url).origin,'Content-Type':'application/json'},
      body:data?JSON.stringify(data):undefined});
    if(result.headers.has('set-cookie')){
      const value=result.headers.get('set-cookie');assert.match(value,/HttpOnly/);assert.match(value,/SameSite=Lax/);
      cookie=value.split(';')[0];
    }
    const r=await result.json();assert.ok(r.ok,r.message);return r;
  };
  assert.equal((await call('health')).session,false);
  const user={username:'独立演示',password:pass};await call('register',user);
  assert.equal((await call('health')).session,true);
  const payload={op:'create',requestId:randomUUID(),amount:35,title:'重启测试',seconds:300};
  const result=await call('act',payload);await h.stop();db.close();
  db=environment(file);h=await serve(db);
  assert.equal((await call('board')).tasks[0].id,result.id);
  assert.equal((await call('act',payload)).replay,true);
  await call('logout',{});await call('login',user);
  assert.equal((await call('wallet')).wallet.available,65);
  for(const f of ['.local/preview.sqlite','drizzle/0000_cloud.sql','server/auth.js','dev.mjs','package.json']){
    assert.equal((await fetch(h.url+f)).status,404);
  }
});
test('12 全站总额未变时，核账仍能识别错付给错误用户和流水断点',async t=>{
  const s=setup(t);await s.people();await s.withAdmin();const {a,b}=s;
  const {id}=await a.create();await b.act('accept',{id});await b.act('deliver',{id,note:'到位'});await a.act('confirm',{id});
  await s.audit();
  const sql=s.e.sql;
  sql.prepare('UPDATE accounts SET available=available-12,received=0 WHERE user_id=?').run(b.account);
  sql.prepare('UPDATE accounts SET available=available+12,received=12 WHERE user_id=?').run(s.admin.account);
  const stats=await s.admin.request('audit');
  assert.equal(stats.balanced,false);assert.equal(stats.stats.difference,0);assert.equal(stats.stats.badWallet,2);
  sql.prepare('UPDATE journal SET before_available=before_available+1,available=available+1 WHERE user_id=? AND delta_available<0').run(a.account);
  assert.ok((await s.admin.request('audit')).stats.badChain>0);
});
test('13 密码与账号校验、匿名访问、限流、订单列表搜索及翻页',async t=>{
  const s=setup(t),{a,b}=s;
  await a.auth('register','abc','短密码',400);await a.auth('register','<script>',pass,400);
  await a.auth('register','ADMIN',pass,400);await s.people();
  for(let i=0;i<12;i++)await a.create(1,600,{title:'资料 '+i});
  const p1=await b.request('board?tab=lobby'),p2=await b.request('board?tab=lobby&page=1');
  assert.equal(p1.tasks.length,10);assert.ok(p1.more);assert.equal(p2.tasks.length,2);
  assert.equal((await b.request('board?tab=lobby&q='+encodeURIComponent('资料 11'))).tasks.length,1);
  await b.request('board?page=-1',undefined,{},400);
  for(let i=0;i<15;i++)await s.c.auth('login','不存在','bad',401);
  await s.c.auth('login','不存在','bad',429);
});
test('14 多笔同时过期，多人触发核对，已接订单保持冻结，退回只记一次',async t=>{
  const s=setup(t);await s.people();await s.withAdmin();
  const {a,b,admin}=s;
  const accepted=await a.create(6,15);await b.act('accept',{id:accepted.id});
  for(let i=0;i<9;i++)await a.create(2,15);
  assert.deepEqual(await a.wallet(),[76,24,0,0]);
  s.time+=15000;
  await Promise.all([a.request('wallet'),admin.request('audit'),b.request('board?tab=lobby')]);
  assert.equal((await b.request('board?tab=lobby')).tasks.length,0);
  for(let i=0;i<3;i++)await a.request('wallet');
  assert.deepEqual(await a.wallet(),[94,6,0,0]);
  assert.equal(s.e.sql.prepare("SELECT count(*) n FROM events WHERE kind='expire'").get().n,9);
  await b.act('deliver',{id:accepted.id,note:'按约送达'});
  await a.act('confirm',{id:accepted.id});assert.deepEqual(await a.wallet(),[94,0,6,0]);await s.audit();
});
test('15 图片入库后事务中断则清理孤立附件，重发和重复提交只存一张',async t=>{
  const s=setup(t);await s.people();const {a,b}=s;
  const {id}=await a.create(3);await b.act('accept',{id});
  const draft={id,note:'模拟凭证',photo:samplePhoto,requestId:randomUUID()};
  const count=()=>s.e.sql.prepare('SELECT COUNT(*) n FROM local_photos').get().n;
  s.e.sql.exec("CREATE TRIGGER fail_upload BEFORE INSERT ON events WHEN NEW.kind='deliver' BEGIN SELECT RAISE(ABORT,'test constraint'); END");
  await b.act('deliver',draft,409);
  assert.equal(count(),0);assert.equal((await a.request('tasks/'+id)).order.state,'accepted');
  s.e.sql.exec('DROP TRIGGER fail_upload');
  assert.equal((await b.act('deliver',draft)).replay,false);
  assert.equal((await b.act('deliver',draft)).replay,true);
  assert.equal(count(),1);assert.deepEqual(await a.wallet(),[97,3,0,0]);
});
test('16 云端会话属性、账号授权预览及绑定后旧会话失效',async t=>{
  const s=setup(t);s.e.env.LOCAL_ONLY=false;
  const root='https://site.example.test';
  const request=async(route,args={})=>s.e.fetch(new Request(root+'/api/'+route,args));
  const headers={Origin:root,'Content-Type':'application/json','X-Tongzhou':'4'};
  const signup=await request('register',{method:'POST',headers,body:JSON.stringify({username:'审核同学',password:pass,admin:true})});
  assert.ok(signup.ok);
  const raw=signup.headers.get('set-cookie');
  for(const flag of ['__Host-tz4=','HttpOnly','Secure','Path=/','SameSite=Lax'])assert.ok(raw.includes(flag));
  const cookie=raw.split(';')[0];
  const me=(await (await request('board',{headers:{cookie}})).json()).me;
  assert.equal(me.admin,false);
  const appoint=opts=>request('appoint',{method:'POST',headers:{...headers,'X-Owner-Code':s.owner},body:JSON.stringify({memberId:me.id,...opts})});
  assert.equal((await (await appoint({preview:true})).json()).display,'审核同学');
  assert.equal((await request('audit',{headers:{cookie}})).status,403);
  assert.equal((await appoint({confirm:'其他同学'})).status,400);
  assert.equal((await appoint({confirm:'审核同学'})).status,200);
  assert.equal((await request('wallet',{headers:{cookie}})).status,401);
});
