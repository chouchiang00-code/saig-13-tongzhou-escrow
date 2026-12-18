'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const E=require('../src/engine.js');
const base=Date.parse('2026-12-18T03:20:00+08:00');
function session(time=base,initial=100) {
  let current=time;
  const key=initial===100?'lab':'b_test';
  let tx=E.dispatch(null,key,initial===100?null:{op:'new',actor:'operator',title:'独立测试',opening:initial},current);
  let counter=0;
  function run(command,expected='OK') {
    const before=JSON.stringify(tx.book);
    tx=E.dispatch(tx.book,key,command,current);
    assert.equal(tx.view.result.code,expected,JSON.stringify(tx.view.result));
    assert.ok(tx.view.audit.ok,tx.view.audit.faults.join('\n'));
    assert.equal(tx.view.audit.total,initial);
    const {points:p,usage,audit}=tx.view;
    assert.equal(p.available+p.frozen+p.paid,p.opening);
    assert.equal(p.frozen,p.byState.waiting+p.pending);
    assert.equal(p.paid,audit.released);
    assert.equal(p.returned,audit.returned);
    assert.equal(p.dayAvailable,Math.min(p.available,usage.remaining));
    assert.equal(usage.maxNext,Math.min(p.dayAvailable,tx.book.limits.single));
    if (!tx.view.result.ok&&!tx.changed) assert.equal(JSON.stringify(tx.book),before);
    return tx.view.result;
  }
  function doIt(op,actor,data,expected) {
    return run({op,actor,epoch:tx.book.epoch,requestId:'t'+(++counter),...data},expected);
  }
  function create(amount=12,timeoutSec=60,expected) {
    return doIt('create','requester',{title:'科研楼取件',amount,timeoutSec},expected).orderId;
  }
  function get() {return tx.view;}
  const accept=(orderId,expected)=>doIt('accept','helper',{orderId},expected);
  const deliver=(orderId,expected)=>doIt('deliver','helper',{orderId,note:'已当面交付'},expected);
  const confirm=(orderId,expected)=>doIt('confirm','requester',{orderId},expected);
  const dispute=(orderId,note='请核实实际交接商品',expected)=>doIt('dispute','requester',{orderId,note},expected);
  const resolve=(orderId,decision,note='人工复核交接清单',expected)=>doIt('resolve','reviewer',{orderId,decision,note},expected);
  const step=seconds=>doIt('advance','operator',{seconds});
  const limits=(single,daily,expected)=>doIt('limits','operator',{single,daily},expected);
  const balances=(available,frozen,earned)=>assert.deepEqual(tx.book.balances,{available,frozen,earned});
  return {run,doIt,get,create,accept,deliver,confirm,dispute,resolve,step,limits,balances,tick:ms=>{current+=ms;},refresh:()=>run(null)};
}

