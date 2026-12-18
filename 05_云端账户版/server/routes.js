async function handle(req,env) {
  const url=new URL(req.url),path=url.pathname,method=req.method;
  const clock=()=>env.LOCAL_ONLY===true&&env.clock?env.clock():Date.now();
  const ctx={req,env,db:env.DB,clock,at:clock()};
  if((method==='GET'||method==='HEAD')&&Object.hasOwn(ASSETS,path)) {
    const [type,text]=ASSETS[path];
    return new Response(method==='HEAD'?null:text,{headers:{...protections,'Content-Type':type+'; charset=utf-8'}});
  }
  if(method==='GET'&&path==='/api/health'){
    const r=await first(ctx.db,"SELECT COUNT(*) AS n FROM sqlite_schema WHERE type='table' AND name IN ('tasks','accounts','events','journal','sessions','members','rules','rate_windows','admin_grants','transaction_guard')");
    if(r?.n!==10||!env.TZ_PEPPER||!env.BUCKET)throw unavailable();
    return success({app:'tongzhou-13',version:APP_VERSION,storage:env.LOCAL_ONLY===true?'sqlite-local':'cloudflare-d1',photos:true,session:Boolean(await sessionDigest(ctx))});
  }
  if(method==='POST') {
    const origin=req.headers.get('Origin');
    allowed(origin===url.origin&&req.headers.get('X-Tongzhou')==='4','请从同舟页面提交操作。');
    const b=await bodyOf(req,path==='/api/act'?120000:4096);
    const route=path.match(/^\/api\/(register|login|logout|password|reset)$/);
    if(route)return signIn(ctx,route[1],b);
    if(path==='/api/appoint')return appoint(ctx,b);
    if(path==='/api/act'){
      await identify(ctx);
      if(b.op==='create')await sweep(ctx);
      return action(ctx,b);
    }
  }
  if(method==='GET'&&path.startsWith('/api/')){
    await identify(ctx);
    const photo=path.match(/^\/api\/photo\/([a-f0-9]{32})$/);if(photo)return receipt(ctx,photo[1]);
    await sweep(ctx);
    if(path==='/api/board') return board(ctx,url.searchParams);
    if(path==='/api/wallet')return wallet(ctx,url.searchParams);
    if(path==='/api/audit')return audit(ctx);
    const order=path.match(/^\/api\/tasks\/([a-f0-9]{32})$/);
    if(order)return detail(ctx,order[1]);
  }
  throw new UserError(404,'NOT_FOUND','没有此入口。');
}
export default {
  async fetch(request,env) {
    try{return await handle(request,env);}
    catch(e){
      if(e instanceof UserError)return json({ok:false,code:e.code,message:e.message},e.status);
      // 运行日志只记录故障类别，不记录凭据、请求体或个人资料。
      if(env.LOCAL_ONLY===true)env.onError?.(e);
      else console.error('Tongzhou operation failed',e?.name||'Error',String(e?.message||'').includes('D1')?'D1':'runtime');
      const err=unavailable();return json({ok:false,code:err.code,message:err.message},err.status);
    }
  }
};
