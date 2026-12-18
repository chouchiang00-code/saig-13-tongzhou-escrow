const TASK_FIELDS=`SELECT t.*,r.display AS requester_name,h.display AS helper_name
  FROM tasks t JOIN members r ON t.requester=r.id LEFT JOIN members h ON t.helper=h.id`;
const RULES=`SELECT COALESCE((SELECT single_limit FROM rules WHERE slot=1),50) AS single_limit,
  COALESCE((SELECT daily_limit FROM rules WHERE slot=1),80) AS daily_limit`;
const usageExpr="SELECT COALESCE(sum(amount),0) FROM tasks WHERE requester=? AND day=? AND state<>'refunded'";
const closed=['released','refunded'];
const kindLabel={grant:'注册赠分',hold:'下单冻结',accept:'接单',deliver:'提交送达',release:'确认放款',dispute:'转人工复核',
  expire:'超时退回',ruleRelease:'裁决放款',ruleRefund:'裁决退回',limits:'修改限额'};
const detailsById=(db,id)=>first(db,TASK_FIELDS+' WHERE t.id=?',id);
function viewable(ctx,o) {
  const mine=o.requester===ctx.user.id||o.helper===ctx.user.id;
  return mine||ctx.user.is_admin||o.state==='waiting';
}
function eventSQL(db,e) {
  return stmt(db,`INSERT INTO events(id,task_id,actor,kind,before_state,after_state,note,image_key,image_hash,at,request_id,intent)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,e.id,e.task??null,e.actor??null,e.kind,e.from??null,e.to??null,
    e.note,e.image?.key??null,e.image?.hash??null,e.at,e.request??null,e.intent??null);
}
// 一条账务分录记录一个用户的可用与冻结变化。每次放款需要付款人和收款人各一条。
function post(db,e,id,da,df,income=0,spent=0){
  return [
    stmt(db,`INSERT INTO journal(event_id,user_id,before_available,delta_available,available,before_frozen,delta_frozen,frozen)
      SELECT ?,user_id,available,?,available+?,frozen,?,frozen+? FROM accounts WHERE user_id=?`,e.id,da,da,df,df,id),
    stmt(db,`UPDATE accounts SET available=available+?,frozen=frozen+?,received=received+?,spent=spent+?
      WHERE user_id=?`,da,df,income,spent,id),
    guard(db,`EXISTS(SELECT 1 FROM accounts a JOIN journal j ON j.user_id=a.user_id AND j.event_id=?
      WHERE a.user_id=? AND a.available=j.available AND a.frozen=j.frozen
      AND a.frozen=(SELECT COALESCE(sum(amount),0) FROM tasks WHERE requester=a.user_id AND state NOT IN ('released','refunded')))`,e.id,id)
  ];
}
function accountSQL(db,o,e) {
  const a=o.amount;
  if(!['hold','expire','release','ruleRefund','ruleRelease'].includes(e.kind))return [];
  let lines;
  if(e.kind==='hold') lines=post(db,e,o.requester,-a,a);
  else if(e.to==='refunded') lines=post(db,e,o.requester,a,-a);
  else lines=[...post(db,e,o.requester,0,-a,0,a),...post(db,e,o.helper,a,0,a)];
  return [...lines,guard(db,`(SELECT COUNT(*)=? AND SUM(delta_available+delta_frozen)=0 FROM journal WHERE event_id=?)`,
    e.to==='released'?2:1,e.id)];
}
function move(db,o,e,helper=o.helper) {
  return [
    guard(db,`EXISTS(SELECT 1 FROM tasks WHERE id=? AND state=? AND revision=? AND requester=? AND amount=?
      AND COALESCE(helper,'')=? AND deadline=?)`,o.id,o.state,o.revision,o.requester,o.amount,o.helper||'',o.deadline),
    stmt(db,'UPDATE tasks SET state=?,updated=?,helper=?,revision=revision+1 WHERE id=?',e.to,e.at,helper,o.id),
    eventSQL(db,e),...accountSQL(db,o,e)
  ];
}
async function sweep(ctx) {
  // 分次清理到期单，优先退回当前用户的冻结。到期后在所有查询中立即下架。
  const {db,at,user}=ctx;
  const due=await stmt(db,`SELECT * FROM tasks WHERE state='waiting' AND deadline<=?
    ORDER BY (requester=?) DESC,deadline LIMIT 4`,at,user.id).all();
  for(const o of due.results) await expireOne(db,o,at);
}
async function expireOne(db,o,at){
  if(o.state!=='waiting'||o.deadline>at)return false;
  const e={id:rand(16),kind:'expire',at,task:o.id,from:'waiting',to:'refunded',note:'接单期限已过，系统已全额退回。'};
  try{await db.batch(move(db,o,e));}
  catch(err){
    if(!isConstraint(err)||(await first(db,'SELECT state FROM tasks WHERE id=?',o.id))?.state==='waiting')throw err;
  }
  return true;
}
async function readReplay(ctx,requestId,intent) {
  const found=await first(ctx.db,'SELECT task_id,kind,intent FROM events WHERE actor=? AND request_id=?',ctx.user.id,requestId);
  if(!found)return null;
  conflict(found.intent===intent,'同一个请求编号不能用于不同的操作。');
  return success({id:found.task_id,kind:found.kind,replay:true});
}
async function attachment(ctx,photo) {
  if(!photo)return null;
  validate(typeof photo==='string'&&photo.length<=100000&&/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(photo),'仅支持压缩后的 JPEG 凭证。');
  let data;
  try{data=Uint8Array.from(atob(photo.slice(23)),c=>c.charCodeAt(0));}catch{validate(false,'图片无法解码。');}
  validate(data.length>=16&&data.at(-2)===255&&data.at(-1)===217,'不完整的 JPEG 凭证。');
  const key='receipts/'+rand(24)+'.jpg',hash=await sha(data);
  if(!ctx.env.BUCKET)throw unavailable();
  await ctx.env.BUCKET.put(key,data,{httpMetadata:{contentType:'image/jpeg'}});
  return {key,hash};
}
async function receipt(ctx,id) {
  const r=await first(ctx.db,`SELECT e.image_key,e.image_hash,t.requester,t.helper FROM events e
    JOIN tasks t ON t.id=e.task_id WHERE e.id=? AND e.image_key IS NOT NULL`,id);
  requireTrue(r&&(ctx.user.id===r.requester||ctx.user.id===r.helper||ctx.user.is_admin),404,'MISSING','找不到凭证。');
  const file=await ctx.env.BUCKET.get(r.image_key);
  requireTrue(file,404,'MISSING','找不到凭证。');
  const data=await file.arrayBuffer();
  if(!matches(await sha(data),r.image_hash))throw unavailable();
  return new Response(data,{headers:{...protections,'Content-Type':'image/jpeg','Cross-Origin-Resource-Policy':'same-origin'}});
}
async function action(ctx,b) {
  const {db,user,at}=ctx;
  const {op,requestId}=b;
  if(user.is_admin)allowed(op==='limits'||op==='resolve','管理员账号仅用于复核，请用普通账号参与互助。');
  validate(tokenId(requestId),'请求编号无效。');
  validate(!('actor' in b||'userId' in b||'role' in b||'requester' in b||'helper' in b),'身份字段由服务器确定。');
  const intent=await sha(JSON.stringify(Object.keys(b).sort().filter(k=>k!=='requestId').map(k=>[k,b[k]])));
  const replay=await readReplay(ctx,requestId,intent);
  if(replay)return replay;
  await limited(ctx,'actions',user.id,80,60);
  const e={id:rand(16),actor:user.id,request:requestId,intent,at};
  const changes=[stillSigned(ctx)];
  if(op==='create'){
    const title=clean(b.title,48,'互助事项'),amount=number(b.amount,1,50,'跑腿积分');
    const deadline=at+number(b.seconds,1,86400,'接单时限（秒）')*1000;
    const day=businessDay(at);
    const [rule,account]=await db.batch([stmt(db,RULES),
      stmt(db,`SELECT available,(${usageExpr}) AS used FROM accounts WHERE user_id=?`,user.id,day,user.id)]);
    const {available,used}=account.results[0];
    const {daily_limit,single_limit}=rule.results[0];
    conflict(amount<=single_limit,'单笔上限为 '+single_limit+' 分。');
    conflict(used+amount<=daily_limit,'今天的剩余额度不足。');
    conflict(available>=amount,'可用积分不足。');
    const task=rand(16);
    Object.assign(e,{task,kind:'hold',to:'waiting',note:'发单后冻结 '+amount+' 积分，等待接单。'});
    changes.push(
      guard(db,`EXISTS(SELECT 1 FROM (${RULES}) WHERE single_limit>=? AND daily_limit>=?+(${usageExpr}))
        AND EXISTS(SELECT 1 FROM accounts WHERE user_id=? AND available>=?)`,amount,amount,user.id,day,user.id,amount),
      stmt(db,`INSERT INTO tasks(id,requester,title,amount,state,day,created,deadline,updated)
        VALUES(?,?,?,?,'waiting',?,?,?,?)`,task,user.id,title,amount,day,at,deadline,at),
      eventSQL(db,e),...accountSQL(db,{requester:user.id,amount},e)
    );
  }else if(op==='limits'){
    allowed(user.is_admin);
    const single=number(b.single,1,50,'单笔上限'),daily=number(b.daily,1,10000,'每日上限');
    Object.assign(e,{kind:'limits',note:'单笔上限 '+single+' 分，每人每日上限 '+daily+' 分。'});
    changes.push(stmt(db,`INSERT INTO rules(slot,single_limit,daily_limit,changed) VALUES(1,?,?,?)
      ON CONFLICT(slot) DO UPDATE SET single_limit=excluded.single_limit,daily_limit=excluded.daily_limit,changed=excluded.changed`,
      single,daily,at),eventSQL(db,e));
  }else{
    validate(tokenId(b.id),'请指定一笔订单。');
    const o=await detailsById(db,b.id);
    requireTrue(o&&viewable(ctx,o),404,'MISSING','未找到可查看的订单。');
    if(await expireOne(db,o,ctx.clock()))conflict(false,'该订单已过期，积分已退回。');
    if(closed.includes(o.state)||(b.revision!==undefined&&b.revision!==o.revision)){
      const saved=await readReplay(ctx,requestId,intent);if(saved)return saved;
      conflict(false,'订单已更新或结算，未重复记账。');
    }
    Object.assign(e,{task:o.id,from:o.state,at:Math.max(at,o.updated)});
    let helper=o.helper;
    const payer=user.id===o.requester,taker=user.id===o.helper;
    switch(op) {
      case 'accept':
        allowed(!payer,'不能接自己发布的互助单。');
        conflict(o.state==='waiting','该订单已被接取。');
        helper=user.id;Object.assign(e,{kind:'accept',to:'accepted',note:'已接单，积分仍由平台冻结。'});break;
      case 'deliver':
        allowed(taker,'只有接单人能提交送达凭证。');conflict(o.state==='accepted','订单当前不能提交送达。');
        Object.assign(e,{kind:'deliver',to:'delivered',note:clean(b.note,160,'送达说明')});break;
      case 'dispute':
        allowed(payer||taker);conflict(['accepted','delivered'].includes(o.state),'当前状态不能发起争议。');
        Object.assign(e,{kind:'dispute',to:'disputed',note:clean(b.note,160,'争议原因')});break;
      case 'confirm':
        allowed(payer,'只有发单人能确认放款。');conflict(o.state==='delivered','请先等待接单人提交送达凭证。');
        Object.assign(e,{kind:'release',to:'released',note:'发单人已确认收到，积分已转给接单人。'});break;
      case 'resolve': {
        allowed(user.is_admin,'只有管理员能复核争议。');
        allowed(!payer&&!taker,'管理员不能裁决自己参与的订单。');
        conflict(o.state==='disputed','只能复核争议中的订单。');
        validate(['refund','release'].includes(b.decision),'请选择全额退回或放款。');
        const refund=b.decision==='refund';
        Object.assign(e,{kind:refund?'ruleRefund':'ruleRelease',to:refund?'refunded':'released',note:clean(b.note,160,'裁决依据')});break;
      }
      default:validate(false,'不支持该操作。');
    }
    if(op==='dispute'||op==='deliver')e.image=await attachment(ctx,b.photo);
    changes.push(...move(db,o,e,helper));
  }
  try{await db.batch(changes);}
  catch(err){
    // 响应丢失时先核实原事件是否落库，避免删除已提交的凭证。
    if(e.image) {
      const image=await first(db,'SELECT id FROM events WHERE image_key=?',e.image.key);
      if(!image)await ctx.env.BUCKET.delete(e.image.key);
    }
    const duplicate=await readReplay(ctx,requestId,intent);
    if(duplicate)return duplicate;
    if(isConstraint(err))conflict(false,'订单、余额或限额刚刚变化，请核对后重试。');
    throw err;
  }
  return success({id:e.task||null,kind:e.kind,replay:false});
}
