'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {FILE}=require('../database.cjs');
const {createService,start}=require('../server.cjs');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function fixture(t) {
  const home=fs.mkdtempSync(path.join(__dirname,'本机 13 独立测试-'));
  let server=createService(home);
  let base=await start(server,0);
  let id=0;
  const stop=()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
  t.after(async()=>{
    await stop();
    if (path.dirname(home)!==__dirname||!path.basename(home).startsWith('本机 13 独立测试-')) throw new Error('测试目录异常。');
    for(const f of [FILE,FILE+'-shm',FILE+'-wal']) {
      const file=path.join(home,f);if(fs.existsSync(file))fs.unlinkSync(file);
    }
    fs.rmdirSync(home);
  });
  const get=async(book='lab')=>fetch(base+'api/state?book='+book).then(r=>r.json());
  const epoch=(await get()).book.epoch;
  const post=async(command,book='lab')=>{
    const role={requester:'requester',helper:'helper',operator:'admin',reviewer:'admin'}[command.actor];
    const response=await fetch(base+'api/act',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({book,command:{epoch,role,requestId:'r'+(++id),...command}})});
    const data=await response.json();
    assert.equal(response.status,data.result.ok?200:data.result.code==='ROLE'?403:409,JSON.stringify(data.result));
    if (data.audit) assert.ok(data.audit.ok);
    return data;
  };
  const create=(amount=12,timeoutSec=90,extras={})=>post({op:'create',actor:'requester',amount,title:'互助测试单',timeoutSec,...extras});
  const accept=orderId=>post({op:'accept',actor:'helper',orderId});
  const deliver=orderId=>post({op:'deliver',actor:'helper',orderId,note:'已交付'});
  const restart=async()=>{await stop();server=createService(home);base=await start(server,0);};
  return {home,base,get,post,create,accept,deliver,restart};
}
test('13 并发 12 次确认只记一笔放款，重启后重放仍幂等',async t=>{
  const f=await fixture(t);
  const o=(await f.create(35)).result.orderId;
  await f.accept(o);
  await f.deliver(o);
  const commands=Array.from({length:12},(_,i)=>({op:'confirm',actor:'requester',orderId:o,requestId:'confirm'+i}));
  const replies=await Promise.all(commands.map(c=>f.post(c)));
  assert.equal(replies.filter(r=>r.result.ok).length,1);
  const win=commands[replies.findIndex(r=>r.result.ok)];
  await f.restart();
  const replay=await f.post(win);assert.equal(replay.result.code,'REPLAY');
  assert.deepEqual(replay.book.balances,{available:65,frozen:0,earned:35});
  assert.equal(replay.audit.lines,4);
});
test('14 共用操作编号仅冻结一次，独立并发受每日上限约束',async t=>{
  const f=await fixture(t);
  const replies=await Promise.all(Array.from({length:6},()=>f.create(8,60,{requestId:'one'})));
  assert.equal(replies.filter(r=>r.result.code==='OK').length,1);
  const more=await Promise.all(Array.from({length:8},()=>f.create(12)));
  assert.equal(more.filter(r=>r.result.ok).length,6);
  assert.equal(more.filter(r=>r.result.code==='DAILY_LIMIT').length,2);
  const end=await f.get();assert.equal(end.usage.used,80);assert.equal(end.book.balances.frozen,80);
});
test('15 不刷新页面，服务端到期扫描自动退款，随后接单失败',async t=>{
  const f=await fixture(t);const o=(await f.create(17,1)).result.orderId;
  const db=new DatabaseSync(path.join(f.home,FILE),{readOnly:true});
  let stored;
  try {
    const until=Date.now()+5500;
    do {
      await pause(200);
      stored=db.prepare(`SELECT o.state,o.outcome,a.balance AS available FROM orders o
        JOIN accounts a ON a.book_id=o.book_id AND a.code='available' WHERE o.book_id=? AND o.id=?`).get('lab',o);
    } while(stored.state!=='refunded' && Date.now()<until);
  } finally {db.close();}
  assert.equal(stored.outcome,'expire');
  assert.equal(stored.available,100);
  assert.equal((await f.accept(o)).result.code,'CLOSED');
});
test('16 真实 HTTP 的跨日、争议暂停、人工退款与重启恢复',async t=>{
  const f=await fixture(t);
  const o=(await f.create(21)).result.orderId;await f.accept(o);
  await f.post({op:'dispute',actor:'helper',orderId:o,note:'核实接收情况'});
  await f.post({op:'advance',actor:'operator',seconds:'tomorrow'});
  await f.post({op:'limits',actor:'operator',single:24,daily:42});
  await f.create(24);await f.restart();
  const open=await f.get();assert.equal(open.book.balances.frozen,45);
  assert.equal(open.usage.used,24);
  assert.equal(open.book.orders[0].state,'disputed');
  const end=await f.post({op:'resolve',actor:'reviewer',decision:'refund',note:'双方沟通完成，同意退回。',orderId:o});
  assert.equal(end.book.balances.frozen,24);assert.equal(end.usage.remaining,18);
});
test('17 本机回环、跨源拒绝、静态入口白名单与独立账本隔离',async t=>{
  const f=await fixture(t);
  assert.match(f.base,/^http:\/\/127\.0\.0\.1:/);
  const page=await fetch(f.base);assert.equal(page.status,200);assert.match(await page.text(),/互助单担保结算/);
  assert.equal((await fetch(f.base+'data/tongzhou.sqlite')).status,404);
  for(const name of ['server.cjs','data/'+FILE,'schema.sql','database.cjs','data/backups/'])
    assert.equal((await fetch(f.base+name)).status,404);
  assert.equal((await fetch(f.base+'api/act',{method:'POST',body:'{}'})).status,415);
  assert.equal((await fetch(f.base+'api/act',{method:'POST',headers:{Origin:'http://untrusted.invalid','Content-Type':'application/json'},body:'{}'})).status,403);
  const create=await f.post({op:'new',actor:'operator',title:'临时账本',opening:321},'b_case');
  assert.equal(create.book.opening,321);
  assert.equal((await f.get()).book.opening,100);
  assert.equal((await f.get('demo')).book.orders.length,6);
  assert.equal((await f.post({op:'new',actor:'operator',title:'覆写',opening:22},'b_case')).result.code,'EXISTS');
  assert.equal((await f.get('b_case')).book.opening,321);
});
test('18 本机端口已用时另选空闲端口，两个目录不串账',async t=>{
  const a=await fixture(t);
  const folder=fs.mkdtempSync(path.join(__dirname,'standby-'));
  const other=createService(folder);
  try {
    const address=await start(other,Number(new URL(a.base).port));
    assert.notEqual(address,a.base);
    await a.create(46);
    const b=await fetch(address+'api/state?book=lab').then(r=>r.json());
    assert.equal(b.book.balances.available,100);
  } finally {
    await new Promise(resolve=>{other.close(resolve);other.closeAllConnections();});
    if (path.dirname(folder)!==__dirname||!path.basename(folder).startsWith('standby-')) throw Error('测试目录异常。');
    for (const f of [FILE,FILE+'-shm',FILE+'-wal']) {
      const file=path.join(folder,f);if(fs.existsSync(file))fs.unlinkSync(file);
    }
    fs.rmdirSync(folder);
  }
});