test('01 下单同步冻结，乙接单并提交送达后甲才能确认放款，重复操作无新增分录',()=>{
  const s=session(); s.balances(100,0,0);
  const o=s.create(); s.balances(88,12,0);
  s.confirm(o,'STATE'); s.accept(o); s.balances(88,12,0);
  s.accept(o,'STATE'); s.confirm(o,'STATE'); s.deliver(o); s.balances(88,12,0);
  s.deliver(o,'STATE'); s.confirm(o); s.balances(88,0,12);
  s.confirm(o,'CLOSED'); s.dispute(o,'重复','CLOSED'); s.balances(88,0,12);
  assert.equal(s.get().audit.lines,4); assert.equal(s.get().book.events.length,4);
});
test('02 到期前 1 毫秒能接，恰好到期先退款，之后多次扫单无重复',()=>{
  const s=session();
  const a=s.create(11,15), b=s.create(23,15);
  s.tick(14999); s.accept(a); s.tick(1);
  s.accept(b,'CLOSED'); s.balances(89,11,0);
  s.tick(86400000);s.refresh();s.refresh();
  assert.equal(s.get().book.events.filter(e=>e.type==='expire').length,1);
  s.deliver(a);s.confirm(a); s.balances(89,0,11);
});
test('03 争议转人工，跨日不退不放，拒绝普通操作，裁决退回',()=>{
  const s=session();const o=s.create(44,60);s.accept(o);s.dispute(o);
  s.step(86400);s.confirm(o,'IN_REVIEW');s.accept(o,'IN_REVIEW');s.balances(56,44,0);
  s.resolve(o,'refund');s.balances(100,0,0);s.resolve(o,'release','再次尝试','CLOSED');
  assert.equal(s.get().book.orders[0].outcome,'ruleRefund');
});
test('04 乙方发起争议，非复核员不可裁决，复核员裁决放款',()=>{
  const s=session(); const o=s.create(33); s.accept(o);
  s.doIt('dispute','helper',{orderId:o,note:'已按约交付，需核实。'});
  s.doIt('resolve','requester',{orderId:o,decision:'refund',note:'自行转出'},'ROLE');
  s.resolve(o,'other','无效结论','INVALID');s.resolve(o,'release','','INVALID');
  s.resolve(o,'release');s.balances(67,0,33);
  assert.equal(s.get().book.orders[0].outcome,'ruleRelease');
});
test('05 单笔上限默认 50，不允许越过 50，日限额边界与在途订单',()=>{
  const s=session();assert.deepEqual(s.get().book.limits,{single:50,daily:80});
  s.create(51,60,'SINGLE_LIMIT');const a=s.create(50);s.accept(a);
  s.limits(51,100,'INVALID');s.limits(8,54);s.create(9,60,'SINGLE_LIMIT');s.create(5,60,'DAILY_LIMIT');
  s.create(4);s.create(1,60,'DAILY_LIMIT');s.deliver(a);s.confirm(a);s.balances(46,4,50);
  s.limits(3,10);assert.equal(s.get().usage.remaining,0);s.create(1,60,'DAILY_LIMIT');
});
test('06 退款恢复原下单日，跨日退款不抵扣当日用量，按北京时间计算',()=>{
  const s=session(Date.parse('2026-12-18T23:59:58+08:00'));
  s.limits(50,40);const a=s.create(25,60);s.accept(a);s.dispute(a);
  s.create(15,1);s.balances(60,40,0);s.step(1);assert.equal(s.get().usage.used,25);
  s.step(1);assert.equal(s.get().usage.today,'2026-12-19');assert.equal(s.get().usage.used,0);
  s.create(37);s.resolve(a,'refund');assert.equal(s.get().usage.used,37);
  s.create(4,60,'DAILY_LIMIT');s.create(3);s.balances(60,40,0);
});
test('07 余额不足及非法整数、时限、文本、角色、未知订单不会写入账本',()=>{
  const s=session(base,17);
  for(const n of [0,-10,1.1,NaN,Infinity,'5',true,{},null,[],1e20]) s.create(n,30,'INVALID');
  for(const t of [0,86401,0.05,null,'1']) s.create(10,t,'INVALID');
  for(const title of ['','   ','a'.repeat(49),'A\nB','x\u202ez']) s.doIt('create','requester',{title,amount:2,timeoutSec:15},'INVALID');
  s.create(18,60,'INSUFFICIENT');s.doIt('create','helper',{title:'测试',amount:2,timeoutSec:4},'ROLE');
  s.confirm('不存在','NOT_FOUND'); s.doIt('delete','operator',{},'INVALID');
  assert.equal(s.get().book.events.length,0);
  const a=s.create(17);s.balances(0,17,0);s.accept(a);s.deliver(a);s.confirm(a);s.balances(0,0,17);
});
test('08 同编号重试只执行一次，异内容复用被拒，旧版本拒写',()=>{
  const s=session();
  const c={requestId:'freeze-01',op:'create',actor:'requester',amount:19,title:'重发测试',timeoutSec:60,epoch:s.get().book.epoch};
  s.run(c);s.run({...c},'REPLAY');s.run({...c,amount:23},'CONFLICT');s.run({...c,requestId:'x',version:0},'STALE');
  s.run({...c,requestId:'y',epoch:'other'},'STALE');s.balances(81,19,0);
  assert.equal(s.get().book.orders.length,1);
});
test('09 示例恢复不影响独立账本，新版本拒绝旧操作',()=>{
  const tx=E.dispatch(null,'demo',null,base);assert.ok(tx.view.audit.ok);
  assert.equal(tx.view.book.orders.length,6);
  assert.deepEqual(tx.book.orders.map(o=>o.state),['released','refunded','disputed','delivered','accepted','waiting']);
  const {epoch}=tx.book;
  const c={op:'reset',actor:'operator',epoch,requestId:'rs',confirm:'RESET_DEMO'};
  const reset=E.dispatch(tx.book,'demo',c,base+2000);assert.notEqual(reset.book.epoch,epoch);
  assert.equal(E.dispatch(reset.book,'demo',c,base+2000).view.result.code,'STALE');
  const s=session();s.create(11);
  s.doIt('reset','operator',{confirm:'RESET_DEMO'},'FORBIDDEN');s.balances(89,11,0);
});
test('10 人为破坏分录、总账、操作人、时序、裁决与限额后能定位故障',()=>{
  const s=session();s.limits(43,54);const a=s.create();s.accept(a);s.dispute(a);s.resolve(a,'release');
  const before=s.get().book;
  for(const change of [
    b=>b.balances.frozen++, b=>b.events[1].lines[0].delta++, b=>b.events[1].lines.pop(),
    b=>b.events[2].actor='system',b=>b.events[2].time--,b=>b.events[3].note='已替换',
    b=>b.orders[0].decision.note='不符',b=>b.orders[0].state='accepted',b=>b.limits.daily++,
    b=>b.events[4].lines[0].account='available',b=>b.orders[0].amount++,b=>b.events[0].previous.daily++
  ]) {
    const bad=structuredClone(before);change(bad);assert.equal(E.audit(bad).ok,false);
    const halted=E.dispatch(bad,'lab',null,base);assert.equal(halted.view.result.code,'INTEGRITY');
  }
  assert.ok(E.audit(before).ok);
});
test('11 同时多单交错结算，核对成对分录和每笔余额',()=>{
  const s=session(base,379);s.limits(50,500);
  const a=s.create(24,120), b=s.create(37,120), c=s.create(19,30), d=s.create(45,45);
  s.accept(b);s.accept(a);s.accept(d);s.dispute(b);s.deliver(a);s.confirm(a);s.step(45);
  s.balances(273,82,24);s.resolve(b,'refund');s.deliver(d);s.confirm(d);s.balances(310,0,69);
  assert.equal(s.get().book.orders.find(o=>o.id===c).outcome,'expire');
  assert.equal(s.get().audit.transfers,8);assert.equal(s.get().audit.lines,16);
  assert.equal(s.get().audit.returned,56);
  for(const e of s.get().book.events) {
    assert.equal(e.lines.reduce((n,x)=>n+x.delta,0),0);
    assert.equal(e.after.available+e.after.frozen+e.after.earned,379);
  }
});
test('12 规则参数、跳步、重复争议和操作权限逐一拦截',()=>{
  const s=session();
  for(const [a,b] of [[0,30],[1,0],[51,1],[2,10001],[3,3.1],['2',7]]) s.limits(a,b,'INVALID');
  s.limits(50,80,'UNCHANGED');const o=s.create();
  s.dispute(o,'未接单争议','STATE');s.resolve(o,'refund','越级处理','STATE');
  s.doIt('accept','requester',{orderId:o},'ROLE');s.accept(o);
  s.dispute(o,'  ','INVALID');s.dispute(o);s.dispute(o,'又一条','IN_REVIEW');
  s.resolve(o,'refund');s.balances(100,0,0);
});

