'use strict';
const E=window.Escrow;
const $=s=>document.querySelector(s);
const $$=s=>Array.from(document.querySelectorAll(s));
const escapeText=text=>String(text??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num=v=>Number(v).toLocaleString('en-US');
const stamp=t=>E.beijingTime(t).slice(5);
const hours=t=>E.beijingTime(t).slice(11);
const amount=n=>`<b class="amt">${num(n)}</b> 积分`;
const stateTag=state=>`<span class="status ${state}">${E.STATUS[state]}</span>`;
const pill=(text,cls='')=>`<span class="pill ${cls}">${text}</span>`;
const signed=n=>n>0?'+'+num(n):num(n);
const secText=seconds=>{
  const n=Math.max(0,Math.ceil(seconds));
  return [Math.floor(n/3600),Math.floor(n/60)%60,n%60].map(i=>String(i).padStart(2,'0')).join(':');
};
const shortDay=t=>E.beijingTime(t).slice(5,10).replace('-','/');
const timeOnly=t=>E.beijingTime(t).slice(11);
const kind={hold:'lock',accept:'check',deliver:'document',release:'checked',expire:'refresh',dispute:'flag',ruleRefund:'refresh',ruleRelease:'shield',limits:'sliders',advance:'clock'};
const roles={
  requester:['发单端','甲同学','我的互助单','blank'],
  helper:['接单端','乙同学','接单大厅','receive'],
  admin:['管理端','复核员','订单管理','shield']
};
const roleParam=new URLSearchParams(location.search).get('role');
const role=Object.hasOwn(roles,roleParam)?roleParam:'requester';
const admin=role==='admin', requester=role==='requester', helper=role==='helper';
document.title=roles[role][0]+' · 同舟互助担保';
document.body.dataset.role=role;
function roleLink(id,bookId,orderId) {
  const url=new URL(location.href);
  url.search='';url.searchParams.set('role',id);
  if (orderId) url.searchParams.set('order',orderId);
  url.hash=bookId;
  return escapeText(url.href);
}
function otherWindows(v,u) {
  return dialogHeader('多窗演示','点选另一端，在新窗口打开同一账本。可将两个窗口并排查看。')+
    `<section class="launch"><p>当前账本 <b>${escapeText(v.book.title)}</b></p>
     ${Object.entries(roles).filter(([id])=>id!==role).map(([id,[name,user,title,i]])=>`<a class="book-item" href="${roleLink(id,v.book.id,u.selected)}" target="_blank" rel="noopener" data-window="${id}">${icon(i,23)}<div><b>打开${name}</b><small>${user} · ${title}</small></div>${icon('out',18)}</a>`).join('')}
     <small>各端自动同步当前账本。切换账本只影响当前窗口。${Store.local?'离线模式下请使用同一个浏览器和同一份文件。':''}</small></section>`;
}
const methods={expire:'超时自动退回',release:'甲确认收到后放款',ruleRefund:'人工裁决退回',ruleRelease:'人工裁决放款'};
function header(v,u) {
  const b=v.book, clock=u.now();
  const link=(id,label,i)=>`<button class="btn secondary" data-action="nav" data-id="${id}">${icon(i,17)}${label}</button>`;
  const addBook=`<button class="btn secondary" data-action="newbook">${icon('blank')}新建空账本</button>`;
  const actions={
    requester:addBook+`<button class="btn primary" data-action="create">${icon('add',19)}新建互助单</button>`,
    helper:`<button class="btn secondary" data-action="filter" data-id="accepted">${icon('list')}进行中任务</button><button class="btn primary" data-action="filter" data-id="waiting">${icon('receive')}查看待接单</button>`,
    admin:link('database','数据库','database')+link('rules','限额与规则','sliders')+link('ledger','流水对账','ledger')
  };
  return `<header class="top"><div class="wrap top-inner">
    <div class="brand">${logo}<div>同舟</div><span class="brand-sub">互助担保</span></div>
    <nav aria-label="切换演示端">${Object.entries(roles).map(([id,[name,,,i]])=>`<a href="${roleLink(id,b.id,u.selected)}" class="nav ${id===role?'active':''}" data-role-link="${id}" ${id===role?'aria-current="page"':''}>${icon(i,17)}${name}</a>`).join('')}</nav>
    <div class="top-tools"><button class="sandbox-tag" data-action="windows">${icon('windows',17)}多窗演示</button><button class="book-btn" data-action="books" title="选择账本">${icon('book',18)}<span>${escapeText(b.title)}</span>${icon('down',14)}</button></div>
  </div></header>
  <main id="main" class="wrap">
  <section class="page-title">
   <div class="title-wrap"><h1>${({desk:roles[role][2],database:'数据库管理',ledger:'流水对账',rules:'限额与规则',wallet:requester?'积分明细':'收入明细'})[u.page]}</h1>
    <div class="clock-strip"><span id="storage-state" class="storage-state ${Store.local?'offline':''}" title="${Store.local?'IndexedDB · 与数据库版相互独立':'SQLite · 数据库编号 '+escapeText(v.storage.instance.slice(0,8))}">${Store.local?'浏览器离线':'SQLite 已连接'}</span><span class="identity">${icon('person',14)}${roles[role][1]}</span>${icon('clock',15)}<time data-live-clock>${E.beijingTime(clock)}</time>${admin?`<button class="textbtn adjust" data-action="clock">推进时钟${icon('step',14)}</button>`:''}</div>
   </div>
   <div class="actions page-actions">${u.page==='desk'?actions[role]:link('desk','返回'+roles[role][2],'left')+(u.page==='ledger'?`<button class="btn primary" data-action="export" ${!b.events.some(e=>e.lines.length)?'disabled':''}>${icon('download',17)}导出流水 CSV</button>`:'')}</div>
  </section>
  <div id="connection" role="alert" hidden></div>
  ${!v.audit.ok?`<div class="alert error">${icon('warning')}账目核查未通过，已停止写入。${escapeText(v.audit.faults.slice(0,3).join(' · '))}</div>`:''}`;
}
function quotaPreview(v) {
  const {book,usage}=v;
  return `可用 ${num(book.balances.available)} · 日额度剩余 ${num(usage.remaining)} · 单笔上限 ${num(book.limits.single)}<br>下一单最多 <b data-max-next>${num(usage.maxNext)}</b> 积分`;
}
function quotaStrip(v) {
  const {usage:q,book:b,points:p}=v;
  const entries=[
    ['remaining','日额度剩余',q.remaining],
    ['dayAvailable','今日实际可用',p.dayAvailable],
    ['single','单笔上限',b.limits.single],
    ['maxNext','下一单最多',q.maxNext]
  ];
  return `<div class="point-strip quota-strip" aria-label="下单额度">
    ${entries.map(([id,label,value])=>`<span>${label} <b data-quota="${id}">${num(value)}</b> 积分</span>`).join('')}
  </div>`;
}
function breakdown(v) {
  const p=v.points;
  const keys=helper?['accepted','delivered','disputed']:['waiting','accepted','delivered','disputed'];
  return `<div class="point-strip state-strip" aria-label="${helper?'已接未结':'担保冻结'}构成">
    <strong>${helper?'已接未结':'冻结'}明细</strong>
    ${keys.map(key=>`<button data-action="filter" data-id="${key}">${E.STATUS[key]} <b data-portion="${key}">${num(p.byState[key])}</b> 积分</button>`).join('')}
  </div>`;
}
function personal(v) {
  const {points:p}=v, c=p.counts;
  const cards=requester?[
    ['active','担保冻结',p.frozen,'积分',`待接 ${num(p.byState.waiting)} · 已接未结 ${num(p.pending)}`],
    ['delivered','待我确认',c.delivered,'笔',`待确认 ${num(p.byState.delivered)} 积分`],
    ['released','累计支出',p.paid,'积分',`已放款 ${num(c.released)} 笔 · 退回 ${num(p.returned)} 分`]
  ]:[
    ['waiting','可接任务',c.waiting,'笔','未接单不计入收入'],
    ['accepted','进行中',c.accepted,'笔','完成后提交送达'],
    ['pending','已接未结',p.pending,'积分',`共 ${num(c.accepted+c.delivered+c.disputed)} 笔 · 仍在冻结`]
  ];
  return `<section class="metrics personal" aria-label="我的积分">
   <button class="total wallet" data-action="nav" data-id="wallet">
    <span>${icon('wallet',19)}${requester?'可用积分':'累计收入'}</span><strong class="amt" data-balance="${requester?'available':'earned'}">${num(requester?p.available:p.paid)}</strong>
    <em>${requester?'积分':'收入'}明细 ${icon('arrow',15)}</em>
    <svg viewBox="0 0 140 92" aria-hidden="true"><path d="M62 14 26 62H62Z M68 22 103 62H68Z M16 67H117L99 82H34Z" fill="currentColor"/><path d="M0 90Q35 75 70 87T140 82" stroke="currentColor" stroke-width="3" fill="none"/></svg>
   </button>
   <div class="values panel">${cards.map(([state,label,n,unit,tip])=>`<button class="value ${state==='active'||state==='pending'?'frozen':state==='delivered'||state==='accepted'?'earned':'normal'}" data-action="filter" data-id="${state}"><div class="value-label"><i></i>${label}</div><strong class="amt" data-stat="${state}">${num(n)} <em>${unit}</em></strong><small>${tip}</small></button>`).join('')}</div>
   ${requester?quotaStrip(v):breakdown(v)}
  </section>`;
}
function wallet(v) {
  const {book:b,points:p}=v;
  const orders=new Map(b.orders.map(o=>[o.id,o]));
  // 一次转移只展示一行。冻结与放款分别转出可用、冻结，避免重复计入支出。
  const rows=b.events.filter(e=>e.lines.length&&(requester||e.to==='released')).toReversed();
  const summary=requester
    ? `期初 ${num(p.opening)} − 当前冻结 ${num(p.frozen)} − 已放款 ${num(p.paid)} ＝ 可用 ${num(p.available)} 积分`
    : `累计到账 ${num(p.paid)} 积分，另有 ${num(p.pending)} 积分已接未结。`;
  return `<section class="panel wallet-list"><div class="panel-title"><h2>累计${requester?'支出':'收入'} ${num(p.paid)} 积分</h2>
    <span>${requester?`累计退回 <b data-refunded>${num(p.returned)}</b> 积分 · 已计入可用`:`已放款 ${num(p.counts.released)} 笔`}</span></div>
    <div class="wallet-formula">${summary}</div>
    ${rows.map(e=>{
      const o=orders.get(e.orderId);
      const paid=e.to==='released', refund=e.to==='refunded';
      const account=requester?(paid?'frozen':'available'):'earned';
      const delta=e.lines.find(l=>l.account===account)?.delta;
      const label=!requester?'收入':paid?'从冻结放款':refund?'退回可用':'冻结';
      const detail=requester?`可用 ${num(e.after.available)} · 冻结 ${num(e.after.frozen)}`:`累计收入 ${num(e.after.earned)}`;
      return `<button data-action="go-order" data-id="${o.id}" data-event="${e.type}"><div><b>${escapeText(o.title)}</b>
        <small>${o.id} · ${stamp(e.time)} · ${E.ACTION[e.type]}</small></div>
        <div class="wallet-entry"><strong class="amt ${delta>0?'plus':paid?'minus':'held'}">${label} ${requester&&!paid&&!refund?num(o.amount):signed(delta)} 积分</strong><small>${detail}</small></div>${icon('right',16)}</button>`;
    }).join('')||empty(requester?'还没有积分变动':'还没有到账记录',requester?'下单冻结、放款和退回记录会显示在这里。':'订单放款后会显示在这里。','nav','返回'+roles[role][2],'desk')}</section>`;
}
function footer() {
  return `<footer><span>${icon('shield',15)}仅虚拟积分 · 角色模拟演示，不可兑换或提现</span><span>${Store.local?'离线文件 · 浏览器 IndexedDB 独立保存':'本机服务 · SQLite 本地保存'}<i></i>北京时间 UTC+8</span></footer></main>`;
}
function gauge(b) {
  const parts=[['#77DFC0',b.balances.available],['#F6C678',b.balances.frozen],['#83AEF3',b.balances.earned]];
  let consumed=0;
  const rings=parts.map(([color,count])=>{
    const fraction=100*count/b.opening;
    const d=`<circle cx="50" cy="50" r="42" pathLength="100" stroke="${color}" stroke-width="9" fill="none" stroke-dasharray="${fraction} ${100-fraction}" stroke-dashoffset="${-consumed}"/>`;
    consumed+=fraction;return d;
  }).join('');
  return `<div class="gauge"><svg viewBox="0 0 100 100" aria-hidden="true"><g transform="rotate(-90 50 50)">${rings}</g></svg><div><b class="amt ${b.opening>999?'small':''}">${num(Object.values(b.balances).reduce((a,b)=>a+b,0))}</b><small>总积分</small></div></div>`;
}
function metrics(v) {
  const {book:b,audit:a,usage,points:p}=v;
  const items=[
    ['available','甲同学可用',b.balances.available,`日额度剩余 <b>${num(usage.remaining)}</b> / ${num(b.limits.daily)}`],
    ['frozen','担保冻结',b.balances.frozen,`待接 ${num(p.byState.waiting)} · 已接未结 ${num(p.pending)}`],
    ['earned','乙同学收款',b.balances.earned,`已放款 <b>${p.counts.released}</b> 笔`]
  ];
  return `<section class="metrics" aria-label="积分分布">
    <button class="total" data-action="nav" data-id="ledger">
     ${gauge(b)}<div class="total-copy"><strong>${icon(a.ok?'checked':'warning',18)}${a.ok?'账目平衡':'账目异常'}</strong>
       <span>较期初差额 ${signed(a.difference)}</span><em>查看对账 ${icon('arrow',15)}</em></div>
    </button>
    <div class="values panel">${items.map(([id,label,n,tip])=>`<div class="value ${id}"><div class="value-label"><i></i>${label}</div><strong class="amt" data-balance="${id}">${num(n)}</strong><small>${tip}</small></div>`).join('')}</div>
    ${breakdown(v)}
  </section>`;
}
function orderRows(v,u) {
  const list=v.book.orders;
  const key=u.query.trim().toLowerCase();
  const options=[['all','全部'],['waiting','待接单'],['accepted','进行中'],['delivered','待确认'],['disputed','争议中'],['closed','已结束']];
  if (!options.some(([k])=>k===u.filter)) options.splice(1,0,[u.filter,({pending:'已接未结',active:'担保冻结',released:'已放款'})[u.filter]]);
  const matches=(o,k)=>k==='all'||(k==='closed'?!E.ACTIVE.includes(o.state):k==='active'?E.ACTIVE.includes(o.state):
    k==='pending'?['accepted','delivered','disputed'].includes(o.state):o.state===k);
  const hit=list.filter(o=>(o.title+' '+o.id).toLowerCase().includes(key));
  const shown=hit.filter(o=>matches(o,u.filter)).sort((a,b)=>u.sort==='updated'?b.updated-a.updated||b.created-a.created:b.created-a.created);
  const pages=Math.max(1,Math.ceil(shown.length/8));
  u.index=Math.min(u.index,pages-1);
  const page=shown.slice(8*u.index,8*u.index+8);
  if (!page.some(o=>o.id===u.selected)) u.selected=(page.find(o=>o.state===(admin?'disputed':helper?'waiting':'delivered'))||page[0])?.id??null;
  const chosen=page.find(o=>o.id===u.selected);
  const filters=options.map(([id,label])=>`<button class="filter ${id===u.filter?'current':''}" data-action="filter" data-id="${id}" aria-pressed="${id===u.filter}">${label}<span>${hit.filter(o=>matches(o,id)).length}</span></button>`).join('');
  const rows=page.map(o=>`<button class="order-row ${u.selected===o.id?'selected':''}" data-action="select" data-id="${o.id}" aria-pressed="${u.selected===o.id}">
    <div class="item-title"><strong title="${escapeText(o.title)}">${escapeText(o.title)}</strong><span>${o.id}</span></div>
    <b class="fee amt">${num(o.amount)}</b><div>${stateTag(o.state)}</div>
    <div class="order-time"><span>${shortDay(o.updated)}　${hours(o.updated)}</span><small>${o.state==='waiting'?'等待接单':o.state==='accepted'?'等待送达':o.state==='delivered'?'等待确认':o.state==='disputed'?'已转人工':methods[o.outcome]}</small></div>
    ${icon('right',14)}
  </button>`).join('');
  return `<div class="workspace">
    <section class="panel orders"><div class="panel-title"><h2>${admin?'全部订单':helper?'任务列表':'发单记录'}</h2>
      <div class="search"><label>${icon('search',16)}<input id="query" type="search" autocomplete="off" maxlength="60" placeholder="搜索事项或单号" aria-label="搜索事项或单号" value="${escapeText(u.query)}"></label>
      <button class="sort" title="切换排序" data-action="sort">${icon('sort',16)}${u.sort==='updated'?'最近更新':'最新创建'}</button></div></div>
      <div class="filters">${filters}</div>
      ${rows?`<div class="columns"><span>互助事项 / 单号</span><span class="fee">积分</span><span>结算状态</span><span class="order-time">更新时间</span><span></span></div>${rows}`:
        list.length?empty('没有匹配的订单','试试其他关键词或清除筛选。','clear','清除筛选'):
          requester?empty('从第一笔互助单开始','填写互助事项、跑腿积分与接单时限。','create','新建互助单'):
          empty('当前账本暂无订单','发单端发布后，订单会自动出现在这里。','windows','多窗演示')}
      ${pages>1?`<div class="pagination">共 ${shown.length} 笔 <button data-action="prev" class="btn mini" ${u.index===0?'disabled':''}>上一页</button>${u.index+1} / ${pages}<button data-action="next" class="btn mini" ${u.index>=pages-1?'disabled':''}>下一页</button></div>`:''}
    </section>
    <aside id="detail" class="panel detail" tabindex="-1">${chosen?orderDetail(v,u,chosen):`<h2>订单详情</h2>${empty('未选择互助单','选择一笔订单，查看积分变动与处理过程。',admin?'nav':'windows',admin?'查看结算规则':'多窗演示','rules')}`}</aside>
  </div>`;
}
function empty(title,sub,action,label,id='') {
  return `<div class="empty">${icon('document',34)}<strong>${title}</strong><p>${sub}</p>${action?`<button data-action="${action}" data-id="${id}" class="btn secondary">${label}</button>`:''}</div>`;
}
function proof(item,title) {
  if (!item) return '';
  return `<div class="proof"><div><b>${title}</b><small>${E.ACTOR[item.actor]} · ${stamp(item.time)}</small></div>
    <p>${escapeText(item.note)}</p>${item.photo?`<details><summary>查看照片</summary><img alt="${title}照片" src="${escapeText(item.photo)}"></details>`:''}</div>`;
}
function attach() {
  return `<label>附加照片（选填）<input id="photo" type="file" accept="image/jpeg,image/png,image/webp"><small>仅用模拟素材，支持 JPG、PNG、WebP，最大 10 MB。照片会压缩后随账本在本机保存。</small></label>
    <div id="preview" class="preview" hidden><img alt="已选照片"><button type="button" class="textbtn" data-action="remove-photo">移除照片</button></div>`;
}
function orderDetail(v,u,o) {
  const events=v.book.events.filter(e=>e.orderId===o.id);
  const money=events.filter(e=>e.lines.length).at(-1);
  const pending=o.state==='waiting';
  const btn=(action,label,cls='primary',i='')=>`<button data-action="${action}" data-id="${o.id}" class="btn ${cls}">${i?icon(i,16):''}${label}</button>`;
  const dispute=btn('dispute','发起争议','secondary','flag');
  const controls={
    requester:{accepted:dispute,delivered:btn('confirm','确认收到并放款','primary','check')+dispute,
      disputed:btn('check-lock','验证冻结','secondary','lock'),released:btn('repeat','验证重复确认','secondary','refresh'),refunded:btn('again','按此单再建','secondary','add')},
    helper:{waiting:btn('accept','立即接单','primary','receive'),accepted:btn('deliver','提交送达','primary','check')+dispute,delivered:dispute},
    admin:{waiting:btn('timeout','模拟超时','secondary','timer'),disputed:btn('resolve','人工复核与裁决','primary','shield')}
  }[role][o.state]||'';
  const tip={
    waiting:`<span>${icon('timer',16)}接单还剩</span><strong data-countdown="${o.deadline}">${secText((o.deadline-u.now())/1000)}</strong>`,
    accepted:`<span>${icon('info',16)}${helper?'完成任务后，请提交送达说明。':'乙同学已接单，等待提交送达凭证。'}</span>`,
    delivered:`<span>${icon('document',16)}${requester?'请核对送达凭证，确认无误后再放款。':'已提交送达，等待甲同学确认。'}</span>`,
    disputed:`<span>${icon('lock',16)}${admin?'请核对凭证并裁决。':'已转人工，等待管理员裁决。'}积分保持冻结。</span>`,
    released:`<span>${icon('checked',16)}${methods[o.outcome]}，已结清。</span>`,
    refunded:`<span>${icon('refresh',16)}${methods[o.outcome]}，已结清。</span>`
  };
  const balanceRows=money?.lines.map(line=>`<div class="change"><span>${E.ACCOUNT[line.account]}</span><div class="change-flow amt">${num(line.before)}${icon('arrow',15)}<b>${num(line.after)}</b></div><b class="amt ${line.delta>0?'plus':'minus'}">${signed(line.delta)}</b></div>`).join('');
  const feedback=u.feedback?.id===o.id?`<div class="feedback" role="status">${icon('shield',16)}${escapeText(u.feedback.text)}</div>`:'';
  return `<div class="detail-top"><h2>订单详情</h2>${admin?`<button class="textbtn" data-action="order-ledger" data-id="${o.id}">按单对账${icon('arrow',15)}</button>`:`<strong class="reward">${amount(o.amount)}</strong>`}</div>
    <div class="detail-name"><div><strong>${escapeText(o.title)}</strong><small>${o.id} · 甲同学发起</small></div>${stateTag(o.state)}</div>
    <div class="tip ${o.state}">${tip[o.state]}${pending?`<span class="time-hint">未接自动退回</span>`:''}</div>
    ${proof(o.delivery,'送达凭证')}${proof(o.dispute,'争议原因')}
    ${controls?`<div class="actions detail-actions">${controls}</div>`:''}${feedback}
    ${admin&&money?`<div class="section-label"><h3>${E.ACTION[money.type]}<b class="amt">${num(o.amount)} 积分</b></h3><span>${money.id}</span></div>
    <div class="changes">${balanceRows}</div><small class="snapshot-note">此凭证记账前后的全账余额</small>`:''}
    <div class="section-label"><h3>处理记录</h3><span>${events.length} 条</span></div>
    <ol class="timeline">${events.toReversed().map(e=>`<li><span class="node ${e.to}">${icon(kind[e.type],13)}</span>
      <div><div class="tl-title"><b>${E.ACTION[e.type]}</b><span>${E.ACTOR[e.actor]}</span><time>${stamp(e.time)}</time></div>
      ${['ruleRelease','ruleRefund'].includes(e.type)?`<p>${escapeText(e.note)}</p>`:''}
      ${e.type==='hold'?`<p>接单截止 ${stamp(o.deadline)}（北京时间）</p>`:''}
      </div></li>`).join('')}</ol>
    <button data-action="list-top" class="textbtn mobile-back">返回订单列表</button>`;
}

function ledger(v,u) {
  const {book:b,audit:a}=v;
  const selected=b.orders.find(o=>o.id===u.ledgerId);
  if (!selected) u.ledgerId='';
  const order=id=>b.orders.find(o=>o.id===id);
  const matching=b.events.filter(e=>e.orderId&&(!selected||e.orderId===selected.id));
  const events=u.replay?matching:matching.filter(e=>e.lines.length);
  const stats=[
    ['总额差异',signed(a.difference),`期初与当前 ${a.ok?'一致':'需核查'}`],
    ['全账冻结',num(a.outstanding),`含争议 ${num(v.points.byState.disputed)} 积分 · ${a.holds} 笔在途`],
    ['累计放款',num(a.released),`累计退回 ${num(a.returned)} 积分`],
    ['成对分录',num(a.lines),`${a.transfers} 次转移 · ${a.checked} 笔订单`]
  ];
  const flow=(event,account)=>`<td class="amt numcell ${event.before[account]!==event.after[account]?'moved':''}">${event.before[account]!==event.after[account]?`<span>${num(event.before[account])}</span>${icon('arrow',14)}`:''}<b>${num(event.after[account])}</b></td>`;
  const replayRow=e=>`<tr>
    <td><b>${E.ACTION[e.type]}</b><small>${e.id} · ${stamp(e.time)}</small></td>
    <td>${e.orderId}<small>${E.ACTOR[e.actor]}</small></td>
    <td>${e.from?E.STATUS[e.from]+' → ':''}${E.STATUS[e.to]}<small class="note">${escapeText(e.note)}</small></td>
    ${['available','frozen','earned'].map(k=>flow(e,k)).join('')}
    <td class="amt numcell">${num(e.after.available+e.after.frozen+e.after.earned)}</td></tr>`;
  const pairRows=e=>e.lines.map((l,i)=>`<tr class="${i?'second-line':'first-line'}">
    ${i?'':`<td rowspan="2"><b>${e.id}</b><small>${stamp(e.time)}</small></td><td rowspan="2"><button class="textbtn" data-action="order-ledger" data-id="${e.orderId}">${e.orderId}</button><small class="clip" title="${escapeText(order(e.orderId).title)}">${escapeText(order(e.orderId).title)}</small></td>
      <td rowspan="2"><b>${E.ACTION[e.type]}</b><small>${E.ACTOR[e.actor]}</small></td>`}
    <td>${E.ACCOUNT[l.account]}</td><td class="amt numcell">${num(l.before)}</td>
    <td class="amt numcell ${l.delta<0?'minus':'plus'}"><b>${signed(l.delta)}</b></td>
    <td class="amt numcell"><b>${num(l.after)}</b></td>
    ${i?'':`<td rowspan="2" class="pair">${e.lines.reduce((n,x)=>n+x.delta,0)===0?`${icon('checked',16)} 平衡`:'异常'}</td>`}
    </tr>`).join('');
  const cols=u.replay?['动作 / 时间','单号 / 角色','状态与说明','甲可用','担保冻结','乙收款','合计']:['凭证 / 时间','互助单','事项 / 角色','账户','变动前','变动','变动后','本笔核对'];
  const pages=Math.max(1,Math.ceil(events.length/12));
  u.ledgerPage=Math.min(u.ledgerPage,pages-1);
  const page=(u.replay?events:events.toReversed()).slice(u.ledgerPage*12,u.ledgerPage*12+12);
  return `<section class="panel audit-head">
    <div class="audit-main"><div class="audit-heading">${icon(a.ok?'checked':'warning',23)}<strong>${a.ok?'全账核对一致':'账目异常'}</strong></div>
    <div class="sum-line">全账当前余额　甲可用 ${num(b.balances.available)} ＋ 担保冻结 ${num(b.balances.frozen)} ＋ 乙收款 ${num(b.balances.earned)} ＝ 当前 ${num(a.total)} 积分</div></div>
    <span class="pill">期初 ${num(b.opening)} 积分</span>
    <div class="audit-stats">${stats.map(([label,n,text])=>`<div><span>${label}</span><strong class="amt">${n}</strong><small>${text}</small></div>`).join('')}</div>
  </section>
  <section class="panel ledger">
    <div class="ledger-tools"><div class="segments">
      <button data-action="pairs" class="${u.replay?'':'on'}">成对分录</button><button data-action="replay" class="${u.replay?'on':''}">按单回放</button>
    </div><label class="select-order">筛选订单<select id="ledger-order"><option value="">全部订单（${b.orders.length}）</option>${b.orders.toReversed().map(o=>`<option value="${o.id}" ${o.id===u.ledgerId?'selected':''}>${o.id} · ${escapeText(o.title)}</option>`).join('')}</select></label></div>
    <div class="ledger-note">${selected?`<div>${stateTag(selected.state)}<b>${escapeText(selected.title)}</b> · ${amount(selected.amount)}<small class="snapshot-note">${u.replay?'下表显示各步完成时的全账余额':'上方汇总为全账，以下仅列本单分录'}</small></div><button class="textbtn" data-action="go-order" data-id="${selected.id}">返回该单 ${icon('arrow',14)}</button>`:
      `<span>${u.replay?'按操作先后回放，各项余额为该时刻的全账快照。':'每次积分转移产生一减一增两条分录。最新凭证在前。'}</span><span>共 ${events.length} ${u.replay?'条记录':'组凭证'}</span>`}</div>
    ${events.length?`<div class="table-scroll" tabindex="0" aria-label="流水明细，可横向滚动"><table class="${u.replay?'replay':'pairs'}">
      <thead><tr>${cols.map((c,i)=>`<th class="${i>=(u.replay?3:4)&&i<7?'numcell':''}">${c}</th>`).join('')}</tr></thead>
      <tbody>${page.map(u.replay?replayRow:pairRows).join('')}</tbody></table></div>
      ${pages>1?`<div class="pagination"><button class="btn mini" data-action="ledger-prev" ${u.ledgerPage===0?'disabled':''}>上一页</button>${u.ledgerPage+1} / ${pages}<button class="btn mini" data-action="ledger-next" ${u.ledgerPage>=pages-1?'disabled':''}>下一页</button></div>`:''}
      <p class="footnote">${u.replay?'箭头表示本步余额变动。其他订单也可改变整本余额，行间数值可能不连续。':'核对同时检查余额连续性、积分方向、冻结总额和状态流转。'} CSV 导出筛选范围内全部积分分录。</p>`:
       empty('暂无积分流水','创建一笔互助单后，这里会显示冻结凭证。','nav','前往工作台','desk')}
  </section>`;
}
function rules(v) {
  const b=v.book;
  const history=b.events.filter(e=>!e.orderId).toReversed();
  const percent=Math.min(100,100*v.usage.used/b.limits.daily);
  return `<div class="rules">
  <section class="panel flow-card"><div class="panel-title"><h2>订单状态流转图</h2><span>仅限虚拟积分</span></div>
    <div class="diagram" aria-label="流转图">${stateDiagram()}${compactDiagram()}</div>
    <div class="flow-note">${icon('shield',20)}<span>仅待接单会超时。到期即先退回，即使同时收到接单请求也不会放款。争议单须由人工裁决。</span></div>
  </section>
  <section class="panel limit-card">
    <div class="panel-title"><h2>限额配置</h2><span>按发起方统计</span></div>
    <form id="limits-form" novalidate>
      <label>单笔上限<span class="field"><input name="single" inputmode="numeric" value="${b.limits.single}" maxlength="5" required>积分</span><small>默认 50，允许 1 至 50</small></label>
      <label>每日上限<span class="field"><input name="daily" inputmode="numeric" value="${b.limits.daily}" maxlength="6" required>积分</span><small>允许 1 至 10,000</small></label>
      <div class="usage"><div><strong>今日已用</strong> <b>${num(v.usage.used)} / ${num(b.limits.daily)} 积分</b></div><span><i style="width:${percent}%"></i></span>
      <small>${v.usage.used>b.limits.daily?'已超过新限额，暂停新单。':`日额度剩余 ${num(v.usage.remaining)} 积分，下一单最多 ${num(v.usage.maxNext)} 积分。`}</small></div>
      <div class="form-error" role="alert"></div><button class="btn primary full" type="submit">保存限额</button>
    </form>
  </section></div>
  <section class="panel rules-info"><h2>结算口径</h2><div class="policies">${[
      ['clock','按北京时间跨日','每日 00:00 切换。以订单创建日统计冻结和已放款积分，未结争议也占用额度。'],
      ['refresh','退回恢复原日额度','退回时归还甲同学的可用积分。跨日退回只冲减原日用量，不影响当日已用额度。'],
      ['shield','只限制新订单','修改限额不拆分或撤销已有订单。余额或额度不足时不创建订单，也不增加流水。']
    ].map(([i,t,d])=>`<div>${icon(i,20)}<div><h3>${t}</h3><p>${d}</p></div></div>`).join('')}</div></section>
  ${history.length?`<section class="panel admin-log"><h2>管理操作记录</h2>${history.map(e=>`<div><time>${E.beijingTime(e.time)}</time><strong>${E.ACTION[e.type]}</strong><span>${escapeText(e.note)}</span></div>`).join('')}</section>`:''}`;
}
function screen(v,u) {
  const body=admin&&u.page==='database'?databaseView(v,u):admin&&u.page==='ledger'?ledger(v,u):admin&&u.page==='rules'?rules(v):
    !admin&&u.page==='wallet'?wallet(v):(admin?metrics(v):personal(v))+orderRows(v,u);
  return header(v,u)+body+footer();
}
function dialogHeader(title,sub='') {
  return `<div class="modal-head"><div><h2 id="modal-title">${title}</h2>${sub?`<p>${sub}</p>`:''}</div><button class="x" type="button" data-action="close" aria-label="关闭">${icon('close',20)}</button></div>`;
}
function formEnd(label,disabled=false) {
  return `<div class="form-error" role="alert"></div><div class="modal-actions"><button class="btn secondary" type="button" data-action="close">取消</button>
    <button class="btn primary" type="submit" ${disabled?'disabled':''}>${label}</button></div></form>`;
}
function bookList(books,b) {
  return dialogHeader('选择账本','各账本独立保存，切换时不会合并积分。')+
    `<div class="booklist">${books.sort((a,b)=>a.id==='demo'?-1:b.id==='demo'?1:b.opened-a.opened).map(o=>`<button data-action="switch" data-id="${o.id}" class="book-item ${b.id===o.id?'chosen':''}">
      ${icon('book',21)}<div><b>${escapeText(o.title)}</b><small>期初 ${num(o.opening)} 积分 · ${o.count} 笔 · ${stamp(o.opened)}</small></div>${b.id===o.id?icon('checked',18):icon('right',15)}</button>`).join('')}</div>
      <div class="book-controls">${helper?'':`<button class="btn secondary" data-action="newbook">${icon('add')}新建空账本</button>`}
      ${admin&&b.id==='demo'?`<button class="textbtn" data-action="reset">${icon('refresh',16)}恢复示例</button>`:''}</div>`;
}

function popup(action,v,o,now) {
  const b=v.book;
  const form=`<form id="action-form" data-action-form="${action}" novalidate>`;
  const summary=o?`<div class="order-summary"><div><b>${escapeText(o.title)}</b><small>${o.id} · ${E.STATUS[o.state]}</small></div><strong>${amount(o.amount)}</strong></div>`:'';
  switch(action) {
    case 'newbook':
      return dialogHeader('新建空账本','创建一套独立的虚拟积分账户。原有账本不会修改。')+form+
        `<label>账本名称<input name="title" maxlength="20" required value="练习 ${shortDay(now)} ${hours(now)}" autofocus></label>
         <label>甲同学期初积分<span class="field"><input name="opening" inputmode="numeric" maxlength="6" required value="100">积分</span><small>1 至 10,000 的整数。乙同学从 0 积分开始。</small></label>
         <div class="guidance">新账本默认单笔上限 50 积分，每日上限 80 积分，可在管理端「限额与规则」中修改。</div>`+formEnd('创建并进入');
    case 'create': case 'again':
      return dialogHeader('新建互助单','甲同学发起，乙同学接单。只填写模拟事项。')+form+
        `<label>互助事项<input name="title" type="text" maxlength="48" autocomplete="off" autofocus placeholder="例如 代取图书馆预约书" required value="${action==='again'?escapeText(o.title):''}"></label>
         <label>跑腿积分<span class="field"><input name="amount" type="text" inputmode="numeric" maxlength="6" required value="${action==='again'?o.amount:Math.min(12,v.usage.maxNext)||''}" placeholder="请输入正整数">积分</span>
          <small id="quota-preview">${quotaPreview(v)}</small></label>
         <label>接单时限<select name="timeoutSec"><option value="15">15 秒（快速演示）</option><option value="60">1 分钟</option><option value="300">5 分钟</option><option value="900" selected>15 分钟</option><option value="1800">30 分钟</option><option value="3600">1 小时</option><option value="86400">24 小时</option><option value="custom">自定义秒数</option></select></label>
         <label hidden id="custom-seconds">自定义时限<span class="field"><input name="custom" type="text" inputmode="numeric" maxlength="6" placeholder="1 至 86400">秒</span></label>
         <div id="forecast" class="forecast"></div>
         <p class="muted">未在期限内接单将自动全额退回，确认收到前积分保持冻结。</p>`+formEnd('下单并冻结');
    case 'deliver':
      return dialogHeader('提交送达','乙同学提交后，积分继续冻结，等待甲同学确认。')+form+summary+
        `<label>送达说明<textarea name="note" rows="3" maxlength="160" autofocus placeholder="例如 已在图书馆一楼服务台交接" required></textarea></label>`+attach()+formEnd('提交送达凭证');
    case 'confirm':
      return dialogHeader('确认收到并放款','请核对送达凭证，确认已收到。')+form+summary+proof(o.delivery,'送达凭证')+
        `<div class="forecast"><div><span>本单放款给乙同学</span><b>${num(o.amount)} 积分</b></div><div><span>担保冻结</span><b>${num(b.balances.frozen)} → ${num(b.balances.frozen-o.amount)}</b></div></div>
        <p class="muted">本单只会结算一次。确认后关闭争议入口。</p>`+formEnd('确认放款');
    case 'dispute':
      return dialogHeader('发起争议',E.ACTOR[role]+'提交后，本单将转人工复核，积分继续冻结。')+form+summary+
        `<label>争议原因<textarea name="note" rows="3" maxlength="160" autofocus placeholder="说明需核对的交接情况，限 160 字" required></textarea></label>`+attach()+formEnd('转人工复核');
    case 'resolve':
      return dialogHeader('人工复核与裁决','核对双方信息后选择结论，裁决将记录在流水中。')+form+summary+
        proof(o.delivery,'送达凭证')+proof(o.dispute,'争议原因')+`
         <fieldset><legend>处理结论</legend><label class="radio"><input name="decision" type="radio" value="refund">退回甲同学 ${amount(o.amount)}</label>
         <label class="radio"><input name="decision" type="radio" value="release">放款给乙同学 ${amount(o.amount)}</label></fieldset>
         <label>裁决依据<textarea name="note" rows="3" maxlength="160" required placeholder="记录人工核对情况与处理依据"></textarea></label>`+formEnd('确认裁决并结算');
    case 'clock': case 'timeout': {
      const timeout=action==='timeout';
      const count=b.orders.filter(o=>o.state==='waiting').length;
      return dialogHeader(timeout?'模拟超时退回':'推进沙盒时钟','仅影响当前账本，不修改计算机时间。')+form+(timeout?summary:'')+
      `<div class="guidance"><b>当前沙盒时间　${E.beijingTime(now)}</b>
      ${timeout?`<p>推进到本单接单截止时间 ${stamp(o.deadline)}，到期仍未接单就自动全额退回。</p>`:''}</div>
      ${timeout?'':`<label>推进时长<select name="seconds"><option value="60">1 分钟</option><option value="300">5 分钟</option><option value="900">15 分钟</option><option value="3600">1 小时</option><option value="tomorrow">切换到次日 00:00</option><option value="86400">24 小时</option><option value="custom">自定义秒数</option></select></label><label hidden id="custom-seconds">推进秒数<input name="custom" maxlength="6" inputmode="numeric" placeholder="1 至 604800"></label>`}
      <div class="alert warn">${icon('info',17)}<span>当前有 ${count} 笔待接单。推进将检查全部到期订单，已接单或争议中的订单不受超时影响。模拟时间只能前进。</span></div>`+
      formEnd(timeout?'推进至到期':'确认推进');
    }
    case 'reset':
      return dialogHeader('恢复示例账本')+form+
        `<div class="alert warn">${icon('warning')}<span>将以 6 笔模拟互助单替换示例账本的当前内容，恢复默认限额和时钟。该操作不可撤销。</span></div><p class="muted">练习账本和你新建的其他账本不会变化。</p>`+formEnd('确认恢复示例');
    default: return '';
  }
}
function forecast(v,input) {
  const value=/^[1-9]\d*$/.test(input)?Number(input):0;
  const b=v.book.balances;
  if (!value || value>v.usage.maxNext) return `<p class="negative">本单最多可冻结 ${num(v.usage.maxNext)} 积分。${!v.usage.maxNext?'请检查余额和每日限额。':'请输入范围内的正整数。'}</p>`;
  return `<div><span>甲同学可用</span><b>${num(b.available)} → ${num(b.available-value)}</b></div><div><span>担保冻结</span><b>${num(b.frozen)} → ${num(b.frozen+value)}</b></div>`;
}
