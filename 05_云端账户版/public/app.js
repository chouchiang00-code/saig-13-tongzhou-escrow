'use strict';
(() => {
const $=q=>document.querySelector(q),root=$('#root'),modal=$('#modal'),notice=$('#notice');
const esc=v=>String(v??'').replace(/[&<>"']/g,k=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[k]));
const num=n=>Number(n).toLocaleString('zh-CN');
const delta=v=>v>0?'+'+num(v):num(v);
const bj=t=>new Date(t+28800000).toISOString().slice(0,19).replace('T',' ');
const time=t=>bj(t).slice(5,16);
const statuses={waiting:'待接单',accepted:'进行中',delivered:'待确认',disputed:'争议中',released:'已放款',refunded:'已退回'};
const kinds={grant:'注册赠分',hold:'下单冻结',accept:'接单',deliver:'提交送达',release:'确认放款',dispute:'发起争议',expire:'超时退回',ruleRefund:'裁决退回',ruleRelease:'裁决放款',limits:'更新限额'};
const art={
 plus:'M12 5v14M5 12h14',book:'M5 3h14v18H5zM9 3v18m3-13h4m-4 4h4',
 edit:'m4 16 13-13 4 4L8 20l-5 1zM13 7l4 4M14 20h7',
 task:'M9 5H5v16h14V5h-4M9 3h6v4H9zm-1 11 3 3 5-6',
 wallet:'M20 8V5H5c-3 0-3 4 0 4h16v11H5a2 2 0 0 1-2-2V7m18 6h-6v4h6',
 admin:'M12 2 3 6v6q1 6 9 10 8-4 9-10V6zM8 12l3 3 5-6',
 lock:'M5 10h14v11H5zM8 10V6a4 4 0 0 1 8 0v4m-4 4v3',
 person:'M16 8A4 4 0 1 1 8 8a4 4 0 1 1 8 0M4 21v-2a8 5 0 0 1 16 0v2',
 check:'m4 12 5 5L20 6',close:'M5 5l14 14M5 19 19 5',
 refresh:'M20 10a8 8 0 1 0-1 7M20 4v6h-6',clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
 search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
 logout:'M10 4H4v16h6m-2-8h13m-5-5 5 5-5 5',
 eye:'M2 12q10-15 20 0-10 15-20 0m13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
 cloud:'M7 19a5 5 0 0 1-1-10 7 7 0 0 1 13 1 4.5 4.5 0 0 1-1 9Z',
 info:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5m0-9v.5',
 rows:'M4 5h16M4 12h16M4 19h16'
};
const icon=(name,n=18)=>`<svg class="ico" width="${n}" height="${n}" viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"><path d="${art[name]}"/></svg>`;
const brand=`<div class="brand"><img width="39" height="39" alt="" src="/boat.svg"><strong>同舟</strong><span>互助担保</span></div>`;
const boat=`<svg class="seascape" viewBox="0 0 560 365" fill="none" aria-hidden="true">
  <defs><linearGradient id="water" x2="0" y2="1"><stop stop-color="#216963"/><stop offset="1" stop-color="#0c3c46"/></linearGradient><linearGradient id="paper" x1="0" x2="1" y2=".4"><stop stop-color="#d8fff0"/><stop offset="1" stop-color="#62d6b2"/></linearGradient></defs>
  <circle cx="403" cy="100" r="63" fill="#ffdda0"/>
  <path d="M70 88h114m-29-9h69m156 27h102M22 139h54" stroke="#9dd5c9" stroke-width="2" opacity=".6" stroke-linecap="round"/>
  <path d="M0 179Q93 108 165 161T309 158T480 136T580 113V266H0Z" fill="#326965"/>
  <path d="M0 139Q50 149 96 181T212 205Q320 149 429 181T560 145V275H0Z" fill="#1f5357"/>
  <path d="M0 226c89-30 132-12 198 1s157 21 225-4q73-22 137-8v160H0Z" fill="url(#water)"/>
  <path d="M-15 270q114-38 266-6t338-5M-11 298q61-21 139-12m257 30q80 4 187-22" stroke="#8ae9ce" opacity=".38" stroke-width="1.5"/>
  <path d="M44 164Q82 69 215 134c107 56 194 43 268-50" stroke="#9de9d4" stroke-width="2" stroke-dasharray="4 7" opacity=".8"/>
  <g fill="#b5ffe7" stroke="#236e67" stroke-width="5"><circle cx="44" cy="164" r="7"/><circle cx="483" cy="84" r="7"/></g>
  <path d="m251 110-88 106 87 4Z" fill="url(#paper)"/>
  <path d="m258 127 102 85-98 8Z" fill="#f9fcf5"/>
  <path d="m258 127 35 91-31 2Z" fill="#d7ede3"/>
  <path d="m133 224 262-7-35 46-182 5Z" fill="#1eb696"/>
  <path d="m133 224 150-4-51 47-54 1Z" fill="#86e9c8"/>
  <path d="m235 268 124-5 35-44Z" fill="#0a8479"/>
  <path d="M158 279h208m-157 12h119m-100 12h36M84 247h24m329 13h50" stroke="#7fdcc4" stroke-width="3" stroke-linecap="round" opacity=".65"/>
  <path d="M290 79q9-7 19 1 9-11 19-7m-70-20q6-3 13 2 6-8 13-6" stroke="#ccf5dd" stroke-width="2.6" stroke-linecap="round"/>
</svg>`;
const mode=()=>S.db==='cloudflare-d1'?'云端 D1':S.db==='sqlite-local'?'本机预演 · SQLite':'未连接';
const S={me:null,db:'',tab:'send',filter:'',q:'',page:0,id:null,detail:null,data:null,status:'',recovery:false};
const busyChannel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel('tongzhou-account-v4'):null;
let lastView=null,busy=false,loading=0,generation=0,offline=false,serverTime=0,stamp=0,toastTimer,pending=null;
function notify(msg,bad=false){
  clearTimeout(toastTimer);notice.hidden=false;notice.className=bad?'error':'';
  notice.textContent=msg;toastTimer=setTimeout(()=>notice.hidden=true,bad?5500:3100);
}
async function api(path,body,current=true) {
  const headers={'X-Tongzhou':'4'};
  if(current&&S.me)headers['X-Account']=S.me.id;
  const opts={headers,credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(25000)};
  if(body!==undefined)Object.assign(opts,{method:'POST',body:JSON.stringify(body),headers:{...headers,'Content-Type':'application/json'}});
  let res,data;
  for(let turn=0;;turn++){
    try{res=await fetch('/api/'+path,opts);data=await res.json();break;}
    catch{
      // 只重试一次读取操作。写请求由用户确认，订单沿用请求编号。
      if(!turn&&body===undefined&&!opts.signal.aborted)continue;
      const tip=path==='act'?'请核对流水或在本窗口重试，原操作会沿用同一请求号。':'请检查网络后重试。';
      throw Object.assign(new Error('连接中断。'+tip),{code:'NETWORK'});
    }
  }
  if(!res.ok||!data.ok)throw Object.assign(new Error(data.message||'操作未完成。'),{code:data.code,status:res.status});
  return data;
}
function field(name,label,type='text',extra=''){
  const reveal=type==='password'?`<button type="button" class="reveal" data-do="reveal" aria-label="显示${label}">${icon('eye')}</button>`:'';
  return `<label class="field"><span>${label}</span><span class="control"><input required type="${type}" name="${name}" ${extra}>${reveal}</span></label>`;
}
const errBox='<div class="form-error" role="alert"></div>';
const password=(name='password',title='密码',login=false)=>field(name,title,'password',
 `maxlength="128" autocomplete="${login?'current-password':'new-password'}" placeholder="${login?'输入密码':'至少 12 位，建议使用长口令'}" ${login?'':'minlength="12"'}`);
function changingView(active){
  root.inert=active;
  if(active)root.setAttribute('aria-busy','true');else root.removeAttribute('aria-busy');
}
function auth(modeName='login',message=''){
  changingView(false);lastView=null;
  loading=0;generation++;pending=null;closeDialog();
  Object.assign(S,{me:null,id:null,detail:null,data:null,tab:'send',page:0,q:'',filter:''});
  const login=modeName==='login',reset=modeName==='reset',action=login?'登录':reset?'重置密码':'注册';
  document.title=action+' · 同舟互助担保';
  root.innerHTML=`<main id="main" class="auth-shell"><section class="auth-card">
   <div class="intro">${brand}
    <div class="pitch"><p>校园互助 · 虚拟积分</p><h1>发单时冻结积分，<br>确认收到再放款。</h1></div>
    ${boat}
   </div>
   <div class="auth-right"><div class="auth-content">
    <div class="auth-kicker">${icon('cloud')}${mode()}</div>
    <h2>${login?'欢迎回来':reset?'找回账号':'创建你的账号'}</h2>
    <p class="sub">${login?'登录后，查看你的互助单和积分余额。':reset?'使用注册或改密时保存的恢复码。':'每个新账号可领取 100 虚拟积分，独立记账。'}</p>
    ${reset?'':`<div class="segments" aria-label="账号入口"><button data-do="auth" data-val="login" aria-pressed="${login}">登录</button><button data-do="auth" data-val="register" aria-pressed="${!login}">注册</button></div>`}
    <form data-form="${modeName}">
    ${field('username','账号','text','maxlength="20" autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="2 至 20 位汉字、字母、数字或下划线"')}
    ${reset?field('recovery','恢复码','text','maxlength="60" autocomplete="off" placeholder="输入你保存的恢复码"'):''}
    ${password('password',login?'密码':reset?'新密码':'设置密码',login)}
    ${login?'<button class="link forgot" type="button" data-do="auth" data-val="reset">忘记密码？</button>':password('repeat','确认密码')}
    ${errBox}<button class="btn primary full" type="submit">${login?'登录同舟':reset?'重置并登录':'注册并登录'}</button>
    ${reset?'<button class="link back" data-do="auth" data-val="login" type="button">返回登录</button>':''}
    </form>
    <p class="safety">${icon('lock',15)}请使用专用密码。虚拟积分不可充值或提现。</p>
   </div></div>
  </section></main>`;
  if(message)root.querySelector('.form-error').textContent=message;
}
function openDialog(title,content,recovery=false) {
  S.recovery=recovery;
  modal.innerHTML=`<div class="modal-title"><h2 id="dialog-title">${title}</h2>${recovery?'':`<button class="iconbtn" data-do="close" aria-label="关闭">${icon('close',22)}</button>`}</div>${content}`;
  if(!modal.open)modal.showModal();
  modal.scrollTop=0;
}
function closeDialog(){if(modal.open)modal.close();S.recovery=false;modal.replaceChildren();}
function recovery(code) {
  openDialog('保存一次性恢复码',`<p>忘记密码时，凭账号和此恢复码重置。此次生成的恢复码只显示一次，旧码已失效。请私下保存，不要转发。</p>
  <output class="secret" id="recovery-code">${esc(code)}</output>
  <button class="link" data-do="copy">复制恢复码</button>
  <div class="row-end"><button class="btn primary" data-do="saved">我已保存</button></div>`,true);
}
const tag=s=>`<span class="state ${s}">${statuses[s]}</span>`;
const button=(cmd,label,primary=false,extra='')=>`<button type="button" class="btn ${primary?'primary':'secondary'}" data-do="${cmd}" ${extra}>${label}</button>`;
const nav=(id,label,i,active=S.tab===id)=>`<button data-do="nav" class="nav" data-val="${id}" aria-pressed="${active}">${icon(i)}${label}</button>`;
const smallId=id=>'HZ-'+id.slice(-8).toUpperCase();
const titles={send:'我的互助单',lobby:'接单大厅',take:'我的接单',wallet:'积分账户',admin:'订单复核',audit:'数据库核查',journal:'全站积分流水'};
function top(){
  const me=S.me,isAdmin=['admin','audit','journal'].includes(S.tab);
  return `<header><div class="wrap header-row">${brand}
    <nav aria-label="主导航">${(me.admin?nav('admin','管理端','admin',isAdmin):nav('send','发单端','edit')+nav('lobby','接单端','task',['take','lobby'].includes(S.tab)))+nav('wallet','积分账户','wallet')}</nav>
    <button class="profile" data-do="profile" title="账号设置"><span class="avatar">${esc(me.display.substring(0,1).toUpperCase())}</span><span>${esc(me.display)}</span>${icon('rows',16)}</button>
  </div></header>`;
}
function actions(){
  if(S.tab==='send')return button('new',icon('plus')+'发布互助单',true);
  if(['lobby','take'].includes(S.tab))return `<div class="segments small">${nav('lobby','可接任务','rows')+nav('take','我的接单','task')}</div>`;
  if(S.tab==='wallet')return button('csv','导出我的流水');
  return `<div class="buttons">${S.tab==='admin'?button('nav','数据库核查',false,'data-val="audit"')+button('nav','全站流水',false,'data-val="journal"'):button('nav','返回复核',false,'data-val="admin"')+(S.tab==='journal'?button('csv','导出全站流水',true):'')}</div>`;
}
function stats(){
  const d=S.data,w=d.wallet,card=(label,value,help,strong=false)=>`<div class="metric ${strong?'hero':''}"><div>${label}</div><b>${num(value)}</b><small>${help}</small></div>`;
  if(S.tab==='journal')return '';
  if(S.tab==='admin'){
    const count=k=>d.groups.find(g=>g.state===k)?.count||0,total=d.groups.reduce((n,g)=>n+g.count,0);
    return `<div class="metrics">${card('待复核',count('disputed'),'争议期间保持冻结',true)+card('全部订单',total,'包含未结和已结订单')+card('已放款',count('released'),'含人工裁决放款')+card('已退回',count('refunded'),'含超时退回')}</div>`;
  }
  const spent=card('累计支出',w.spent,'累计退回 '+num(w.returned)+' 分');
  const received=card('累计收入',w.received,'已到账，可继续发单');
  const held=card('担保冻结',w.frozen,'待你确认 '+w.to_confirm+' 笔');
  const pending=card('已接未结',w.pending,'待提交送达 '+w.to_deliver+' 笔');
  const money=card('可用积分',w.available,'含已到账的接单收入',true);
  const take=['lobby','take'].includes(S.tab);
  return `<section class="metrics" aria-label="我的积分">${money+(take?pending+received+held:held+spent+received)}</section>
    ${S.tab==='send'?`<div class="quota"><span>${icon('info',16)}每日上限 <b>${num(d.rules.daily_limit)}</b></span><span>今日剩余 <b>${num(w.remaining)}</b></span><span>单笔上限 <b>${num(d.rules.single_limit)}</b></span><span>下一单最多 <b>${num(w.maxNext)} 积分</b></span></div>`:''}
    ${S.tab==='wallet'?`<div class="quota"><span>注册赠分 100</span><span>＋ 收入 ${num(w.received)}</span><span>− 支出 ${num(w.spent)}</span><span>＝ 可用与冻结合计 <b>${num(w.available+w.frozen)}</b></span></div>`:''}`;
}
function pagination(){
  if(!S.page&&!S.data.more)return '';
  return `<div class="pager">${button('prev','上一页',false,S.page?'':'disabled')}<span>第 ${S.page+1} 页</span>${button('next','下一页',false,S.data.more?'':'disabled')}</div>`;
}
function blank(title,msg,extra=''){
  return `<section class="empty"><span class="empty-symbol">${icon('task',32)}</span><h3>${title}</h3><p>${msg}</p>${extra}</section>`;
}
function filters(){
  if(S.tab==='lobby')return '';
  const counts=Object.fromEntries(S.data.groups.map(x=>[x.state,x.count]));
  const all=S.data.groups.reduce((n,g)=>n+g.count,0);
  const options=['',...Object.keys(statuses).filter(k=>k!=='waiting'||S.tab!=='take')];
  return `<div class="filters">${options.map(k=>`<button data-do="filter" data-val="${k}" aria-pressed="${S.filter===k}">${k?statuses[k]:'全部'}<small>${k?counts[k]||0:all}</small></button>`).join('')}</div>`;
}
function list(){
  const d=S.data;
  const title=({lobby:'等待接单',send:'我的发单',take:'我的任务',admin:'全部互助单'})[S.tab];
  const rows=d.tasks.map(o=>`<button class="order ${S.id===o.id?'selected':''}" data-do="select" data-val="${o.id}" aria-pressed="${S.id===o.id}">
     <span class="order-body"><span class="name">${tag(o.state)}<b>${esc(o.title)}</b></span>
      <span class="line">${smallId(o.id)}<i>·</i>${time(o.created)}<i>·</i>${S.tab==='send'?(o.helper_name?'接单人 '+esc(o.helper_name):'待人接取'):'发单人 '+esc(o.requester_name)}</span></span>
     <span class="price"><b>${num(o.amount)}</b> 分</span></button>`).join('');
  const noData=S.q||S.filter||S.page?blank('未找到匹配的订单','尝试其他关键词或状态。',button('clear','清除筛选')):
    S.tab==='send'?blank('还没有发布互助单','填写互助事项，选择积分和接单时限。',button('new','发布第一单',true)):
    S.tab==='take'?blank('还没有接单记录','去接单大厅看看可以帮忙的任务。',button('nav','查看可接任务',true,'data-val="lobby"')):
    blank('暂无待处理的订单','新订单出现后，这里会自动更新。');
  return `<section class="panel list"><div class="list-title"><h2>${title}</h2>
    <form class="search" data-form="search"><input type="search" aria-label="搜索订单" maxlength="48" value="${esc(S.q)}" name="q" placeholder="搜索事项或单号"><button aria-label="搜索" type="submit">${icon('search')}</button></form></div>
    ${filters()}${rows||noData}${pagination()}</section>`;
}
function availableActions(o){
  const send=o.requester===S.me.id,take=o.helper===S.me.id;
  let cmds=[],desc='';
  const add=(op,label,primary=false)=>cmds.push(button(op,label,primary));
  if(o.state==='waiting'){
    desc=send?'接单时间截止前无人接单，冻结积分会全部退回。':'接单后请按约定完成任务，并提交送达凭证。';
    if(!send&&S.tab==='lobby')add('accept','立即接单',true);
    if(!send&&S.tab==='admin')desc='等待接单。系统会在到期时核对并退回冻结积分。';
  }else if(['accepted','delivered'].includes(o.state)){
    const arrived=o.state==='delivered';
    desc=arrived?'接单人已提交送达凭证，发单人确认后放款。':'已接单，到期不再自动退款。提交送达后由发单人确认。';
    if(take&&!arrived)add('deliver','提交送达',true);
    if(send&&arrived)add('confirm','确认收到并放款',true);
    if(send||take)add('dispute','发起争议');
  }else if(o.state==='disputed'){
    desc='积分保持冻结，等待管理员核查双方记录。';
    if(S.me.admin&&!send&&!take&&S.tab==='admin')add('resolve','人工复核与裁决',true);
    if(S.me.admin&&(send||take))desc='你是订单当事人，不能自行裁决。';
  }else desc=o.state==='released'?'积分已计入接单人的可用余额。':'积分已退回发单人的可用余额。';
  return `<div class="next-action"><p>${desc}</p>${cmds.length?`<div class="buttons">${cmds.join('')}</div>`:''}</div>`;
}
function detailView() {
  if(!S.detail)return `<section class="panel detail">${blank('互助单详情','选择一笔订单，查看处理进度和积分变化。')}</section>`;
  const {order:o,events}=S.detail;
  const steps=events.slice().reverse().map(e=>`<li><div class="event-head"><b>${kinds[e.kind]}</b><time>${time(e.at)}</time></div>
    <small>${esc(e.author||'系统')}</small><p>${esc(e.note)}</p>
    ${e.photo?`<details><summary>查看图片凭证</summary><img class="proof" src="/api/photo/${e.id}" alt="订单图片凭证" loading="lazy"></details>`:''}</li>`).join('');
  return `<section class="panel detail" id="detail"><div class="between"><span class="meta">${smallId(o.id)}</span>${tag(o.state)}</div>
    <h2>${esc(o.title)}</h2>
    <div class="detail-amount"><b>${num(o.amount)}</b> 积分</div>
    <dl><div><dt>发单人</dt><dd>${esc(o.requester_name)}</dd></div>
      <div><dt>接单人</dt><dd>${esc(o.helper_name||'暂无')}</dd></div>
      <div><dt>发单时间</dt><dd>${bj(o.created)}</dd></div>
      ${o.state==='waiting'?`<div><dt>接单倒计时</dt><dd class="countdown" data-deadline="${o.deadline}"></dd></div>`:''}
    </dl>${availableActions(o)}
    <h3>处理记录</h3><ul class="timeline">${steps}</ul></section>`;
}
function ledger(){
  const all=S.tab==='journal',rows=S.data.entries;
  if(!rows.length)return `<div class="panel">${blank('还没有积分流水','新记录会显示在这里。')}</div>`;
  return `<section class="panel ledger"><div class="list-title"><h2>${all?'全部账户':'我的积分明细'}</h2><small>北京时间 · 最新在前</small></div>
  <div class="scroller"><table><thead><tr><th>操作 / 时间</th>${all?'<th>账号</th>':''}<th>互助事项</th><th>可用变动</th><th>冻结变动</th><th>变动后可用</th><th>变动后冻结</th></tr></thead>
  <tbody>${rows.map(r=>`<tr><td><strong>${kinds[r.kind]}</strong><small>${time(r.at)}</small></td>${all?`<td>${esc(r.display)}</td>`:''}
  <td>${r.task_id?`<button class="link wraptext" data-do="fromLedger" data-val="${r.task_id}">${esc(r.title)}</button><small>${smallId(r.task_id)}</small>`:'注册赠分'}</td>
    ${[r.delta_available,r.delta_frozen].map(x=>`<td class="${x>0?'plus':x<0?'minus':''}">${delta(x)}</td>`).join('')}<td>${num(r.available)}</td><td>${num(r.frozen)}</td></tr>`).join('')}</tbody></table></div>
    ${pagination()}</section>`;
}
function auditView(){
  const {stats:x,balanced,rules,history,now}=S.data;
  const cell=(k,v)=>`<div><dt>${k}</dt><dd>${num(v)}</dd></div>`;
  return `<div class="columns"><section class="panel audit"><div class="between"><h2>全站积分核查</h2><span class="state ${balanced?'released':'disputed'}">${balanced?'核查通过':'需核实差额'}</span></div>
    <p>${mode()} · ${bj(now)}</p>
    <div class="formula"><strong>${num(x.available)} 可用 + ${num(x.frozen)} 冻结 = ${num(x.members*100)} 初始发放</strong><span>差额 ${num(x.difference)} 分</span></div>
    <dl>${cell('独立账户',x.users)+cell('注册赠分次数',x.grants)+cell('订单',x.orders)+cell('争议中',x.disputed)+cell('累计支出',x.spent)+cell('累计收入',x.received)+cell('积分流水',x.entries)+cell('凭证图片',x.images)+cell('异常账户',x.badWallet)+cell('不平衡记录',x.badEvent)+cell('不连续分录',x.badChain)+cell('异常订单',x.badTask)}</dl>
    <p>先逐户比对流水和订单，再核对全站收支。冻结积分只算在发单人名下。</p></section>
    <section class="panel audit"><h2>发单限额</h2><p>全站生效，每人单独计算。修改不影响已下单的任务。</p>
    <form data-form="limits">${field('single','单笔上限（1 至 50）','number',`min="1" max="50" value="${rules.single_limit}"`)}
    ${field('daily','每日上限（1 至 10,000）','number',`min="1" max="10000" value="${rules.daily_limit}"`)}
    ${errBox}<button class="btn primary" type="submit">保存限额</button></form>
    <h3>近期调整</h3>${history.length?history.map(e=>`<p>${time(e.at)} · ${esc(e.display)}<br>${esc(e.note)}</p>`).join(''):'<p>暂无调整记录。</p>'}</section></div>`;
}
function clock(){
  const el=$('[data-deadline]');if(!el)return;
  const secs=Math.max(0,Math.ceil((+el.dataset.deadline-serverTime-(performance.now()-stamp))/1000));
  el.textContent=secs?[Math.floor(secs/3600),Math.floor(secs/60)%60,secs%60].map(x=>String(x).padStart(2,'0')).join(':'):'正在核对到期退款';
}
const listPage=()=>['send','take','lobby','admin'].includes(S.tab);
function render(){
  const title=titles[S.tab];document.title=title+' · 同舟互助担保';
  const label=`<span class="connection">${icon('cloud',16)}<span id="connection">${offline?'暂时离线':mode()}</span></span>`;
  root.innerHTML=top()+`<main id="main" class="wrap"><section class="page-title">
   <div class="heading"><h1>${title}</h1>${label}<button class="iconbtn" data-do="refresh" aria-label="刷新" title="刷新">${icon('refresh',17)}</button></div>
   ${actions()}</section>
   ${S.tab==='audit'?auditView():stats()+(listPage()?`<div class="columns">${list()}${detailView()}</div>`:ledger())}
   <footer><span>${icon('admin',16)}虚拟积分沙盒 · 不可兑换现金</span><span>同舟 v4.0.0 · 北京时间 UTC+8</span></footer>
  </main>`;
  const f=$('.filters [aria-pressed=true]');
  if(f)f.parentElement.scrollLeft=Math.max(0,f.offsetLeft-f.parentElement.offsetLeft-24);
  clock();
}
const roleStart=()=>({requester:'send',helper:'lobby',admin:'admin',wallet:'wallet'}[new URLSearchParams(location.search).get('role')]||'send');
async function refresh(force=false,quiet=false){
  if(!force&&(busy||loading||!S.me||modal.open||document.hidden||document.activeElement?.closest('form')))return;
  const seq=++generation;loading=seq;
  // 主动切换页面时，先暂停旧界面上的按钮。后台轮询仍允许填写表单。
  if(force)changingView(true);
  const query=new URLSearchParams({tab:S.tab,state:S.filter,q:S.q,page:String(S.page)});
  try{
    const path=S.tab==='audit'?'audit':listPage()?'board?'+query:'wallet?page='+S.page+(S.tab==='journal'?'&all=1':'');
    const data=await api(path);
    if(seq!==generation)return;
    const me=data.me||S.me;
    if(me?.admin&&['send','lobby','take'].includes(S.tab)){S.me=me;return navigate('admin');}
    if(!me||S.me&&me.id!==S.me.id){auth('login','当前浏览器已切换账号，请重新登录。');return;}
    if(data.tasks&&!data.tasks.length&&S.page>0){S.page--;return refresh(true);}
    let detail=null,id=null;
    if(listPage()){
      const item=data.tasks.find(o=>o.id===S.id)||data.tasks[0];
      if(item){
        id=item.id;
        if(!force&&S.detail?.order.id===id&&S.detail.order.revision===item.revision)detail=S.detail;
        else{
          try{detail=await api('tasks/'+id);}
          catch(err){if(err.status!==404)throw err;if(seq===generation){S.id=null;S.detail=null;return refresh(true);}return;}
        }
      }
    }
    if(seq!==generation||(!force&&(modal.open||document.activeElement?.closest('form'))))return;
    const viewKey=JSON.stringify([S.tab,S.filter,S.q,S.page,id,{...data,now:undefined},detail?.order?.revision]);
    const changed=force||offline||viewKey!==S.status;
    serverTime=data.now;stamp=performance.now();offline=false;
    Object.assign(S,{me,id,detail,data,status:viewKey});
    if(changed)render();else clock();
    lastView={tab:S.tab,filter:S.filter,q:S.q,page:S.page,id,detail,account:me.id,url:location.search};
  } catch(e) {
    if(seq!==generation)return;
    if(e.code==='LOGIN'||e.code==='SWITCHED'){auth('login',quiet?'':e.message);return;}
    if(e.status===403||e.status===404){if(S.tab!=='send'){notify(e.message,true);return navigate('send');}}
    offline=true;
    if(force&&S.me&&lastView?.account===S.me.id){
      const {account,url,...view}=lastView;
      Object.assign(S,view);history.replaceState(null,'',url||'/');
    }
    if($('#connection'))$('#connection').textContent='暂时离线';
    if(!S.me||!S.data)auth('login',e.message);
    else if(force)notify(e.message,true);
  }finally{if(loading===seq){loading=0;changingView(false);}}
}
function navigate(tab,filter='',id=null){
  closeDialog();pending=null;Object.assign(S,{tab,page:0,q:'',id,filter,detail:null,status:''});
  const role=tab==='lobby'||tab==='take'?'helper':['admin','journal','audit'].includes(tab)?'admin':tab==='wallet'?'wallet':'requester';
  history.replaceState(null,'','?role='+role);
  window.scrollTo(0,0);return refresh(true);
}
function showAction(op){
  const o=S.detail?.order,w=S.data?.wallet;
  const headline=o?`<div class="brief"><b>${esc(o.title)}</b><span>${num(o.amount)} 分</span></div>`:'';
  const form=(body,submit)=>`<form data-form="${op}" data-order="${o?.id||''}" data-revision="${o?.revision??''}">${body}${errBox}<div class="row-end">${button('close','取消')}<button class="btn primary" type="submit">${submit}</button></div></form>`;
  const note=label=>`<label class="field"><span>${label}</span><textarea rows="3" required maxlength="160" name="note" placeholder="请说明情况，最多 160 字"></textarea></label>`;
  const photo=`<label class="field">附图凭证（可选）<input id="photo" type="file" accept="image/jpeg,image/png,image/webp"></label><small>限 10 MB 以内的模拟图片，勿上传个人信息。</small><img id="preview" hidden alt="上传预览">`;
  if(op==='profile'){
    return openDialog('账号设置',`<div class="brief"><b>${esc(S.me.display)}</b><span>${S.me.admin?'复核管理员':'互助用户'}</span></div>
     <div class="account-id"><small>账户编号</small><code>${esc(S.me.id)}</code><button data-do="copy-id" class="link">复制编号</button></div>
     <p>注册于 ${bj(S.me.created)}。同一浏览器的普通标签页共享登录状态，演示不同账号请使用独立浏览器或隐私窗口。</p>
     <div class="row-end">${button('password','修改密码')+button('logout',icon('logout')+'退出登录',true)}</div>`);
  }
  if(op==='password')return openDialog('修改密码',form('<p>更新密码后，其他设备将退出登录，并生成新的恢复码。</p>'+password('currentPassword','当前密码',true)+password('password','新密码')+password('repeat','确认新密码'),'更新密码'));
  if(op==='new'){
    return openDialog('发布互助单',form(`<p>事项会出现在接单大厅，请勿填写真实姓名、地址或联系方式。</p>
      ${field('title','互助事项','text','maxlength="48" placeholder="例如，代取一份图书馆预约书"')}
      <div class="field-pair">${field('amount','跑腿积分','number','min="1" max="50" placeholder="整数积分"')}
      <label class="field">接单时限<select name="seconds"><option value="15">15 秒（演示）</option><option value="60">1 分钟</option><option value="900" selected>15 分钟</option><option value="3600">1 小时</option><option value="86400">24 小时</option></select></label></div>
      <div class="estimate">可用 ${num(w.available)} 分 · 今日剩余 ${num(w.remaining)} 分<br>单笔上限 ${num(S.data.rules.single_limit)} 分 · 下一单最多 <b>${num(w.maxNext)} 分</b><p id="after"></p></div>`,'确认冻结并发布'));
  }
  if(!o)return;
  if(op==='accept')openDialog('确认接单',form(headline+'<p>接单后不再自动退款。完成任务后请提交送达说明，发单人确认后积分到账。</p>','确认接单'));
  if(op==='confirm')openDialog('确认收到并放款',form(headline+`<p>确认后，${num(o.amount)} 分会从你的冻结余额转给 ${esc(o.helper_name)}。此操作不可撤销。</p>`,'确认放款'));
  if(op==='deliver'||op==='dispute'){
    const deliver=op==='deliver';
    openDialog(deliver?'提交送达':'发起争议',form(headline+'<p>'+(deliver?'发单人核对凭证后才能确认放款。':'发起后积分保持冻结，需要独立管理员裁决。')+'</p>'+note(deliver?'送达说明':'争议原因')+photo,deliver?'提交送达':'转人工复核'));
  }
  if(op==='resolve')openDialog('人工复核与裁决',form(headline+`<label class="radio"><input type="radio" name="decision" value="refund" required>全额退回给 ${esc(o.requester_name)}</label><label class="radio"><input type="radio" name="decision" value="release">全额放款给 ${esc(o.helper_name)}</label>`+note('裁决依据'),'确认裁决'));
}
async function sendForm(form) {
  if(busy||form.processing||root.inert)return;
  const op=form.dataset.form,values=Object.fromEntries(new FormData(form));
  if(op==='search'){
    const q=values.q.trim().replace(/^HZ-/i,'');S.q=q;S.page=0;S.id=null;
    return refresh(true);
  }
  const failure=form.querySelector('.form-error'),submit=form.querySelector('[type=submit]');
  failure.textContent='';busy=true;generation++;loading=0;submit.disabled=true;
  try{
    if(['login','register','password','reset'].includes(op)){
      if(op!=='login'&&values.password!==values.repeat)throw Error('两次填写的密码不一致。');
      delete values.repeat;
      const result=await api(op,values,op==='password');
      form.reset();closeDialog();S.me=null;S.data=null;S.status='';S.page=0;S.filter='';S.q='';S.id=null;S.detail=null;pending=null;
      busyChannel?.postMessage('identity');
      S.tab='send';await refresh(true);
      if(S.me&&!S.me.admin&&roleStart()!=='send'&&roleStart()!=='admin')await navigate(roleStart());
      if(result.recovery)recovery(result.recovery);
      return;
    }
    let payload;
    if(op==='new'){
      if(+values.amount>S.data.wallet.maxNext)throw Error('本次最多可冻结 '+S.data.wallet.maxNext+' 分，请检查余额及限额。');
      payload={op:'create',title:values.title,amount:+values.amount,seconds:+values.seconds};
    }else if(op==='limits')payload={op,single:+values.single,daily:+values.daily};
    else {
      // 锁定确认框里展示的订单，避免列表刷新时误操作另一单。
      payload={op,id:form.dataset.order,revision:Number(form.dataset.revision),...values};
      if(values.note)payload.note=values.note.replace(/[\n\r\t]+/g,' ');
      if(form.proofData)payload.photo=form.proofData;
    }
    const key=JSON.stringify(payload);
    if(pending?.key!==key)pending={key,requestId:crypto.randomUUID()};
    const res=await api('act',{...payload,requestId:pending.requestId});
    pending=null;closeDialog();busyChannel?.postMessage('changed');
    S.id=res.id;
    if(op==='new'||op==='accept')await navigate(op==='new'?'send':'take','',res.id);
    else {if(S.filter)S.filter='';await refresh(true);}
    notify(res.replay?'已处理此请求，未重复记账。':kinds[res.kind]+'成功');
    if(op!=='limits')focusDetails();
  }catch(e){
    if(e.code==='LOGIN'||e.code==='SWITCHED')auth('login',e.message);
    else if(e.status===409&&!['login','register','password','reset'].includes(op)){
      pending=null;closeDialog();notify(e.message,true);await refresh(true);
    }else failure.textContent=e.message;
  }finally{busy=false;submit.disabled=false;}
}
async function upload(input){
  const file=input.files[0],form=input.form,button=form.querySelector('button[type=submit]'),preview=$('#preview'),failure=form.querySelector('.form-error');
  const token=form.uploadToken=Symbol();
  form.proofData=null;failure.textContent='';preview.hidden=true;button.disabled=form.processing=!!file;
  if(!file)return;
  let bitmap;
  try{
    if(!['image/png','image/webp','image/jpeg'].includes(file.type)||file.size>10485760)throw Error('请选择 10 MB 以内的 JPG、PNG 或 WebP 图片。');
    bitmap=await createImageBitmap(file);
    if(token!==form.uploadToken)return;
    for(const max of [960,720,520,360,240,160]){
      const ratio=Math.min(1,max/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
      const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      const data=canvas.toDataURL('image/jpeg',.81);
      if(data.length<=100000){form.proofData=data;preview.src=data;preview.hidden=false;return;}
    }
    throw Error('图片无法压缩，请换一张。');
  }catch(e){if(form.uploadToken===token){input.value='';failure.textContent='无法读取图片，请重新选择或仅提交文字说明。';}}
  finally{bitmap?.close();if(form.uploadToken===token)form.processing=button.disabled=false;}
}
async function csv(){
  const all=S.tab==='journal',rows=[['时间（北京）','账号','事件','互助单号','互助事项','可用变化','冻结变化','可用余额','冻结余额','凭证号']];
  let page=0,more=true,seen=new Set();
  while(more){
    const result=await api('wallet?page='+page+(all?'&all=1':''));
    for(const e of result.entries){
      if(seen.has(e.seq))continue;
      seen.add(e.seq);
      rows.push([bj(e.at),e.display,kinds[e.kind],e.task_id||'',e.title||'',e.delta_available,e.delta_frozen,e.available,e.frozen,e.event_id]);
    }
    page++;more=result.more;
  }
  const cell=v=>{
    let s=String(v);if(typeof v==='string'&&/^[\s\uFEFF]*[=+\-@＝＋－＠]/u.test(s))s="'"+s;
    return '"'+s.replaceAll('"','""')+'"';
  };
  const blob=new Blob(['\ufeff'+rows.map(r=>r.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='同舟_'+(all?'全站':S.me.display)+'_积分流水.csv';a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),10000);notify('已导出 '+(rows.length-1)+' 条积分流水。');
}
function focusDetails(){if(matchMedia('(max-width: 900px)').matches)$('#detail')?.scrollIntoView({block:'start'});}
document.addEventListener('click',async ev=>{
  const el=ev.target.closest('[data-do]');if(!el||busy||root.inert)return;
  const {do:op,val}=el.dataset;
  if(op==='reveal'){
    ev.preventDefault();const input=el.previousElementSibling;
    input.type=input.type==='password'?'text':'password';
    el.setAttribute('aria-label',input.type==='password'?'显示密码':'隐藏密码');input.focus();return;
  }
  if(op==='auth')return auth(val);
  if(op==='saved'||op==='close')return closeDialog();
  if(op==='copy-id'){
    try{await navigator.clipboard.writeText(S.me.id);el.textContent='已复制';}
    catch{el.textContent='请选中编号手动复制';}return;
  }
  if(op==='copy'){
    try{await navigator.clipboard.writeText($('#recovery-code').textContent);el.textContent='已复制，请妥善保管';}
    catch{el.textContent='请选中上方恢复码手动复制';}return;
  }
  if(!S.me)return;
  switch(op){
    case 'nav':return navigate(val);
    case 'refresh':return refresh(true);
    case 'clear':return navigate(S.tab);
    case 'filter':S.page=0;S.id=null;S.filter=val;return refresh(true);
    case 'select':if(S.detail?.order.id!==val){S.id=val;await refresh(true);}return focusDetails();
    case 'next':case 'prev':S.page=Math.max(0,S.page+(op==='next'?1:-1));S.id=null;window.scrollTo(0,0);return refresh(true);
    case 'fromLedger':{
      try{
        const o=(await api('tasks/'+val)).order;
        const tab=S.tab==='journal'||S.me.admin?'admin':o.requester===S.me.id?'send':'take';
        S.q=val;S.id=val;S.tab=tab;S.filter='';S.page=0;await refresh(true);focusDetails();
      }catch(e){notify(e.message,true);}return;
    }
    case 'csv':case 'logout':
      busy=true;
      try{
        if(op==='csv')await csv();
        else{await api('logout',{});history.replaceState(null,'','/');auth();busyChannel?.postMessage('identity');notify('已退出登录。');}
      }catch(e){if(modal.open)closeDialog();notify(e.message,true);}finally{busy=false;}return;
    default:return showAction(op);
  }
});
document.addEventListener('submit',ev=>{ev.preventDefault();sendForm(ev.target);});
document.addEventListener('input',ev=>{
  if(ev.target.name==='amount'&&$('#after')){
    const n=+ev.target.value;
    $('#after').textContent=n>0?(n>S.data.wallet.maxNext?'超过本次可用额度':'发布后可用 '+num(S.data.wallet.available-n)+' 分，冻结 '+num(S.data.wallet.frozen+n)+' 分'):'';
  }
});
document.addEventListener('change',ev=>{if(ev.target.id==='photo')upload(ev.target);});
modal.addEventListener('cancel',ev=>{if(busy||S.recovery)ev.preventDefault();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
if(busyChannel)busyChannel.onmessage=ev=>{
  if(ev.data==='identity'&&S.me){auth('login','其他标签页已更改账号状态，请重新登录。');}
  else refresh();
};
async function init(){
  try{
    const info=await api('health');S.db=info.storage;S.tab='send';if(!info.session)return auth();
    await refresh(true,true);
    if(S.me&&!S.me.admin&&roleStart()!=='send'&&roleStart()!=='admin')await navigate(roleStart());
  }catch(e){
    root.innerHTML=`<main class="start"><div><h2>暂时无法连接同舟</h2><p>${esc(e.message)}</p><button class="btn secondary" id="retry">重试</button></div></main>`;
    $('#retry').onclick=init;
  }
}
setInterval(clock,500);setInterval(()=>refresh(),6500);init();
})();