test('19 固定种子生成 48 笔新订单，对照独立余额模型逐步复算',()=>{
  const s=session(base,5000);s.limits(50,5000);
  let seed=131218;
  const random=max=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%max;};
  const rows=Array.from({length:48},(_,i)=>({number:i,amount:random(50)+1,route:i%4}));
  let held=0,earned=0,returned=0;
  for (const row of rows) {
    row.id=s.create(row.amount,row.route===0?30:600);
    held+=row.amount;
    if(row.route) s.accept(row.id);
    if(row.route===1||row.route===3) s.deliver(row.id);
    if(row.route>=2)s.dispute(row.id,'固定种子场景 '+row.number);
    s.balances(5000-held-earned,held,earned);
  }
  s.step(60);
  for (const row of rows.filter(r=>!r.route)) {held-=row.amount;returned+=row.amount;}
  s.balances(5000-held,held,0);
  const pending=rows.filter(r=>r.route);
  while(pending.length) {
    const [row]=pending.splice(random(pending.length),1);
    if(row.route===1)s.confirm(row.id);
    else s.resolve(row.id,row.route===2?'refund':'release');
    held-=row.amount;
    if(row.route===2)returned+=row.amount;
    else earned+=row.amount;
    s.balances(5000-held-earned,held,earned);
  }
  assert.equal(s.get().audit.returned,returned);assert.equal(s.get().usage.used,earned);
  assert.equal(s.get().audit.lines,192);assert.equal(s.get().audit.transfers,96);
  assert.equal(s.get().audit.holds,0);
});
test('20 恢复示例时若其他标签页先完成一单，拒绝覆盖新状态',()=>{
  const first=E.dispatch(null,'demo',null,base);
  const old={epoch:first.book.epoch,version:first.book.events.length};
  const updated=E.dispatch(first.book,'demo',{...old,op:'accept',actor:'helper',orderId:'HZ-0006',requestId:'accept'},base+1);
  assert.equal(updated.view.result.code,'OK');
  const reset=E.dispatch(updated.book,'demo',{...old,op:'reset',actor:'operator',confirm:'RESET_DEMO',requestId:'reset'},base+2);
  assert.equal(reset.view.result.code,'STALE');
  assert.equal(reset.book.orders.at(-1).state,'accepted');
});

