// 本地预演与原生测试适配器。线上 Worker 只包含 server 和 public，无法加载这个文件。
import './build.mjs';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createServer} from 'node:http';
import {randomBytes,createHash} from 'node:crypto';
const root=path.dirname(fileURLToPath(import.meta.url));
const worker=(await import('./dist/server/index.js')).default;
export function environment(file=':memory:',options={}) {
  const sql=new DatabaseSync(file);
  sql.exec(`PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS migrations(name TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS local_photos(id TEXT PRIMARY KEY, body BLOB);
    CREATE TABLE IF NOT EXISTS local_config(id TEXT PRIMARY KEY, value TEXT);`);
  for(const name of fs.readdirSync(path.join(root,'drizzle')).filter(n=>n.endsWith('.sql')).sort()){
    if(!sql.prepare('SELECT 1 FROM migrations WHERE name=?').get(name)){
      sql.exec('BEGIN IMMEDIATE');
      try {
        sql.exec(fs.readFileSync(path.join(root,'drizzle',name),'utf8'));
        sql.prepare('INSERT INTO migrations VALUES(?)').run(name);sql.exec('COMMIT');
      }catch(e){sql.exec('ROLLBACK');throw e;}
    }
  }
  const config=field=>{
    sql.prepare('INSERT OR IGNORE INTO local_config VALUES(?,?)').run(field,randomBytes(48).toString('hex'));
    return sql.prepare('SELECT value FROM local_config WHERE id=?').get(field).value;
  };
  class Prepared {
    constructor(query,params=[]){this.query=query;this.params=params;}
    bind(...args){return new Prepared(this.query,args);}
    execute(){
      const q=sql.prepare(this.query);
      return {results:q.columns().length?q.all(...this.params):(q.run(...this.params),[]),success:true};
    }
    async first(){return this.execute().results[0]??null;}
    async all(){return this.execute();}
    async run(){return this.execute();}
  }
  const DB={
    prepare:query=>new Prepared(query),
    async batch(items){
      sql.exec('BEGIN IMMEDIATE');
      try{
        const results=items.map(item=>item.execute());
        sql.exec('COMMIT');return results;
      }catch(e){sql.exec('ROLLBACK');throw e;}
    }
  };
  const BUCKET={
    async put(id,body){sql.prepare('INSERT INTO local_photos VALUES(?,?)').run(id,body);},
    async get(id){const row=sql.prepare('SELECT body FROM local_photos WHERE id=?').get(id);
      return row?{arrayBuffer:async()=>Uint8Array.from(row.body).buffer}:null;},
    async delete(id){sql.prepare('DELETE FROM local_photos WHERE id=?').run(id);}
  };
  const TZ_OWNER_SHA256=options.owner?createHash('sha256').update(options.owner).digest('hex'):'';
  const env={DB,BUCKET,LOCAL_ONLY:true,TZ_OWNER_SHA256,TZ_PEPPER:config('pepper'),...options};
  return {env,sql,fetch:r=>worker.fetch(r,env),close:()=>sql.close()};
}
export async function serve(store,port=0) {
  const server=createServer(async(req,res)=>{
    try {
      const host='127.0.0.1:'+server.address().port;
      if(req.headers.host!==host||!req.url.startsWith('/')||req.url.startsWith('//')){res.writeHead(403);return res.end();}
      const args={method:req.method,headers:req.headers};
      if(req.method==='POST'){args.body=req;args.duplex='half';}
      const result=await store.fetch(new Request('http://'+host+req.url,args));
      res.writeHead(result.status,Object.fromEntries(result.headers));
      res.end(Buffer.from(await result.arrayBuffer()));
    }catch{res.writeHead(500);res.end();}
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(port,'127.0.0.1',resolve));
  return {server,url:'http://127.0.0.1:'+server.address().port+'/',stop:()=>new Promise(r=>{server.close(r);server.closeAllConnections();})};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const dir=path.join(root,'.local');fs.mkdirSync(dir,{recursive:true});
  const promote=process.argv[2]==='--promote';
  const owner=promote?randomBytes(32).toString('hex'):undefined;
  const store=environment(path.join(dir,'preview.sqlite'),{owner,onError:e=>console.error(e.message)});
  if(promote){
    try{
      const handle=(process.argv[3]||'').trim().normalize('NFKC').toLowerCase();
      const user=store.sql.prepare('SELECT id,display FROM members WHERE handle=?').get(handle);
      if(!user)throw Error('请先在本机预演版注册该账号。');
      // 走与线上相同的检查，防止给未结订单的当事人授权，或重复绑定。
      const origin='http://127.0.0.1';
      const r=await store.fetch(new Request(origin+'/api/appoint',{method:'POST',
        headers:{Origin:origin,'X-Owner-Code':owner,'X-Tongzhou':'4','Content-Type':'application/json'},
        body:JSON.stringify({memberId:user.id,confirm:user.display})}));
      if(!r.ok)throw Error((await r.json()).message);
      console.log('已更新本机预演账号，请重新登录。云端账号不受影响。');
    }catch(error){console.error(error.message);process.exitCode=1;}
    finally{store.close();}
  }else{
    let app;
    for(let port=Number(process.env.PORT||8413);;port+=100){
      try{app=await serve(store,port);break}
      catch(e){
        if(process.env.PORT||!['EADDRINUSE','EACCES'].includes(e.code)||port>65435){store.close();throw e}
      }
    }
    console.log('同舟 · 本地预演（仅本机 SQLite，云端数据独立） '+app.url);
    process.on('SIGINT',async()=>{await app.stop();store.close();process.exit();});
  }
}
