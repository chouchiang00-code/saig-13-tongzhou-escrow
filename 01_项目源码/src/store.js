'use strict';
const Store = (() => {
  const local = location.protocol==='file:';
  const E=window.Escrow;
  let ready, versionCheck;
  function open() {
    if (!ready) ready = new Promise((resolve,reject)=>{
      const request = indexedDB.open('tongzhou13-v1:'+location.pathname,1);
      request.onupgradeneeded=()=>request.result.createObjectStore('books',{keyPath:'id'});
      request.onerror=()=>reject(request.error);
      request.onsuccess=()=>{request.result.onversionchange=()=>request.result.close();resolve(request.result);};
      request.onblocked=()=>reject(new Error('请关闭旧版本标签页后再试。'));
    });
    return ready;
  }
  async function fileRun(book,command) {
    const db=await open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('books','readwrite');
      const rows=tx.objectStore('books');
      let view;
      const req=rows.get(book);
      req.onsuccess=()=>{
        try {
          const result=E.dispatch(req.result,book,command);
          if (result.changed) rows.put(result.book);
          view=result.view;
        } catch(e) { tx.abort(); reject(e); }
      };
      tx.oncomplete=()=>resolve(view);
      tx.onabort=()=>reject(tx.error || new Error('未能保存本地账本。'));
    });
  }
  async function request(path,body,timeout=10000) {
    const response=await fetch(path,{cache:'no-store',signal:AbortSignal.timeout(timeout),
      ...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
    const data=await response.json();
    if (response.status>=500) throw new Error(data?.result?.message||'本机服务异常。');
    return data;
  }
  async function books() {
    if (!local) return (await request('/api/books')).books;
    const db=await open();
    await fileRun('demo',null);
    await fileRun('lab',null);
    return new Promise((resolve,reject)=>{
      const req=db.transaction('books').objectStore('books').getAll();
      req.onsuccess=()=>resolve(req.result.map(E.summary));
      req.onerror=()=>reject(req.error);
    });
  }
  async function run(book,command=null,since='') {
    if (command && !E.canAct(command.role,command.op,command.actor))
      return {result:{ok:false,code:'ROLE',message:'该端无权执行此操作。'}};
    if (local) return fileRun(book,command);
    if (!versionCheck||command) versionCheck=request('/api/health').catch(error=>{versionCheck=null;throw error;});
    const health=await versionCheck;
    if (health.version!=='3.0.0'||health.storage!=='sqlite'||health.schema!==3) {
      versionCheck=null;
      return {result:{code:'OLD',message:'当前窗口连接的是旧版服务，请重新运行「启动沙盒.cmd」并使用新地址。'}};
    }
    const path='/api/state?book='+encodeURIComponent(book)+(since?'&since='+encodeURIComponent(since):'');
    const next=await (command?request('/api/act',{book,command}):request(path));
    if (next.book&&!next.storage) {versionCheck=null;throw new Error('请使用 3.0.0 数据库服务。');}
    return next;
  }
  async function database(action,data) {
    if(local||!['check','backup','import'].includes(action)) throw new Error('请使用数据库版管理端。');
    const reply=await request('/api/database/'+action,{role:'admin',data},90000);
    if(!reply.ok) throw new Error(reply.result?.message||'数据库操作失败。');
    return reply;
  }
  return Object.freeze({local,books,run,database});
})();