test('21 三端权限独立，不能越权接单、送达、确认、裁决或代替对方发起争议',()=>{
  const rights={
    requester:['create','confirm','dispute','new'],
    helper:['accept','deliver','dispute'],
    admin:['advance','limits','resolve','new','reset']
  };
  for(const [role,ops] of Object.entries(rights)) {
    for(const op of new Set(Object.values(rights).flat())) assert.equal(E.canAct(role,op),ops.includes(op));
    assert.equal(E.canAct(role,'toString'),false);
  }
  assert.equal(E.canAct('__proto__','create'),false);
  const s=session(), orderId=s.create();
  s.doIt('accept','helper',{role:'requester',orderId},'ROLE');
  s.doIt('accept','helper',{role:'helper',orderId});
  s.doIt('deliver','requester',{orderId,note:'冒领'},'ROLE');
  s.doIt('deliver','helper',{role:'admin',orderId,note:'冒领'},'ROLE');
  s.doIt('dispute','requester',{role:'helper',orderId,note:'冒名'},'ROLE');
  s.doIt('deliver','helper',{role:'helper',orderId,note:'已送到教室'});
  s.doIt('confirm','requester',{role:'helper',orderId},'ROLE');
  s.doIt('dispute','helper',{role:'helper',orderId,note:'请核实'});
  s.doIt('resolve','reviewer',{role:'requester',orderId,decision:'release',note:'越权'},'ROLE');
  s.balances(88,12,0);
  s.doIt('resolve','reviewer',{role:'admin',orderId,decision:'release',note:'已当面核实'});
  s.balances(88,0,12);
});