test('24 HTTP 写入限定端和操作人，缺少身份、跨端操作和跳过送达均被拒绝',async t=>{
  const f=await fixture(t);
  const orderId=(await f.create()).result.orderId;
  for (const role of [undefined,null,'admin','requester','unknown']) {
    assert.equal((await f.post({role,op:'accept',actor:'helper',orderId})).result.code,'ROLE');
  }
  assert.equal((await f.post({role:'helper',op:'accept',orderId})).result.code,'ROLE');
  assert.equal((await f.get()).book.orders[0].state,'waiting');
  await f.accept(orderId);
  assert.equal((await f.post({op:'confirm',actor:'requester',orderId})).result.code,'STATE');
  assert.equal((await f.post({role:'helper',op:'dispute',actor:'requester',orderId,note:'冒名'})).result.code,'ROLE');
  const state=await f.get();assert.equal(state.book.orders[0].state,'accepted');
  assert.equal(state.book.balances.frozen,12);assert.equal(state.audit.lines,2);
});

test('25 HTTP 并发交付仅一次生效，重启后凭证保留，争议阻止放款',async t=>{
  const f=await fixture(t);
  const orderId=(await f.create()).result.orderId;
  await f.accept(orderId);
  const deliveries=await Promise.all(Array.from({length:8},()=>f.deliver(orderId)));
  assert.equal(deliveries.filter(d=>d.result.ok).length,1);
  await f.restart();
  const before=await f.get();
  assert.equal(before.book.orders[0].state,'delivered');assert.equal(before.book.orders[0].delivery.note,'已交付');
  assert.equal(before.audit.lines,2);
  await f.post({op:'dispute',actor:'requester',orderId,note:'未找到物品'});
  const confirm=await f.post({op:'confirm',actor:'requester',orderId});
  assert.equal(confirm.result.code,'IN_REVIEW');assert.equal(confirm.audit.lines,2);
  const end=await f.post({op:'resolve',actor:'reviewer',decision:'release',note:'已找到物品',orderId});
  assert.deepEqual(end.book.balances,{available:88,frozen:0,earned:12});
  assert.equal(end.audit.lines,4);
});
