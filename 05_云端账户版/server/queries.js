// 服务端限定每次查询的可见范围。关联信息只对订单当事人及复核管理员开放。
function walletQuery(ctx) {
  return stmt(ctx.db,`SELECT a.*,(${usageExpr}) AS used,
    (SELECT count(*) FROM tasks WHERE requester=a.user_id AND state='delivered') AS to_confirm,
    (SELECT count(*) FROM tasks WHERE helper=a.user_id AND state='accepted') AS to_deliver,
    (SELECT COALESCE(sum(amount),0) FROM tasks WHERE helper=a.user_id AND state IN ('accepted','delivered','disputed')) AS pending,
    (SELECT COALESCE(sum(amount),0) FROM tasks WHERE requester=a.user_id AND state='refunded') AS returned
    FROM accounts a WHERE user_id=?`,ctx.user.id,businessDay(ctx.at),ctx.user.id);
}
function sessionView(ctx,account,rules) {
  const {id,display,is_admin,created}=ctx.user;
  const remaining=Math.max(0,rules.daily_limit-account.used);
  return {me:{id,display,admin:Boolean(is_admin),created},now:ctx.at,day:businessDay(ctx.at),rules,
    wallet:{...account,remaining,maxNext:Math.min(remaining,rules.single_limit,account.available)}};
}
async function board(ctx,q) {
  const {db,user,at}=ctx,tab=q.get('tab')||'send';
  const page=number(Number(q.get('page')||0),0,99999,'页码'),size=10;
  const filter=q.get('state')||'',search=(q.get('q')||'').trim().slice(0,48);
  let condition,params;
  switch(tab) {
    case 'send': condition='t.requester=?';params=[user.id];break;
    case 'lobby':condition="t.requester<>? AND t.state='waiting' AND t.deadline>?";params=[user.id,at];break;
    case 'take':condition='t.helper=?';params=[user.id];break;
    case 'admin':allowed(user.is_admin);condition='1=1';params=[];break;
    default:validate(false,'页面参数无效。');
  }
  const groups=stmt(db,`SELECT t.state,count(*) AS count,sum(t.amount) AS amount FROM tasks t WHERE ${condition} GROUP BY t.state`,...params);
  if(filter){condition+=' AND t.state=?';params.push(filter);}
  if(search){condition+=' AND (instr(t.title,?)>0 OR instr(t.id,?)>0)';params.push(search,search.toLowerCase());}
  const [acc,rules,counts,list]=await db.batch([walletQuery(ctx),stmt(db,RULES),groups,
    stmt(db,`${TASK_FIELDS} WHERE ${condition} ORDER BY t.updated DESC,t.id DESC LIMIT ? OFFSET ?`,...params,size+1,page*size)]);
  return success({...sessionView(ctx,acc.results[0],rules.results[0]),groups:counts.results,
    tasks:list.results.slice(0,size),more:list.results.length>size,page});
}
async function detail(ctx,id) {
  const {db}=ctx;
  const [rows,events]=await db.batch([
    stmt(db,TASK_FIELDS+' WHERE t.id=?',id),
    stmt(db,`SELECT e.id,e.at,e.kind,e.note,e.before_state,e.after_state,m.display AS author,
      e.image_key IS NOT NULL AS photo FROM events e LEFT JOIN members m ON m.id=e.actor WHERE e.task_id=? ORDER BY e.seq`,id)
  ]);
  const o=rows.results[0];
  requireTrue(o&&viewable(ctx,o),404,'MISSING','订单已被接取或不可查看。');
  return success({order:o,events:events.results,now:ctx.at});
}
async function wallet(ctx,q) {
  const page=number(Number(q.get('page')||0),0,99999,'页码'),size=30;
  const global=q.get('all')==='1'; if(global)allowed(ctx.user.is_admin);
  const condition=global?'1=1':'j.user_id=?',params=global?[]:[ctx.user.id];
  const [acc,rules,entries]=await ctx.db.batch([
    walletQuery(ctx),stmt(ctx.db,RULES),
    stmt(ctx.db,`SELECT j.*,e.kind,e.at,e.task_id,t.title,m.display FROM journal j
      JOIN events e ON e.id=j.event_id LEFT JOIN tasks t ON t.id=e.task_id JOIN members m ON m.id=j.user_id
      WHERE ${condition} ORDER BY j.seq DESC LIMIT ? OFFSET ?`,...params,size+1,page*size)]);
  return success({...sessionView(ctx,acc.results[0],rules.results[0]),entries:entries.results.slice(0,size),page,more:entries.results.length>size});
}
async function audit(ctx) {
  allowed(ctx.user.is_admin);
  const queries=[
   `SELECT count(*) AS users, COALESCE(sum(available),0) AS available,COALESCE(sum(frozen),0) AS frozen,
       COALESCE(sum(spent),0) AS spent,COALESCE(sum(received),0) AS received FROM accounts`,
   `SELECT count(*) AS orders,coalesce(sum(CASE WHEN state='disputed' THEN 1 ELSE 0 END),0) AS disputed,
      (SELECT count(*) FROM members) AS members,(SELECT count(*) FROM journal) AS entries,
      (SELECT count(*) FROM events WHERE kind='grant') AS grants,(SELECT count(*) FROM events WHERE image_key IS NOT NULL) AS images,
      (SELECT count(*) FROM events) AS events FROM tasks`,
   `WITH p AS (SELECT user_id,sum(delta_available) AS available,sum(delta_frozen) AS frozen FROM journal GROUP BY user_id),
    r AS (SELECT requester,sum(iif(state NOT IN ('released','refunded'),amount,0)) AS held,
        sum(iif(state='released',amount,0)) AS sent FROM tasks GROUP BY requester),
    h AS (SELECT helper,sum(amount) AS income FROM tasks WHERE state='released' GROUP BY helper)
    SELECT count(*) AS bad FROM accounts a LEFT JOIN p ON p.user_id=a.user_id
      LEFT JOIN r ON r.requester=a.user_id LEFT JOIN h ON h.helper=a.user_id
      WHERE p.available IS NULL OR a.available<>p.available OR a.frozen<>p.frozen OR a.frozen<>COALESCE(r.held,0)
        OR a.spent<>COALESCE(r.sent,0) OR a.received<>COALESCE(h.income,0)`,
   `SELECT count(*) AS bad FROM (SELECT e.id,e.kind,COUNT(j.seq) n,COALESCE(SUM(j.delta_available+j.delta_frozen),0) net
    FROM events e LEFT JOIN journal j ON j.event_id=e.id GROUP BY e.id
    HAVING n<>CASE WHEN e.kind IN ('release','ruleRelease') THEN 2 WHEN e.kind IN ('hold','grant','expire','ruleRefund') THEN 1 ELSE 0 END
    OR net<>CASE WHEN e.kind='grant' THEN 100 ELSE 0 END)`,
   `SELECT count(*) AS bad FROM (SELECT user_id,before_available,before_frozen,
     lag(available,1,0) OVER (PARTITION BY user_id ORDER BY seq) AS prev_a,
     lag(frozen,1,0) OVER (PARTITION BY user_id ORDER BY seq) AS prev_f FROM journal)
     WHERE before_available<>prev_a OR before_frozen<>prev_f`,
   `SELECT count(*) AS bad FROM tasks t WHERE
     (SELECT after_state FROM events e WHERE e.task_id=t.id ORDER BY seq DESC LIMIT 1) IS NOT t.state
     OR (SELECT COUNT(*) FROM events e WHERE e.task_id=t.id)<>t.revision
     OR (SELECT COUNT(*) FROM events e WHERE e.task_id=t.id AND e.kind IN ('expire','release','ruleRelease','ruleRefund'))
       <> (t.state IN ('released','refunded'))`,
   `SELECT e.at,e.note,m.display FROM events e JOIN members m ON m.id=e.actor WHERE e.kind='limits' ORDER BY e.seq DESC LIMIT 6`,
   RULES
  ];
  const [a,b,badWallet,badEvent,badChain,badTask,history,rules]=await ctx.db.batch(queries.map(q=>stmt(ctx.db,q)));
  const stats={...a.results[0],...b.results[0],badWallet:badWallet.results[0].bad,badEvent:badEvent.results[0].bad,
    badChain:badChain.results[0].bad,badTask:badTask.results[0].bad};
  stats.difference=stats.available+stats.frozen-stats.members*100;
  const balanced=stats.users===stats.members&&stats.grants===stats.members&&stats.difference===0&&stats.spent===stats.received&&
    !(stats.badWallet+stats.badEvent+stats.badChain+stats.badTask);
  return success({balanced,stats,now:ctx.at,rules:rules.results[0],history:history.results});
}