test('22 凭证校验、请求去重、争议冻结、照片与流水重放核对',()=>{
  const s=session(), orderId=s.create();
  const photo='data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD8qqKKKAP/2Q==';
  s.deliver(orderId,'STATE');s.accept(orderId);
  for(const note of ['','   ','x'.repeat(161),'a\nb',123]) s.doIt('deliver','helper',{orderId,note},'INVALID');
  for(const invalid of ['javascript:alert(1)','data:image/png;base64,AAAA',photo+'xxxx',
      photo.replace('/9j/','AAAA'),photo.replace('/9j/','/9j/'+'A'.repeat(100000)),false]) {
    s.doIt('deliver','helper',{orderId,note:'已放至门卫',photo:invalid},'INVALID');
    s.doIt('dispute','requester',{orderId,note:'查验照片',photo:invalid},'INVALID');
  }
  const cmd={epoch:s.get().book.epoch,requestId:'proof',op:'deliver',actor:'helper',orderId,note:'已放至门卫',photo};
  s.run(cmd);s.run(cmd,'REPLAY');s.run({...cmd,photo:null},'CONFLICT');
  assert.equal(s.get().book.orders[0].delivery.photo,photo);
  assert.equal(s.get().book.events.filter(e=>e.type==='deliver').length,1);
  assert.equal(s.get().audit.lines,2);
  s.step(86400);s.balances(88,12,0);
  s.doIt('dispute','requester',{orderId,note:'未收到，请核对',photo});
  s.confirm(orderId,'IN_REVIEW');s.deliver(orderId,'IN_REVIEW');
  s.balances(88,12,0);s.resolve(orderId,'refund');s.balances(100,0,0);
  const book=s.get().book;
  assert.equal(book.orders[0].dispute.photo,photo);
  assert.equal(book.orders[0].delivery.note,cmd.note);
  for(const change of [
    b=>b.orders[0].delivery.photo=null, b=>b.orders[0].delivery.actor='requester',
    b=>b.orders[0].delivery.note='篡改', b=>b.events.find(e=>e.type==='deliver').photo=null,
    b=>b.orders[0].dispute.photo=null,b=>b.orders[0].delivery=null,
    b=>b.orders[0].dispute.photo=b.events.find(e=>e.type==='dispute').photo='invalid'
  ]) {
    const bad=structuredClone(book);change(bad);assert.equal(E.audit(bad).ok,false);
  }
});

test('23 升级旧账时保留既有放款记录和流水，未结单按新规则交付',()=>{
  let tx=E.dispatch(null,'lab',null,base);
  const run=(op,actor,fields,code='OK')=>{
    tx=E.dispatch(tx.book,'lab',{op,actor,requestId:crypto.randomUUID(),epoch:tx.book.epoch,...fields},base);
    assert.equal(tx.view.result.code,code);return tx.view.result.orderId;
  };
  const order=()=>run('create','requester',{title:'旧单',amount:13,timeoutSec:30});
  const closed=order();
  run('accept','helper',{orderId:closed});run('deliver','helper',{orderId:closed,note:'已送达'});
  run('confirm','requester',{orderId:closed});
  const open=order();run('accept','helper',{orderId:open});
  // 构造旧流程夹具：接单后直达放款、没有送达字段。
  const old=structuredClone(tx.book);
  old.schema=1;delete old.legacyEvents;
  for(const o of old.orders) delete o.delivery;
  old.events.splice(2,1);old.events[2].from='accepted';
  old.events.forEach((e,i)=>{e.id='J'+String(i+1).padStart(5,'0');});
  old.requests.splice(2,1);
  assert.ok(E.audit(old).ok);
  assert.equal(E.audit({...old,schema:2,legacyEvents:0}).ok,false);
  tx=E.dispatch(structuredClone(old),'lab',null,base);
  assert.equal(tx.book.schema,2);assert.equal(tx.book.legacyEvents,old.events.length);
  assert.deepEqual(tx.book.events,old.events);assert.deepEqual(tx.book.balances,old.balances);
  assert.deepEqual(tx.book.requests,old.requests);
  assert.equal(tx.book.orders[0].delivery,undefined);
  run('confirm','requester',{orderId:closed},'CLOSED');
  run('confirm','requester',{orderId:open},'STATE');
  run('deliver','helper',{orderId:open,note:'按新流程送达'});
  run('confirm','requester',{orderId:open});
  assert.ok(tx.view.audit.ok);
  assert.deepEqual(tx.book.balances,{available:74,frozen:0,earned:26});
});

