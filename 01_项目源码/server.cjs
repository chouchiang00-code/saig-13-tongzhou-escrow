'use strict';
const {DatabaseSync} = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {spawn} = require('node:child_process');
const Engine = require('./src/engine.js');

const HOST='127.0.0.1';
const VERSION='2.0.0';
function database(folder) {
  fs.mkdirSync(folder,{recursive:true});
  const db = new DatabaseSync(path.join(folder,'tongzhou.sqlite'));
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS books(id TEXT PRIMARY KEY, data TEXT NOT NULL, next_due INTEGER);');
  const get = db.prepare('SELECT data FROM books WHERE id=?');
  const put = db.prepare('INSERT INTO books(id,data,next_due) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,next_due=excluded.next_due');
  const due = db.prepare('SELECT id FROM books WHERE next_due IS NOT NULL AND next_due<=?');
  const list = db.prepare('SELECT data FROM books ORDER BY rowid');
  function run(key, command = null) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const row = get.get(key);
      const tx = Engine.dispatch(row && JSON.parse(row.data),key,command);
      if (tx.changed) {
        const book=tx.book;
        const next = book.orders.reduce((t,o) => o.state==='waiting' ? Math.min(t,o.deadline-book.offset) : t,Infinity);
        put.run(key,JSON.stringify(book),Number.isFinite(next)?next:null);
      }
      db.exec('COMMIT');
      return tx.view;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  run('demo'); run('lab');
  function sweep() {
    for (const {id} of due.all(Date.now())) {
      try { run(id); } catch { console.error('无法检查某一账本到期时间，请核查本地账本文件。'); }
    }
  }
  const timer = setInterval(sweep,500); timer.unref();
  return {run,books:()=>list.all().map(row=>Engine.summary(JSON.parse(row.data))),
    close:()=>{clearInterval(timer); db.close();}};
}

function createService(folder=path.join(__dirname,'data')) {
  const local = database(folder);
  const server=http.createServer({requestTimeout:10000,headersTimeout:10000}, async (req,res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Referrer-Policy','no-referrer');
    const send=(status,body,type='application/json; charset=utf-8')=>{
      res.writeHead(status,{'Content-Type':type});
      res.end(typeof body==='string'||Buffer.isBuffer(body) ? body : JSON.stringify(body));
    };
    const error=(status,code,message)=>send(status,{result:{ok:false,code,message}});
    try {
      const port=server.address().port, host=req.headers.host;
      if (![HOST+':'+port,'localhost:'+port].includes(host) ||
          (req.headers.origin && req.headers.origin!=='http://'+host) ||
          (req.headers['sec-fetch-site'] && !['same-origin','none'].includes(req.headers['sec-fetch-site']) && req.headers['sec-fetch-mode']!=='navigate'))
        return error(403,'ORIGIN','仅允许从本机沙盒页面访问。');
      if (!req.url.startsWith('/') || req.url.startsWith('//')) return error(400,'INVALID','请求地址不合法。');
      const u=new URL(req.url,'http://'+host);
      if (req.method==='GET') {
        for (const name of ['发单端.html','接单端.html','管理端.html']) {
          if(u.pathname==='/'+encodeURIComponent(name))
            return send(200,fs.readFileSync(path.join(__dirname,name)),'text/html; charset=utf-8');
        }
        if (u.pathname==='/' || u.pathname==='/index.html') {
          send(200,fs.readFileSync(path.join(__dirname,'index.html')),'text/html; charset=utf-8'); return;
        }
        if (u.pathname==='/favicon.ico') return send(204,'','image/x-icon');
        if (u.pathname==='/api/health') return send(200,{app:'tongzhou-13',version:VERSION});
        if (u.pathname==='/api/books') return send(200,{books:local.books()});
        if (u.pathname==='/api/state') {
          const key=u.searchParams.get('book')??'demo';
          if (!Engine.isBookId(key)) return error(400,'INVALID','账本编号无效。');
          const result=local.run(key);
          return send(result.book?200:404,result);
        }
      }
      if (req.method==='POST' && u.pathname==='/api/act') {
        if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))
          return error(415,'FORMAT','请发送 JSON 数据。');
        let raw='';
        req.setEncoding('utf8');
        for await (const chunk of req) {
          raw += chunk;
          if (raw.length>116384) return error(413,'TOO_LARGE','单次请求过长。');
        }
        let body;
        try { body=JSON.parse(raw); } catch {return error(400,'FORMAT','JSON 格式错误。');}
        if (!Engine.isBookId(body?.book) || !body?.command || typeof body.command!=='object' ||
            Array.isArray(body.command) || typeof body.command.op!=='string')
          return error(400,'INVALID','请指定账本和操作。');
        const {command}=body;
        if (!command.actor || !Engine.canAct(command.role,command.op,command.actor))
          return error(403,'ROLE','该端无权执行此操作。');
        const result=local.run(body.book,command);
        return send(result.result.ok?200:409,result);
      }
      error(404,'NOT_FOUND','没有此入口。');
    } catch {
      if (!res.headersSent) error(500,'STORAGE','本地服务异常。请检查文件、磁盘可用空间与写权限后重试。');
    }
  });
  server.on('close',local.close);
  return server;
}
function start(server,port=8013) {
  return new Promise((resolve,reject)=>{
    const ready=()=>{server.off('error',fail);resolve('http://'+HOST+':'+server.address().port+'/');};
    const fail=e=>{
      if (e.code==='EADDRINUSE' && port!==0) {
        port=0;
        server.listen(0,HOST);
      } else reject(e);
    };
    server.on('error',fail);
    server.once('listening',ready);
    server.listen(port,HOST);
  });
}
if (require.main===module) {
  try {
    const args = process.argv.slice(2);
    const arg = (name,fallback) => args.includes(name) ? args[args.indexOf(name)+1] : fallback;
    const folder=path.resolve(arg('--data',path.join(__dirname,'data')));
    const port=Number(arg('--port','8013'));
    if (!Number.isInteger(port)||port<0||port>65535) throw new Error('端口应为 0 至 65535 的整数。');
    if (!fs.existsSync(path.join(__dirname,'index.html'))) throw new Error('缺少 index.html。请完整解压本项目。');
    const server = createService(folder);
    const stop=()=>{server.close();server.closeAllConnections();};
    process.on('SIGINT',stop); process.on('SIGTERM',stop);
    start(server,port).then(url=>{
      console.log('同舟 · 三端互助担保沙盒（仅虚拟积分）\n发单端 '+url+'?role=requester\n接单端 '+url+'?role=helper\n管理端 '+url+'?role=admin'+'\n请保持窗口开启。按 Ctrl+C 停止本机服务。');
      if (args.includes('--open') && !args.includes('--no-open') && process.platform==='win32') {
        const open = spawn('rundll32.exe',['url.dll,FileProtocolHandler',url],{detached:true,stdio:'ignore',windowsHide:true});
        open.on('error',()=>console.log('请手动打开以上地址。')); open.unref();
      }
    }).catch(e=>{console.error('启动失败：'+e.message);stop();process.exitCode=1;});
  } catch(e) {console.error('启动失败：'+e.message);process.exitCode=1;}
}
module.exports={createService,start};
