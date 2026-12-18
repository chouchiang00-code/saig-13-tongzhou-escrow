// 共享服务端工具。Cloudflare D1 和本地适配器都执行同一组带参数的 SQL。
const APP_VERSION='4.0.0', DAY=86400000, SESSION_TTL=7*DAY;
const enc=new TextEncoder();
const bytes=s=>enc.encode(s);
const hex=buffer=>Array.from(new Uint8Array(buffer),b=>b.toString(16).padStart(2,'0')).join('');
const rand=(n=32)=>hex(crypto.getRandomValues(new Uint8Array(n)));
const sha=async v=>hex(await crypto.subtle.digest('SHA-256',typeof v==='string'?bytes(v):v));
const businessDay=at=>new Date(at+28800000).toISOString().slice(0,10);
const stmt=(db,sql,...args)=>args.length?db.prepare(sql).bind(...args):db.prepare(sql);
const first=(db,...args)=>stmt(db,...args).first();
const guard=(db,condition,...args)=>stmt(db,'INSERT INTO transaction_guard(valid) SELECT 0 WHERE NOT COALESCE(('+condition+'),0)',...args);
class UserError extends Error {
  constructor(status,code,message){super(message);this.status=status;this.code=code;}
}
function requireTrue(value,status,code,msg){if(!value) throw new UserError(status,code,msg);}
const validate=(ok,msg)=>requireTrue(ok,400,'INVALID',msg);
const allowed=(ok,msg='你没有权限执行本次操作。')=>requireTrue(ok,403,'FORBIDDEN',msg);
const conflict=(ok,msg='订单状态已变化，请刷新后再试。')=>requireTrue(ok,409,'CONFLICT',msg);
function clean(s,n,title) {
  validate(typeof s==='string' && s.trim().length>=1 && s.trim().length<=n &&
    !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(s),title+'须为 1 至 '+n+' 个字符，不能包含控制字符。');
  return s.trim();
}
function number(n,min,max,label){
  validate(Number.isSafeInteger(n)&&n>=min&&n<=max,label+'应为 '+min+' 至 '+max+' 的整数。');return n;
}
const tokenId=value=>typeof value==='string'&&/^[a-f0-9-]{24,64}$/.test(value);
async function bodyOf(req,max=120000) {
  requireTrue(/^application\/json(?:;|$)/i.test(req.headers.get('Content-Type')||''),415,'JSON','请使用 JSON 请求。');
  const checkSize=n=>requireTrue(n<=max,413,'TOO_LARGE','上传内容过大。');
  checkSize(Number(req.headers.get('content-length')||0));
  const reader=req.body?.getReader();validate(reader,'请求内容为空。');
  let size=0,s='';const decoder=new TextDecoder();
  while(true){
    const {done,value}=await reader.read();if(done)break;
    size+=value.byteLength;checkSize(size);s+=decoder.decode(value,{stream:true});
  }
  let json;
  try{json=JSON.parse(s+decoder.decode());}catch{validate(false,'请求内容格式不正确。');}
  validate(json&&typeof json==='object'&&!Array.isArray(json),'请求格式不正确。');
  return json;
}
const protections={
 'Cache-Control':'no-store, private','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
 'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
 'Content-Security-Policy':"default-src 'self'; img-src 'self' blob: data:; script-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'"
};
function json(data,status=200,headers={}) {
  return new Response(JSON.stringify(data),{status,headers:{...protections,'Content-Type':'application/json; charset=utf-8',...headers}});
}
const success=(data={},headers={})=>json({ok:true,...data},200,headers);
const unavailable=()=>new UserError(503,'DATABASE','服务暂时不可用，请稍后重试。未确认结果的操作请使用原按钮重试。');
const isConstraint=e=>/constraint|unique|transaction_guard|valid=1/i.test(String(e?.message||e));
async function limited(ctx,scope,subject,limit,seconds){
  const bucket=Math.floor(ctx.at/(seconds*1000)),key=await keyed(ctx.env,'limit:'+scope+':'+subject+':'+bucket);
  const row=await first(ctx.db,`INSERT INTO rate_windows(key,volume,expires) VALUES(?,1,?)
    ON CONFLICT(key) DO UPDATE SET volume=volume+1 RETURNING volume`,key,(bucket+1)*seconds*1000);
  requireTrue(row&&row.volume<=limit,429,'RATE','操作过于频繁，请稍后再试。');
}