test('26 期初只有 10 分时，日额度剩 80 分仍只能用 10 分，余额归零后不能再下单',()=>{
  const s=session(base,10);
  assert.equal(s.get().usage.remaining,80);
  assert.equal(s.get().points.dayAvailable,10);
  s.create(11,15,'INSUFFICIENT');
  const o=s.create(10);
  assert.equal(s.get().points.dayAvailable,0);
  assert.equal(s.get().points.pending,0);
  assert.equal(s.get().usage.remaining,70);
  s.create(1,15,'INSUFFICIENT');
  s.accept(o);assert.equal(s.get().points.pending,10);
  s.deliver(o);s.confirm(o);s.step('tomorrow');
  assert.equal(s.get().usage.remaining,80);
  assert.equal(s.get().points.dayAvailable,0);
  assert.equal(s.get().usage.maxNext,0);
  assert.equal(s.get().points.paid,10);
});

test('27 示例账按六种状态汇总笔数、积分及乙已接未结，待接单仅计入甲冻结',()=>{
  const {book,now,points,usage}=E.dispatch(null,'demo',null,base).view;
  assert.deepEqual(points,E.points(book,now));
  assert.deepEqual(points,{
    byState:{waiting:14,accepted:10,delivered:6,disputed:16,released:12,refunded:8},
    counts:{waiting:1,accepted:1,delivered:1,disputed:1,released:1,refunded:1},
    pending:32,paid:12,returned:8,available:42,frozen:46,opening:100,dayAvailable:22
  });
  assert.equal(usage.used,58);
  assert.equal(usage.remaining,22);
  assert.ok(!Object.hasOwn(book,'points'));
});

test('28 当天可用总额受余额和每日限额约束，下一单上限还受单笔限额约束',()=>{
  const s=session();s.limits(16,18);
  const check=(remaining,dayAvailable,maxNext)=>{
    const v=s.get();
    assert.deepEqual([v.usage.remaining,v.points.dayAvailable,v.usage.maxNext],[remaining,dayAvailable,maxNext]);
  };
  check(18,18,16);
  s.create(17,30,'SINGLE_LIMIT');
  s.create(16,15);check(2,2,2);
  s.create(3,30,'DAILY_LIMIT');
  s.limits(10,9);check(0,0,0);
  s.step(15);check(9,9,9);
  assert.equal(s.get().points.returned,16);
  s.limits(10,120);check(120,100,10);
});

test('29 两笔争议跨日后分别退款和放款，更新余额但不冲减今天的新订单用量',()=>{
  const s=session(Date.parse('2026-12-18T23:59:59+08:00'));
  const a=s.create(18), b=s.create(12);
  s.accept(a);s.deliver(a);s.dispute(a);
  s.accept(b);s.dispute(b);
  const before=s.get().points;
  assert.equal(before.pending,30);assert.equal(before.counts.disputed,2);
  assert.equal(before.dayAvailable,50);
  s.step(1);
  assert.equal(s.get().points.dayAvailable,70);
  assert.equal(s.get().usage.remaining,80);
  s.create(23);s.resolve(a,'refund');s.resolve(b,'release');
  const {points:p,usage}=s.get();
  assert.equal(usage.used,23);
  assert.equal(p.dayAvailable,57);assert.equal(usage.maxNext,50);
  assert.deepEqual(p.byState,{waiting:23,accepted:0,delivered:0,disputed:0,released:12,refunded:18});
  assert.deepEqual([p.available,p.frozen,p.pending,p.paid,p.returned],[65,23,0,12,18]);
});
