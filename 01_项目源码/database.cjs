'use strict';
// SQLite 是本机服务的唯一持久化来源。账本快照仅用于业务规则、核账和 HTTP 响应。
const { DatabaseSync } = require('node:sqlite');
const { createHash,randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const Engine = require('./src/engine.js');

const FILE='tongzhou-v3.sqlite', OLD_FILE='tongzhou.sqlite';
const APPLICATION_ID=1415188785, VERSION=3, JPEG='data:image/jpeg;base64,';
const digest=value=>createHash('sha256').update(value).digest('hex');
const balances=x=>[x.available,x.frozen,x.earned];
const simpleText=(s,n)=>typeof s==='string'&&s.length>0&&s.length<=n&&s===s.trim()&&!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(s);
const maxTime=253402271999999;
function ensure(condition,message) {
  if(!condition) throw new Error(message);
}
function timeOf(meta,wall) {
  return Math.max(meta.last_event_at,wall+meta.offset_ms);
}
function inspectInput(book) {
  ensure(book && Engine.isBookId(book.id) && simpleText(book.title,20) &&
    /^[a-zA-Z0-9_-]{1,96}$/.test(book.epoch) && typeof book.epoch==='string' &&
    Number.isSafeInteger(book.opened) && book.opened>0 && book.lastEvent<maxTime &&
    Number.isSafeInteger(book.offset) && book.offset>=0 && book.offset<=3660*86400000 &&
    Array.isArray(book.events) && Array.isArray(book.orders),'账本格式不正确。');
  for(const o of book.orders) {
    ensure(simpleText(o.title,48) && o.deadline<maxTime && o.deadline-o.created>=1000 &&
      (o.deadline-o.created)%1000===0 && Object.hasOwn(Engine.STATUS,o.state),'订单参数不正确。');
  }
  for(const e of book.events) {
    ensure(Object.hasOwn(Engine.ACTION,e.type) && Object.hasOwn(Engine.ACTOR,e.actor) &&
      simpleText(e.note,512) && Array.isArray(e.lines) &&
      (!e.photo||e.type==='dispute'||e.type==='deliver'),'记录格式不正确。');
  }
  const audit=Engine.audit(book);
  ensure(audit.ok,'账本复算未通过。'+(audit.faults[0]||''));
  return audit;
}
function asCurrent(book) {
  return book.schema===1 ? {...book,schema:2,legacyEvents:book.events.length} : book;
}
function readLegacy(file) {
  const source=new DatabaseSync(path.resolve(file),{readOnly:true});
  try {
    source.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000; BEGIN;');
    ensure(source.prepare("SELECT type FROM sqlite_schema WHERE name='books'").get()?.type==='table',
      '找不到旧版账本表。');
    const rows=source.prepare('SELECT id,data FROM books ORDER BY rowid').all();
    return rows.map(row=>{
      const b=JSON.parse(row.data);
      ensure(b.id===row.id && Array.isArray(b.requests),'旧账本编号或请求记录异常。');
      inspectInput(b);
      const ids=new Set();
      for(const r of b.requests) {
        ensure(!ids.has(r.id) && typeof r.id==='string' && typeof r.fingerprint==='string' && r.result?.ok===true &&
          /^[a-zA-Z0-9_-]{1,96}$/.test(r.id),'旧账本存在无效的请求编号。');
        ids.add(r.id);
        r.fingerprint=digest(r.fingerprint);
      }
      return asCurrent(b);
    });
  } finally {source.close();}
}
function signature(db) {
  return db.prepare('PRAGMA user_version').get().user_version===VERSION &&
    db.prepare('PRAGMA application_id').get().application_id===APPLICATION_ID;
}

class LedgerDatabase {
  constructor(folder,{readOnly=false,file,legacy,wall=Date.now}={}) {
    this.folder=path.resolve(folder);
    this.file=file||path.join(this.folder,FILE);
    this.wall=wall;
    this.statements=new Map();
    this.changedToken=randomUUID();
    this.readOnly=readOnly;
    if(!readOnly) fs.mkdirSync(this.folder,{recursive:true});
    this.db=new DatabaseSync(this.file,{readOnly});
    try {
      this.db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF;');
      if(!readOnly){
        const version=this.db.prepare('PRAGMA user_version').get().user_version;
        const empty=!this.db.prepare('SELECT name FROM sqlite_schema WHERE name NOT LIKE \'sqlite_%\' LIMIT 1').get();
        if(legacy) ensure(fs.existsSync(legacy),'找不到原数据库文件。');
        if(!version&&empty) this.initialize(legacy||path.join(this.folder,OLD_FILE));
        else if(legacy) throw new Error('目标数据库已经存在。请指定空目录，或使用导入副本功能。');
      }
      ensure(signature(this.db),'数据库文件或版本不受支持，已停止打开。');
      if(readOnly) this.db.exec('PRAGMA query_only=ON;');
      else this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
      this.instance=this.sql('SELECT uuid FROM instance WHERE id=1').get().uuid;
      this.sqlite=this.sql('SELECT sqlite_version() AS version').get().version;
    } catch(e) {this.close();throw e;}
  }
  sql(text) {
    if(!this.statements.has(text)) this.statements.set(text,this.db.prepare(text));
    return this.statements.get(text);
  }
  transaction(write,fn) {
    this.db.exec(write?'BEGIN IMMEDIATE':'BEGIN');
    try {
      const result=fn();
      this.db.exec('COMMIT');
      return result;
    } catch(error) {
      if(this.db.isTransaction) this.db.exec('ROLLBACK');
      throw error;
    }
  }
  initialize(from) {
    this.transaction(true,()=>{
      if(signature(this.db)) return; // 同目录另一实例刚刚完成建表
      this.db.exec(fs.readFileSync(path.join(__dirname,'schema.sql'),'utf8'));
      this.sql('INSERT INTO instance VALUES(1,?,?)').run(randomUUID(),this.wall());
      // 旧库只读并通过 SQLite 读取其 WAL 快照。整批迁移与建表一起提交或回滚。
      if(fs.existsSync(from)){
        for(const b of readLegacy(from)){
          this.write(b,null,'legacy');
          this.verifyBook(b.id);
        }
      }
      for(const key of ['demo','lab']){
        if(this.meta(key)) continue;
        const seed=Engine.dispatch(null,key,null,this.wall(),digest);
        this.write(seed.book,null,key);
        this.verifyBook(key);
      }
    });
  }
  meta(key) { return this.sql('SELECT * FROM books WHERE id=?').get(key); }
  books() {
    return this.sql(`SELECT b.id,b.title,b.opened_at AS opened,b.opening,
      (SELECT count(*) FROM orders o WHERE o.book_id=b.id) AS count,b.source
      FROM books b ORDER BY b.rowid`).all();
  }
  // 从结构化记录恢复规则引擎所需的账本。只读取本次编号的去重凭据。
  load(meta,requestId) {
    const key=meta.id;
    const accounts=this.sql('SELECT code,balance FROM accounts WHERE book_id=?').all(key);
    ensure(accounts.length===3,'账本的账户不完整。');
    const rawOrders=this.sql('SELECT * FROM orders WHERE book_id=? ORDER BY seq').all(key);
    ensure(rawOrders.every((o,i)=>o.seq===i+1),'订单序列断开。');
    const orders=rawOrders.map(o=>({
      id:o.id,title:o.title,amount:o.amount,created:o.created_at,deadline:o.deadline,
      updated:o.updated_at,state:o.state,acceptedAt:o.accepted_at,delivery:null,dispute:null,
      outcome:o.outcome,decision:null
    }));
    const orderMap=new Map(orders.map(o=>[o.id,o]));
    const lineMap=new Map();
    const lines=this.sql('SELECT * FROM ledger_entries WHERE book_id=? ORDER BY event_id,line_no').all(key);
    for(const row of lines) {
      if(!lineMap.has(row.event_id)) lineMap.set(row.event_id,[]);
      lineMap.get(row.event_id).push({account:row.account,delta:row.delta,before:row.balance_before,after:row.balance_after});
    }
    const records=this.sql(`SELECT e.*,a.jpeg,a.sha256 FROM events e
      LEFT JOIN attachments a ON a.book_id=e.book_id AND a.event_id=e.id
      WHERE e.book_id=? ORDER BY e.seq`).all(key);
    ensure(meta.revision===records.length,'账本版本与操作记录数量不一致。');
    const events=records.map((row,i)=>{
      ensure(row.seq===i+1,'操作序列断开。');
      const e={id:row.id,time:row.at,type:row.kind,actor:row.actor,orderId:row.order_id,
        from:row.from_state,to:row.to_state,note:row.note,
        before:{available:row.before_available,frozen:row.before_frozen,earned:row.before_earned},
        after:{available:row.after_available,frozen:row.after_frozen,earned:row.after_earned},
        lines:lineMap.get(row.id)||[]};
      if(e.type==='advance') e.step=row.step_ms;
      if(e.type==='limits'||e.type==='hold') e.limits={single:row.single_limit,daily:row.daily_limit};
      if(e.type==='limits') e.previous={single:row.old_single,daily:row.old_daily};
      if(e.type==='hold') {e.title=row.hold_title;e.deadline=row.hold_deadline;}
      ensure(row.sha256===row.photo_digest,'凭证图片缺失或校验不通过。');
      const o=orderMap.get(e.orderId);
      if(e.type==='dispute'||e.type==='deliver') {
        const proof={actor:e.actor,time:e.time,note:e.note};
        if(row.jpeg) {
          ensure(digest(row.jpeg)===row.sha256,'凭证图片校验不通过。');
          e.photo=proof.photo=JPEG+Buffer.from(row.jpeg).toString('base64');
        } else if(i>=meta.legacy_events) e.photo=proof.photo=null;
        o[e.type==='deliver'?'delivery':'dispute']=proof;
      }
      if(e.type==='ruleRelease'||e.type==='ruleRefund'){
        o.decision={actor:e.actor,note:e.note,time:e.time,decision:e.type==='ruleRefund'?'refund':'release'};
      }
      return e;
    });
    const r=typeof requestId==='string'?this.sql('SELECT * FROM requests WHERE book_id=? AND request_id=?').get(key,requestId):null;
    return {
      schema:2,legacyEvents:meta.legacy_events,id:key,title:meta.title,epoch:meta.epoch,
      opened:meta.opened_at,lastEvent:meta.last_event_at,offset:meta.offset_ms,opening:meta.opening,
      balances:Object.fromEntries(accounts.map(a=>[a.code,a.balance])),
      limits:{single:meta.single_limit,daily:meta.daily_limit},orders,events,
      requests:r?[{id:r.request_id,fingerprint:r.fingerprint,result:JSON.parse(r.result)}]:[]
    };
  }
  write(book,prev,source='new',sourceDigest=null) {
    const key=book.id;
    const next=book.orders.reduce((due,o)=>o.state==='waiting'?Math.min(due,o.deadline-book.offset):due,Infinity);
    const revision=book.events.length;
    const fields=[book.lastEvent,book.offset,book.limits.single,book.limits.daily,revision,Number.isFinite(next)?next:null,this.wall()];
    if(prev&&prev.epoch!==book.epoch) {
      ensure(key==='demo','只有示例账本可以重置。');
      this.sql('DELETE FROM books WHERE id=?').run(key);
      prev=null;source='demo';
    }
    if(!prev) {
      this.sql(`INSERT INTO books(id,epoch,title,opening,opened_at,legacy_events,source,source_digest,
       last_event_at,offset_ms,single_limit,daily_limit,revision,next_due,saved_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(key,book.epoch,book.title,book.opening,book.opened,
        book.legacyEvents,source,sourceDigest,...fields);
      for(const code of Object.keys(Engine.ACCOUNT)){
        this.sql('INSERT INTO accounts(book_id,code,balance) VALUES(?,?,?)').run(key,code,code==='available'?book.opening:0);
      }
    } else {
      const update=this.sql(`UPDATE books SET last_event_at=?,offset_ms=?,single_limit=?,daily_limit=?,
        revision=?,next_due=?,saved_at=? WHERE id=? AND epoch=? AND revision=?`)
        .run(...fields,key,prev.epoch,prev.revision);
      ensure(update.changes===1,'账本版本发生变化，已撤销写入。');
    }
    const start=prev?.revision??0;
    const touched=new Set(book.events.slice(start).map(e=>e.orderId));
    for (const [i,o] of book.orders.entries()) {
      if(!touched.has(o.id)) continue;
      this.sql(`INSERT INTO orders(book_id,id,seq,title,amount,state,created_at,deadline,updated_at,accepted_at,outcome)
        VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(book_id,id) DO UPDATE SET state=excluded.state,
        updated_at=excluded.updated_at,accepted_at=excluded.accepted_at,outcome=excluded.outcome`)
        .run(key,o.id,i+1,o.title,o.amount,o.state,o.created,o.deadline,o.updated,o.acceptedAt,o.outcome);
    }
    for(let i=start;i<revision;i++) {
      const e=book.events[i];
      const jpeg=e.photo?Buffer.from(e.photo.slice(JPEG.length),'base64'):null;
      const checksum=jpeg?digest(jpeg):null;
      this.sql(`INSERT INTO events(book_id,id,seq,at,kind,actor,order_id,from_state,to_state,note,
       before_available,before_frozen,before_earned,after_available,after_frozen,after_earned,
       single_limit,daily_limit,old_single,old_daily,hold_title,hold_deadline,step_ms,photo_digest)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        key,e.id,i+1,e.time,e.type,e.actor,e.orderId,e.from,e.to,e.note,...balances(e.before),...balances(e.after),
        e.limits?.single??null,e.limits?.daily??null,e.previous?.single??null,e.previous?.daily??null,
        e.title??null,e.deadline??null,e.step??null,checksum);
      if(jpeg) this.sql('INSERT INTO attachments VALUES(?,?,?,?)').run(key,e.id,jpeg,checksum);
      for(const [pos,l] of e.lines.entries()){
        this.sql('INSERT INTO ledger_entries VALUES(?,?,?,?,?,?,?)').run(key,e.id,pos+1,l.account,l.delta,l.before,l.after);
      }
    }
    for (const r of book.requests) {
      // 重试时只可能载入同一条请求。不同内容复用请求号由业务层拒绝。
      this.sql(`INSERT INTO requests(book_id,request_id,fingerprint,result) VALUES(?,?,?,?)
        ON CONFLICT(book_id,request_id) DO NOTHING`).run(key,r.id,r.fingerprint,JSON.stringify(r.result));
    }
    // 防止仅有借方、错账或业务余额与 SQL 账户不一致的事务被提交。
    return this.reconcile(book,this.meta(key));
  }
  reconcile(book,meta) {
    const key=book.id;
    const s=this.sql('SELECT * FROM v_book_balances WHERE book_id=?').get(key);
    const totals=this.sql(`SELECT
      (SELECT count(*) FROM accounts WHERE book_id=?) AS accounts,
      (SELECT count(*) FROM events WHERE book_id=?) AS events,
      (SELECT count(*) FROM attachments WHERE book_id=?) AS attachments,
      (SELECT count(*) FROM requests WHERE book_id=?) AS requests,
      (SELECT min(deadline) FROM orders WHERE book_id=? AND state='waiting') AS deadline`).get(key,key,key,key,key);
    const usage=Engine.usage(book,timeOf(meta,this.wall()));
    const used=this.sql('SELECT used FROM v_daily_usage WHERE book_id=? AND day=?').get(key,usage.today)?.used??0;
    const expected=book.events.reduce((n,e)=>n+e.lines.length,0);
    const due=totals.deadline===null?null:totals.deadline-meta.offset_ms;
    ensure(s&&s.difference===0 && s.opening===book.opening && s.order_count===book.orders.length &&
      s.available===book.balances.available && s.frozen===book.balances.frozen && s.earned===book.balances.earned &&
      s.posted_available===s.available && s.posted_frozen===s.frozen && s.posted_earned===s.earned &&
      s.pending+s.waiting===s.frozen && s.paid===s.earned && totals.events===meta.revision &&
      meta.revision===book.events.length && s.entry_count===expected && totals.accounts===3 &&
      used===usage.used && meta.next_due===due,
      '数据库核对失败，账户、订单、日额度或流水不一致。');
    return {
      sqlite:this.sqlite,schema:VERSION,file:FILE,instance:this.instance,source:meta.source,savedAt:meta.saved_at,
      counts:{...totals,orders:s.order_count,entries:s.entry_count,deadline:undefined},
      posted:{available:s.posted_available,frozen:s.posted_frozen,earned:s.posted_earned},
      pending:s.pending,waiting:s.waiting,paid:s.paid,returned:s.returned,difference:s.difference
    };
  }
  verifyBook(key) {
    const meta=this.meta(key);
    ensure(meta,'找不到账本。');
    const book=this.load(meta);
    inspectInput(book);
    return this.reconcile(book,meta);
  }
  // 未变更的轮询只访问版本、时钟和截止时间，不读取照片、流水或重算账本。
  stamp(meta,now) {
    const changed=this.sql('PRAGMA data_version').get().data_version;
    return [this.changedToken,changed,meta.epoch,meta.revision,Engine.beijingDay(now)].join('.');
  }
  run(key,command=null,since='') {
    ensure(!this.readOnly,'数据库为只读。');
    const hint=command?null:this.meta(key);
    if(!command && hint && since) {
      const wall=this.wall(),now=timeOf(hint,wall);
      if((hint.next_due===null || hint.next_due>wall) && since===this.stamp(hint,now))return {unchanged:true,now};
    }
    return this.transaction(true,()=>{
      const prev=this.meta(key);
      const original=prev?this.load(prev,command?.requestId):null;
      const tx=Engine.dispatch(original,key,command,this.wall(),digest);
      if(!tx.book) return tx.view;
      if(!tx.view.audit.ok) throw new Error('账目重放失败，数据库已停止写入。');
      const saved=tx.changed?this.write(tx.book,prev):null;
      const meta=tx.changed?this.meta(key):prev;
      tx.view.storage=saved||this.reconcile(tx.book,meta);
      tx.view.stamp=this.stamp(meta,tx.view.now);
      return tx.view;
    });
  }
  sweep() {
    for(const {id} of this.sql('SELECT id FROM books WHERE next_due<=?').all(this.wall())) {
      try { this.run(id); }
      catch { console.error('有一笔到期检查未完成，已保留原数据。请在管理端核查数据库。'); }
    }
  }
  check() {
    return this.transaction(false,()=>{
      const integrity=this.sql('PRAGMA integrity_check').all();
      ensure(integrity.length===1&&integrity[0].integrity_check==='ok','SQLite 文件完整性检查未通过。');
      ensure(this.sql('PRAGMA foreign_key_check').all().length===0,'数据库外键检查未通过。');
      const books=this.books();
      ensure(books.some(b=>b.id==='demo') && books.some(b=>b.id==='lab'),'默认账本不完整。');
      const sum={books:books.length,orders:0,events:0,entries:0,attachments:0};
      for(const info of books) {
        const {counts}=this.verifyBook(info.id);
        for(const field of ['orders','events','entries','attachments']) sum[field]+=counts[field];
      }
      ensure(this.sql("SELECT count(*) AS n FROM sqlite_schema WHERE type='trigger' AND name IN ('ledger_guard','ledger_post','attachment_guard','keep_books')").get().n===4 &&
        this.sql("SELECT count(*) AS n FROM sqlite_schema WHERE type='index' AND name IN ('one_transition','one_settlement')").get().n===2,
        '数据库缺少记账约束，请从完整备份中恢复。');
      return {ok:true,at:this.wall(),instance:this.instance,sqlite:this.sqlite,schema:VERSION,...sum};
    });
  }
  backup() {
    ensure(!this.readOnly,'只读数据库不提供原地备份。');
    const folder=path.join(this.folder,'backups');
    fs.mkdirSync(folder,{recursive:true});
    const now=new Date().toISOString().replace(/\D/g,'').slice(0,14);
    const name='tongzhou-'+now+'-'+randomUUID().slice(0,8)+'.sqlite';
    const file=path.join(folder,name);
    // VACUUM INTO 生成包含 WAL 内容的一致副本，无需停止服务。
    this.db.prepare('VACUUM INTO ?').run(file);
    const result=checkFile(file);
    return {...result,name,bytes:fs.statSync(file).size};
  }
  // 导入生成新账本。原账本和请求编号保留在原系统，避免将旧请求作用于新副本。
  importBook(input,origin='import',prefix='导入') {
    return this.transaction(true,()=>this.copyBook(input,origin,prefix));
  }
  copyBook(input,origin,prefix) {
    const original=asCurrent(input);
    inspectInput(original);
    const hash=digest(JSON.stringify([original.epoch,original.events,original.opening,original.title]));
    const existing=this.sql('SELECT id FROM books WHERE source_digest=?').get(hash);
    if(existing) return {id:existing.id,already:true};
    const title=Array.from(prefix+'·'+original.title).reduce((s,c)=>s.length+c.length<=20?s+c:s,'').trimEnd();
    const b={...original,id:'b_'+randomUUID(),title,epoch:randomUUID(),requests:[]};
    this.write(b,null,origin,hash);
    this.verifyBook(b.id);
    return {id:b.id,already:false};
  }
  importLegacy(file,prefix='旧版') {
    const books=readLegacy(file);
    ensure(simpleText(prefix,10),'来源名称须为 1 至 10 个字符。');
    return this.transaction(true,()=>books.map(b=>this.copyBook(b,'legacy',prefix)));
  }
  close() {this.statements.clear();this.db.close();}
}
function checkFile(file) {
  const db=new LedgerDatabase(path.dirname(file),{file,readOnly:true});
  try{return db.check();} finally{db.close();}
}
module.exports={LedgerDatabase,FILE,OLD_FILE,VERSION,checkFile};
