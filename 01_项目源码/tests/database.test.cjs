'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const path=require('node:path');
const fs=require('node:fs');
const os=require('node:os');
const {LedgerDatabase,FILE,OLD_FILE,checkFile}=require('../database.cjs');
const {main}=require('../database-tools.cjs');
const {createService,start}=require('../server.cjs');
const E=require('../src/engine.js');
const BASE=Date.parse('2026-07-07T04:00:00Z');
function temp(t,close) {
  const base=path.resolve(os.tmpdir());
  const p=fs.mkdtempSync(path.join(base,'tz-13-db-'));
  t.after(async()=>{
    if(close) await close();
    if(path.dirname(p)!==base||!path.basename(p).startsWith('tz-13-db-')) throw Error('意外的临时目录。');
    fs.rmSync(p,{recursive:true,force:true,maxRetries:3});
  });
  return p;
}
function fixture(t) {
  const folder=temp(t,()=>{if(db.db.isOpen) db.close();});
  let at=BASE,seq=0;
  const db=new LedgerDatabase(folder,{wall:()=>at});
  const epoch=db.meta('lab').epoch;
  const cmd=(op,fields={})=>{
    const actor=({accept:'helper',deliver:'helper',resolve:'reviewer',advance:'operator',limits:'operator'})[op]||'requester';
    const role={operator:'admin',reviewer:'admin'}[actor]||actor;
    return {epoch,op,actor,role,requestId:'r'+(++seq),...fields};
  };
  const send=(op,fields)=>db.run('lab',cmd(op,fields));
  const create=(amount=13,timeoutSec=30)=>send('create',{title:'测试订单',amount,timeoutSec}).result.orderId;
  return {db,folder,cmd,send,create,step:n=>{at+=n;}};
}
function oldDatabase(folder,books) {
  const source=new DatabaseSync(path.join(folder,OLD_FILE));
  source.exec('PRAGMA journal_mode=WAL;CREATE TABLE books(id TEXT PRIMARY KEY,data TEXT NOT NULL,next_due INTEGER);');
  const put=source.prepare('INSERT INTO books VALUES(?,?,NULL)');
  for(const b of books) put.run(b.id,JSON.stringify(b));
  return source;
}
test('30 关系表独立落盘，SQL 复算可用、冻结和收款，凭证号与变动逐条可查',t=>{
  const {db,send,create}=fixture(t);
  const orderId=create(27);
  send('accept',{orderId});send('deliver',{orderId,note:'签收'});
  send('confirm',{orderId});
  create(11,1);const view=send('advance',{seconds:2});
  assert.equal(db.sql("SELECT count(*) n FROM pragma_table_info('books') WHERE name='data'").get().n,0);
  assert.deepEqual(db.sql("SELECT account,delta FROM v_journal WHERE book_id='lab' ORDER BY seq,line_no").all().map(x=>[x.account,x.delta]),
    [['available',-27],['frozen',27],['frozen',-27],['earned',27],['available',-11],['frozen',11],['frozen',-11],['available',11]]);
  assert.deepEqual(view.storage.posted,{available:73,frozen:0,earned:27});
  assert.equal(view.storage.counts.entries,8);assert.equal(view.storage.returned,11);
  assert.equal(db.sql("SELECT used FROM v_daily_usage WHERE book_id='lab'").get().used,27);
  assert.equal(db.check().books,2);
});
test('31 第二条分录故障会回滚首条分录、账户、订单、操作与去重凭据，原请求可重试',t=>{
  const {db,cmd}=fixture(t);
  const c=cmd('create',{title:'事务回滚',amount:30,timeoutSec:45});
  const before=db.run('lab');
  db.db.exec(`CREATE TEMP TRIGGER fail_credit BEFORE INSERT ON ledger_entries
    WHEN NEW.line_no=2 BEGIN SELECT RAISE(ABORT,'simulated write failure'); END;`);
  assert.throws(()=>db.run('lab',c),/simulated write failure/);
  assert.equal(db.db.isTransaction,false);
  const after=db.run('lab');
  assert.deepEqual(after.book,before.book);assert.deepEqual(after.storage,before.storage);
  db.db.exec('DROP TRIGGER fail_credit;');
  assert.equal(db.run('lab',c).result.code,'OK');assert.equal(db.run('lab',c).result.code,'REPLAY');
  assert.equal(db.run('lab').book.balances.available,70);
});
test('32 SQL 拒绝修改或删除已入账流水，防止错误方向、重复结算和跨账本引用',t=>{
  const {db,create,send}=fixture(t);
  const orderId=create();send('accept',{orderId});send('deliver',{orderId,note:'送达'});send('confirm',{orderId});
  const sql=statement=>db.db.exec(statement);
  for(const table of ['ledger_entries','events','requests']){
    assert.throws(()=>sql("UPDATE "+table+" SET book_id=book_id WHERE book_id='lab'"),/append only/);
    assert.throws(()=>sql("DELETE FROM "+table+" WHERE book_id='lab'"),/append only/);
  }
  assert.throws(()=>sql("DELETE FROM books WHERE id='lab'"),/only demo/);
  assert.throws(()=>sql("INSERT INTO accounts VALUES('none','frozen',0)"),/FOREIGN KEY/);
  assert.throws(()=>sql("INSERT INTO ledger_entries VALUES('lab','J00002',1,'available',-13,87,74)"),/invalid amount/);
  assert.throws(()=>sql(`INSERT INTO events(book_id,id,seq,at,kind,actor,order_id,from_state,to_state,note,
    before_available,before_frozen,before_earned,after_available,after_frozen,after_earned)
    VALUES('lab','J00005',5,1,'ruleRefund','reviewer','HZ-0001','disputed','refunded','错误',87,0,13,100,0,0)`),/UNIQUE/);
  assert.equal(db.run('demo',{op:'reset',actor:'operator',role:'admin',epoch:db.meta('demo').epoch,requestId:'demo1',confirm:'RESET_DEMO'}).result.code,'RESET');
  assert.equal(db.run('lab').book.balances.earned,13);
});
test('33 同库两个服务读取同一版本，新操作、到期和跨日使轻量轮询失效',t=>{
  const {db,folder,create,step}=fixture(t);
  const other=new LedgerDatabase(folder,{wall:()=>BASE});
  try {
    const a=db.run('lab');assert.deepEqual(db.run('lab',null,a.stamp),{unchanged:true,now:BASE});
    assert.equal(other.run('lab',{op:'create',actor:'requester',role:'requester',epoch:a.book.epoch,
      requestId:'external',title:'同步',amount:8,timeoutSec:1}).result.code,'OK');
    const b=db.run('lab',null,a.stamp);assert.equal(b.book.balances.frozen,8);
    step(1000);
    const expired=db.run('lab',null,b.stamp);assert.equal(expired.book.balances.available,100);
    assert.equal(expired.book.orders[0].outcome,'expire');
    const orderId=create(6,86400);assert.equal(orderId,'HZ-0002');
    const old=db.run('lab');step(43200000);
    const tomorrow=db.run('lab',null,old.stamp);
    assert.equal(tomorrow.usage.used,0);assert.equal(tomorrow.book.balances.frozen,6);
    assert.notEqual(tomorrow.usage.today,old.usage.today);
  } finally {other.close();}
});
test('34 旧版有 WAL 也能只读迁移，保留历史直放、操作去重和未结单，重启不重复复制',t=>{
  const folder=temp(t);
  let {book}=E.dispatch(null,'lab',null,BASE);
  const create={op:'create',actor:'requester',title:'旧单',amount:13,timeoutSec:30,requestId:'original',epoch:book.epoch};
  const act=c=>{book=E.dispatch(book,'lab',{epoch:book.epoch,...c},BASE).book;};
  const orderId='HZ-0001';
  act(create);act({op:'accept',actor:'helper',orderId,requestId:'a'});
  act({op:'deliver',actor:'helper',orderId,note:'已送达',requestId:'b'});
  act({op:'confirm',actor:'requester',orderId,requestId:'c'});
  act({...create,requestId:'unsettled'});
  book.schema=1;delete book.legacyEvents;
  for(const o of book.orders)delete o.delivery;
  book.events.splice(2,1);book.events[2].from='accepted';book.requests.splice(2,1);
  book.events.forEach((e,i)=>e.id='J'+String(i+1).padStart(5,'0'));
  assert.ok(E.audit(book).ok);
  const old=oldDatabase(folder,[book,E.dispatch(null,'demo',null,BASE).book]);
  try {
    const before=old.prepare('SELECT * FROM books').all();
    assert.ok(fs.existsSync(path.join(folder,OLD_FILE+'-wal')));
    let db=new LedgerDatabase(folder,{wall:()=>BASE});
    try {
      const v=db.run('lab',create);
      assert.equal(v.result.code,'REPLAY');assert.deepEqual(v.book.events,book.events);
      assert.deepEqual(v.book.balances,book.balances);assert.equal(v.storage.source,'legacy');
      assert.equal(v.book.legacyEvents,book.events.length);
      assert.equal(db.run('lab',{...create,title:'重复编号'}).result.code,'CONFLICT');
    } finally {db.close();}
    db=new LedgerDatabase(folder,{wall:()=>BASE+31000});
    try {
      db.sweep();
      const v=db.run('lab');
      assert.equal(v.book.balances.available,87);assert.equal(v.book.balances.earned,13);
      assert.equal(v.book.orders[1].outcome,'expire');assert.equal(v.storage.counts.requests,4);
      assert.equal(db.check().books,2);
      assert.deepEqual(old.prepare('SELECT * FROM books').all(),before);
    } finally {db.close();}
  } finally {old.close();}
});
test('35 旧库中有坏账则整批回滚，原库保留，修复来源后可重新启动',t=>{
  const folder=temp(t);
  const broken=E.dispatch(null,'lab',null,BASE).book;
  broken.balances.available=777;
  const old=oldDatabase(folder,[E.dispatch(null,'demo',null,BASE).book,broken]);
  try {
    assert.throws(()=>new LedgerDatabase(folder),/复算/);
    const failed=new DatabaseSync(path.join(folder,FILE),{readOnly:true});
    try {
      assert.equal(failed.prepare("SELECT count(*) n FROM sqlite_schema WHERE type='table'").get().n,0);
    } finally {failed.close();}
    assert.equal(JSON.parse(old.prepare("SELECT data FROM books WHERE id='lab'").get().data).balances.available,777);
    broken.balances.available=100;
    old.prepare("UPDATE books SET data=? WHERE id='lab'").run(JSON.stringify(broken));
    const valid=new LedgerDatabase(folder,{wall:()=>BASE});
    try{assert.equal(valid.check().books,2);}finally{valid.close();}
  } finally {old.close();}
});
test('36 照片仅一份二进制，去重指纹不含图像，重复送达不会追加；篡改照片后拒绝读写',t=>{
  const {db,create,cmd,send}=fixture(t);
  const photo='data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD8qqKKKAP/2Q==';
  const orderId=create();send('accept',{orderId});
  const c=cmd('deliver',{orderId,note:'图片凭证',photo});
  assert.equal(db.run('lab',c).result.ok,true);assert.equal(db.run('lab',c).result.code,'REPLAY');
  assert.equal(db.run('lab').book.orders[0].delivery.photo,photo);
  assert.equal(db.check().attachments,1);
  const row=db.sql("SELECT typeof(jpeg) AS kind,length(jpeg) AS n FROM attachments WHERE book_id='lab'").get();
  assert.equal(row.kind,'blob');assert.equal(row.n,Buffer.from(photo.split(',')[1],'base64').length);
  const r=db.sql("SELECT * FROM requests WHERE book_id='lab' AND request_id=?").get(c.requestId);
  assert.match(r.fingerprint,/^[0-9a-f]{64}$/);assert.ok(!r.result.includes('image'));
  assert.throws(()=>db.db.exec('DELETE FROM attachments'),/append only/);
  db.db.exec("DROP TRIGGER immutable_attachments; UPDATE attachments SET jpeg=zeroblob(length(jpeg));");
  assert.throws(()=>db.check(),/凭证图片/);
  assert.throws(()=>db.run('lab',cmd('confirm',{orderId})),/凭证图片/);
  assert.equal(db.sql("SELECT balance FROM accounts WHERE book_id='lab' AND code='earned'").get().balance,0);
});
test('37 整库备份包含未合并的 WAL，恢复到新目录，拒绝覆盖，保留重试去重能力',t=>{
  const {db,folder,cmd}=fixture(t);
  const c=cmd('create',{title:'备份时点',amount:15,timeoutSec:65});
  const atCopy=db.run('lab',c);
  const backup=main(['backup','--data',folder]);
  assert.ok(backup.bytes>0);assert.equal(backup.orders,7);
  assert.equal(main(['check',backup.file]).ok,true);
  db.run('lab',cmd('accept',{orderId:atCopy.result.orderId}));
  const restored=path.join(folder,'还原目录');
  const args=['restore',backup.file,'--data',restored];
  assert.equal(main(args).ok,true);
  assert.throws(()=>main(args),/空目录/);
  assert.throws(()=>main(['restore',backup.file]),/空目录/);
  const second=new LedgerDatabase(restored,{wall:()=>BASE});
  try{
    const view=second.run('lab',c);
    assert.equal(view.result.code,'REPLAY');assert.deepEqual(view.book,atCopy.book);
    assert.equal(db.run('lab').book.orders[0].state,'accepted');
  }finally{second.close();}
});
test('38 便携账本导入会核对分录，拒绝篡改、非法状态与无效凭证，副本独立去重',t=>{
  const {db,create,send}=fixture(t);
  const orderId=create();send('accept',{orderId});send('deliver',{orderId,note:'已完成'});
  const data=db.run('lab').book;
  for(const change of [b=>b.balances.frozen++,b=>b.orders[0].state='released',b=>b.events[0].lines.pop(),
    b=>b.events[2].photo=b.orders[0].delivery.photo='bad',b=>b.title='\u0000',b=>b.events[0].id='J00000',b=>b.orders[0].title='篡改']) {
    const bad=structuredClone(data);change(bad);
    assert.throws(()=>db.importBook(bad));assert.equal(db.books().length,2);
  }
  const copy=db.importBook(data);
  assert.notEqual(copy.id,'lab');assert.equal(copy.already,false);
  assert.deepEqual(db.importBook(data),{id:copy.id,already:true});
  const shadow=db.run(copy.id);assert.equal(shadow.storage.counts.requests,0);
  assert.notEqual(shadow.book.epoch,data.epoch);assert.deepEqual(shadow.book.events,data.events);
  send('confirm',{orderId});
  assert.equal(db.run(copy.id).book.balances.frozen,13);
  assert.equal(db.run('lab').book.balances.frozen,0);
});
test('39 数据库管理接口校验来源、模拟角色、数据格式和大小，不开放路径与 SQL',async t=>{
  const folder=temp(t);
  const server=createService(folder),url=await start(server,0);
  const post=(op,body,extra={})=>fetch(url+'api/database/'+op,{method:'POST',
    headers:{'Content-Type':'application/json',...extra},body:JSON.stringify(body)});
  try {
    const health=await fetch(url+'api/health').then(r=>r.json());
    assert.equal(health.storage,'sqlite');assert.equal(health.file,FILE);assert.equal(health.schema,3);
    const now=await fetch(url+'api/state?book=demo').then(r=>r.json());
    const poll=await fetch(url+'api/state?book=demo&since='+now.stamp).then(r=>r.json());
    assert.equal(poll.unchanged,true);assert.ok(!poll.book);
    assert.equal(now.storage.instance,health.instance);assert.equal(now.storage.counts.entries,16);
    const admin={role:'admin'};
    for(const op of ['check','backup','import']){
      for(const role of [null,'helper','requester']) assert.equal((await post(op,{role})).status,403);
      assert.equal((await post(op,admin,{Origin:'http://invalid.example'})).status,403);
      assert.equal((await post(op,admin,{'Content-Type':'text/plain'})).status,415);
      assert.equal((await fetch(url+'api/database/'+op)).status,404);
    }
    assert.equal((await post('sql',admin)).status,404);
    assert.equal((await post('restore',admin)).status,404);
    assert.equal((await post('backup',{...admin,padding:'汉'.repeat(41000)})).status,413);
    assert.equal((await post('import',admin)).status,400);
    const valid={...admin,data:{format:'tongzhou.book.v1',book:now.book}};
    const altered=structuredClone(valid);altered.data.book.balances.frozen=0;
    assert.equal((await post('import',altered)).status,422);
    assert.equal((await post('check',admin)).status,200);
    const result=await (await post('backup',{...admin,path:'ignored.sqlite'})).json();
    assert.ok(!fs.existsSync(path.join(folder,'ignored.sqlite')));
    assert.equal(checkFile(path.join(folder,'backups',result.name)).books,2);
    assert.equal((await fetch(url+'data/backups/'+result.name)).status,404);
    const copy=await (await post('import',valid)).json();
    assert.equal(copy.already,false);
    assert.equal((await (await post('import',valid)).json()).already,true);
    assert.equal((await (await post('check',admin)).json()).books,3);
  }finally{await new Promise(r=>{server.close(r);server.closeAllConnections();});}
});
test('40 命令行迁移和追加复制互不覆盖，重复复制不新增，错误数据库版本拒开',t=>{
  const folder=temp(t);
  const from=path.join(folder,OLD_FILE);
  const target=path.join(folder,'另一处数据');
  const old=oldDatabase(folder,[E.dispatch(null,'lab',null,BASE).book]);
  old.close();
  const data=fs.readFileSync(from);
  const args=['migrate',from,'--data',target];
  assert.equal(main(args).books,2);
  assert.throws(()=>main(args),/空目录/);
  const add=['import-old',from,'历史','--data',target];
  assert.equal(main(add).books,3);
  const again=main(add);assert.equal(again.books,3);assert.equal(again.copies[0].already,true);
  assert.deepEqual(fs.readFileSync(from),data);
  assert.throws(()=>checkFile(from),/不受支持/);
  const db=new DatabaseSync(path.join(target,FILE));
  db.exec('PRAGMA user_version=100');db.close();
  assert.throws(()=>new LedgerDatabase(target),/不受支持/);
});
test('41 余额被外部更改时核查和新指令都停止，冻结数与事件数保持现场',t=>{
  const {db,create,cmd}=fixture(t);
  const id=create(28);const v=db.run('lab');
  const outside=new DatabaseSync(db.file);
  try{outside.exec("UPDATE accounts SET balance=99 WHERE book_id='lab' AND code='available'");}finally{outside.close();}
  assert.throws(()=>db.run('lab',null,v.stamp),/重放失败/);
  assert.throws(()=>db.run('lab',cmd('accept',{orderId:id})),/重放失败/);
  assert.throws(()=>db.check(),/复算/);
  assert.equal(db.meta('lab').revision,1);
  assert.equal(db.sql("SELECT frozen FROM v_book_balances WHERE book_id='lab'").get().frozen,28);
});
test('42 两个独立进程同时确认同一单，只能有一个成功，重启后同一编号可安全重试',async t=>{
  const {spawn}=require('node:child_process');
  const children=[];
  const folder=temp(t,async()=>{
    await Promise.all(children.map(c=>new Promise(resolve=>{
      if(c.exitCode!==null||c.signalCode!==null) return resolve();
      c.once('exit',resolve);c.kill();
    })));
  });
  const launch=()=>new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[path.join(__dirname,'../server.cjs'),'--data',folder,'--port','0','--no-open'],
      {windowsHide:true,stdio:['ignore','pipe','pipe']});
    children.push(child);
    let out='',errors='';
    const timeout=setTimeout(()=>reject(new Error('启动独立测试进程超时。'+errors)),12000);
    child.once('error',e=>{clearTimeout(timeout);reject(e);});
    child.once('exit',()=>{clearTimeout(timeout);reject(new Error('独立进程提前结束。'+errors));});
    child.stderr.on('data',b=>{errors+=b;});
    child.stdout.on('data',b=>{
      out+=b;
      const addr=out.match(/http:\/\/127\.0\.0\.1:\d+\//);
      if(addr){clearTimeout(timeout);resolve(addr[0]);}
    });
  });
  const [a,b]=await Promise.all([launch(),launch()]);
  assert.notEqual(a,b);
  const get=url=>fetch(url+'api/state?book=lab').then(r=>r.json());
  const first=await get(a);assert.equal(first.storage.instance,(await get(b)).storage.instance);
  const post=(url,op,role,requestId,props)=>fetch(url+'api/act',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({book:'lab',command:{epoch:first.book.epoch,op,actor:role,role,requestId,...props}})}).then(r=>r.json());
  const {orderId}=(await post(a,'create','requester','a1',{title:'进程间同步',amount:22,timeoutSec:90})).result;
  assert.ok((await post(b,'accept','helper','b1',{orderId})).result.ok);
  assert.ok((await post(a,'deliver','helper','a2',{orderId,note:'交接完毕'})).result.ok);
  const replies=await Promise.all(Array.from({length:20},(_,i)=>post(i%2?a:b,'confirm','requester','pay'+i,{orderId})));
  const winner=replies.findIndex(v=>v.result.ok);
  assert.equal(replies.filter(v=>v.result.ok).length,1);
  assert.equal(replies.filter(v=>v.result.code==='CLOSED').length,19);
  for(const url of [a,b]) {
    const end=await get(url);assert.equal(end.storage.counts.entries,4);
    assert.deepEqual(end.book.balances,{available:78,frozen:0,earned:22});
  }
  await Promise.all(children.map(c=>new Promise(r=>{c.once('exit',r);c.kill();})));
  const restarted=await launch();
  const retry=await post(restarted,'confirm','requester','pay'+winner,{orderId});
  assert.equal(retry.result.code,'REPLAY');
  assert.equal(retry.storage.counts.entries,4);assert.equal(retry.storage.counts.requests,4);
});
