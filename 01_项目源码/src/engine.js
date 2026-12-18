/* 同舟 · 虚拟积分。服务端与本地文件入口使用同一纯业务层。 */
(function (host, build) {
  'use strict';
  const engine = build();
  if (typeof module !== 'undefined' && module.exports) module.exports = engine;
  else host.Escrow = engine;
})(globalThis, function () {
  'use strict';

  const STATUS = Object.freeze({
    waiting: '待接单', accepted: '进行中', delivered: '待确认', disputed: '争议中', released: '已放款', refunded: '已退回'
  });
  const ACTOR = Object.freeze({ requester: '甲同学', helper: '乙同学', reviewer: '人工复核员', system: '系统', operator: '沙盒管理员' });
  const ACCOUNT = Object.freeze({ available: '甲 · 可用', frozen: '甲 · 冻结', earned: '乙 · 收款' });
  const ACTION = Object.freeze({
    hold: '下单冻结', accept: '接单', deliver: '提交送达', release: '确认放款', expire: '超时退回', dispute: '转人工',
    ruleRefund: '裁决退回', ruleRelease: '裁决放款', limits: '修改限额', advance: '推进时钟'
  });
  const ACTIVE = Object.freeze(['waiting', 'accepted', 'delivered', 'disputed']);
  const ROLES = {
    requester: {create:'requester',confirm:'requester',dispute:'requester',new:'operator'},
    helper: {accept:'helper',deliver:'helper',dispute:'helper'},
    admin: {limits:'operator',advance:'operator',reset:'operator',new:'operator',resolve:'reviewer'}
  };
  // 端和操作人分开验证。只传前两项时，用于判断是否显示操作入口。
  function canAct(role,op,actor) {
    return typeof role==='string' && typeof op==='string' && own(ROLES,role) && own(ROLES[role],op) &&
      (arguments.length<3 || ROLES[role][op]===actor);
  }
  const DAY = 86400000, ZONE = 8 * 3600000;
  const PER_ORDER = 50, PER_DAY = 80, MAX_DAY = 10000;
  const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
  const copy = x => structuredClone(x);
  const id = () => crypto.randomUUID();
  const equal = (a,b) => Object.keys(ACCOUNT).every(k => a[k] === b[k]);
  const sum = a => a.available + a.frozen + a.earned;
  const beijingDay = t => new Date(t + ZONE).toISOString().slice(0,10);
  const beijingTime = t => new Date(t + ZONE).toISOString().slice(0,19).replace('T',' ');
  const nextDay = t => Math.floor((t + ZONE) / DAY + 1) * DAY - ZONE;
  const effectiveTime = (book, wall) => Math.max(book.lastEvent, wall + book.offset);
  const isBookId = str => typeof str === 'string' && /^(?:demo|lab|b_[a-zA-Z0-9_-]{4,64})$/.test(str);
  const eventId = seq => 'J' + String(seq).padStart(5,'0');
  const orderId = seq => 'HZ-' + String(seq).padStart(4,'0');
  const bad = (code, message) => { const e = new Error(message); e.domain = code; throw e; };
  function integer(n, min, max, label) {
    if (!Number.isSafeInteger(n) || n < min || n > max)
      bad('INVALID', label + '须为 ' + min + ' 至 ' + max + ' 的整数。');
    return n;
  }
  function validText(text, max) {
    return typeof text==='string' && text.length>0 && text.length<=max && text===text.trim() &&
      !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(text);
  }
  function safeText(input, max, label) {
    const text = typeof input === 'string' ? input.trim() : '';
    if (!validText(text,max))
      bad('INVALID', label + '须为 1 至 ' + max + ' 个字符，不能含控制字符。');
    return text;
  }
  const JPEG = 'data:image/jpeg;base64,';
  function validPhoto(photo) {
    if (photo == null) return true;
    if (typeof photo!=='string' || photo.length>100000 || !photo.startsWith(JPEG)) return false;
    const data=photo.slice(JPEG.length);
    if (data.length<16 || data.length%4!==0 || !data.startsWith('/9j/') || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return false;
    // 检查 JPEG 结束标记，无须在每次核账时解码整张图片。
    return atob(data.slice(-8)).endsWith('\xff\xd9');
  }
  function proof(c, now, label) {
    const note=safeText(c.note,160,label);
    const photo=c.photo===''?null:c.photo??null;
    if (!validPhoto(photo)) bad('INVALID','请上传有效的 JPEG 凭证，图片编码后不得超过 100000 个字符。');
    return {actor:c.actor,time:now,note,photo};
  }
  function makeBook(bookId, title, opening, wall) {
    if (!isBookId(bookId)) bad('INVALID','账本编号格式不正确。');
    return {
      schema: 2, legacyEvents: 0, id: bookId, title: safeText(title, 20, '账本名'), epoch: id(),
      opened: wall, lastEvent: wall, offset: 0, opening: integer(opening,1,MAX_DAY,'期初积分'),
      balances: {available: opening, frozen: 0, earned: 0}, limits: {single: PER_ORDER, daily: PER_DAY},
      orders: [], events: [], requests: []
    };
  }
  function usage(book, now) {
    const today = beijingDay(now);
    const used = book.orders.reduce((n, o) =>
      n + (beijingDay(o.created) === today && o.state !== 'refunded' ? o.amount : 0),0);
    const remaining = Math.max(0, book.limits.daily - used);
    return {today, used, remaining, maxNext: Math.min(book.limits.single, remaining, book.balances.available)};
  }
  // 三端共用同一份统计。退回是历史流量，已计入可用余额，不能再次相加。
  function points(book, now, quota=usage(book,now)) {
    const byState=Object.fromEntries(Object.keys(STATUS).map(state=>[state,0]));
    const counts={...byState};
    for (const {state,amount} of book.orders) {
      if (!own(byState,state)) continue; // 未知状态由独立流水审计报告。
      byState[state]+=amount;
      counts[state]++;
    }
    const {available,frozen}=book.balances;
    const pending=byState.accepted+byState.delivered+byState.disputed;
    return {byState,counts,pending,paid:byState.released,returned:byState.refunded,
      available,frozen,opening:book.opening,dayAvailable:Math.min(available,quota.remaining)};
  }
  // 余额、状态与凭证在同一个事务副本上写入。积分变动始终成对。
  function record(book, time, type, actor, order, to, note, transfer = null, extra = {}) {
    const before = {...book.balances}, lines = [], from = order ? order.state : null;
    if (transfer) {
      const [debit,credit] = transfer;
      for (const [account, delta] of [[debit,-order.amount],[credit,order.amount]]) {
        const old = book.balances[account], next = old + delta;
        if (!Number.isSafeInteger(next) || next < 0) bad('INTEGRITY','本次操作会使账户为负，已经拒绝。');
        book.balances[account] = next;
        lines.push({account,delta,before:old,after:next});
      }
    }
    if (order) { order.state = to; order.updated = time; }
    book.lastEvent = time;
    book.events.push({id:eventId(book.events.length+1), time, type, actor, orderId:order?.id ?? null,
      from, to, note, before, after:{...book.balances}, lines, ...extra});
  }
  function expire(book, now) {
    const due = book.orders.filter(o => o.state === 'waiting' && now >= o.deadline)
      .sort((a,b) => a.deadline - b.deadline);
    for (const o of due) {
      o.outcome = 'expire';
      record(book,now,'expire','system',o,'refunded','接单期限已过，未接单，原路全额退回。',['frozen','available']);
    }
    return due.map(o => o.id);
  }
  function checkRole(c, ...allowed) {
    if (!allowed.includes(c.actor)) bad('ROLE','该角色没有此操作权限。请检查模拟身份。');
  }
  function act(book, c, now) {
    switch (c.op) {
      case 'create': {
        checkRole(c,'requester');
        const title = safeText(c.title,48,'互助事项');
        const amount = integer(c.amount,1,MAX_DAY,'跑腿积分');
        const seconds = integer(c.timeoutSec,1,86400,'接单时限（秒）');
        const {remaining} = usage(book,now);
        if (amount > book.limits.single) bad('SINGLE_LIMIT','单笔最多 ' + book.limits.single + ' 积分，未冻结。');
        if (amount > remaining) bad('DAILY_LIMIT','今日剩余限额 ' + remaining + ' 积分，未冻结。');
        if (amount > book.balances.available) bad('INSUFFICIENT','甲同学的可用余额只有 ' + book.balances.available + ' 积分，未冻结。');
        const order = {id:orderId(book.orders.length+1),title,amount,created:now,deadline:now + seconds*1000,
          updated:now,state:null,acceptedAt:null,delivery:null,dispute:null,outcome:null,decision:null};
        book.orders.push(order);
        record(book,now,'hold',c.actor,order,'waiting','下单后立即冻结，等待乙同学接单。',['available','frozen'],
          {limits:{...book.limits},deadline:order.deadline,title});
        return {orderId:order.id,message:'已冻结 ' + amount + ' 积分，等待乙同学接单。'};
      }
      case 'limits': {
        checkRole(c,'operator');
        const single = integer(c.single,1,PER_ORDER,'单笔上限'), daily = integer(c.daily,1,MAX_DAY,'每日上限');
        if (single === book.limits.single && daily === book.limits.daily) bad('UNCHANGED','限额未改变。');
        const old = book.limits;
        book.limits = {single,daily};
        record(book,now,'limits',c.actor,null,null,'单笔 ' + old.single + ' → ' + single + '，每日 ' + old.daily + ' → ' + daily + '。',null,
          {previous:old, limits:{...book.limits}});
        return {message:'新限额已生效，在途订单保持原状。'};
      }
      case 'advance': {
        checkRole(c,'operator');
        const step = c.seconds === 'tomorrow' ? nextDay(now)-now : 1000 * integer(c.seconds,1,7*86400,'推进秒数');
        if (book.offset + step > 3660 * DAY) bad('INVALID','该账本的模拟时差已达上限，请新建空白账本。');
        book.offset += step;
        record(book,now+step,'advance',c.actor,null,null,'沙盒时钟前进 ' + (step/1000) + ' 秒。',null,{step});
        const expired = expire(book,now+step);
        return {expired, message: expired.length ? '已自动退回 ' + expired.length + ' 笔超时未接单积分。' : '时钟已推进，无待接单超时。'};
      }
      case 'accept': case 'deliver': case 'confirm': case 'dispute': case 'resolve': break;
      default: bad('INVALID','未知的操作。');
    }
    const order = book.orders.find(o => o.id === c.orderId);
    if (!order) bad('NOT_FOUND','找不到该互助单，请刷新账本。');
    if (order.state === 'released' || order.state === 'refunded')
      bad('CLOSED','该单' + STATUS[order.state] + '。已拦截重复操作，未新增积分流水。');
    if (order.state === 'disputed' && c.op !== 'resolve')
      bad('IN_REVIEW','该单已转人工，积分继续冻结。仅复核员可以裁决。');
    let message;
    switch (c.op) {
      case 'accept':
        checkRole(c,'helper');
        if (order.state !== 'waiting') bad('STATE','仅待接单可以接单。');
        order.acceptedAt = now;
        record(book,now,'accept',c.actor,order,'accepted','乙同学已接单，完成后需提交送达凭证，积分继续冻结。');
        message = '接单成功，请在完成任务后提交送达凭证。';
        break;
      case 'deliver': {
        checkRole(c,'helper');
        if (order.state !== 'accepted') bad('STATE','只有进行中的订单可以提交送达凭证。');
        order.delivery = proof(c,now,'送达说明');
        record(book,now,'deliver',c.actor,order,'delivered',order.delivery.note,null,{photo:order.delivery.photo});
        message = '已提交送达凭证，等待甲同学确认收到。';
        break;
      }
      case 'confirm':
        checkRole(c,'requester');
        if (order.state !== 'delivered') bad('STATE','乙同学尚未提交送达凭证，不能确认放款。');
        order.outcome = 'release';
        record(book,now,'release',c.actor,order,'released','甲同学确认收到，冻结积分转给乙同学。',['frozen','earned']);
        message = '已确认收到，' + order.amount + ' 积分已转给乙同学。';
        break;
      case 'dispute': {
        checkRole(c,'requester','helper');
        if (order.state !== 'accepted' && order.state !== 'delivered') bad('STATE','仅进行中或待确认的互助单可以发起争议。');
        order.dispute = proof(c,now,'争议原因');
        record(book,now,'dispute',c.actor,order,'disputed',order.dispute.note,null,{photo:order.dispute.photo});
        message = '争议已转人工。裁决完成前，积分保持冻结。';
        break;
      }
      case 'resolve': {
        checkRole(c,'reviewer');
        if (order.state !== 'disputed') bad('STATE','仅处于争议中的互助单可以人工裁决。');
        if (c.decision !== 'refund' && c.decision !== 'release') bad('INVALID','请选择退回或放款。');
        const note = safeText(c.note,160,'裁决依据');
        const refund = c.decision === 'refund';
        order.decision = {actor:c.actor,note,time:now,decision:c.decision};
        order.outcome = refund ? 'ruleRefund' : 'ruleRelease';
        record(book,now,order.outcome,c.actor,order,refund?'refunded':'released',note,
          ['frozen',refund?'available':'earned']);
        message = '裁决已记录。' + order.amount + ' 积分已' + (refund?'退回甲同学。':'转给乙同学。');
        break;
      }
    }
    return {orderId:order.id,message};
  }

  // 独立重放流水，不信任当前余额或订单状态。核对时也复算当时生效的限额。
  function audit(book) {
    const faults = [], fault = s => faults.push(s);
    const orders = new Map(book.orders.map(o => [o.id,o]));
    const states = new Map(), last = new Map(), perDay = new Map(), delivered = new Set();
    const balances = {available:book.opening,frozen:0,earned:0};
    let transfers = 0, lines = 0, prev = book.opened, offset = 0;
    let single = PER_ORDER, daily = PER_DAY;
    const routes = {
      hold: [null,'waiting','requester','available','frozen'],
      accept: ['waiting','accepted','helper'],
      deliver: ['accepted','delivered','helper'],
      release: ['delivered','released','requester','frozen','earned'],
      expire: ['waiting','refunded','system','frozen','available'],
      dispute: [['accepted','delivered'],'disputed','requester|helper'],
      ruleRefund: ['disputed','refunded','reviewer','frozen','available'],
      ruleRelease: ['disputed','released','reviewer','frozen','earned']
    };
    // 旧版从接单直接放款。仅兼容升级前的历史事件，不补造送达凭证。
    const legacyEvents = book.schema===1 ? book.events.length : book.legacyEvents;
    if (![1,2].includes(book.schema) || !Number.isSafeInteger(legacyEvents) || legacyEvents<0 ||
        legacyEvents>book.events.length) fault('账本版本或历史事件范围异常');
    if (!Number.isSafeInteger(book.opening) || book.opening<1 || book.opening>MAX_DAY) fault('期初数据异常');
    if (orders.size !== book.orders.length) fault('存在重复订单编号');
    for (const [index,e] of book.events.entries()) {
      const issue = msg => fault(e.id+' '+msg);
      if (e.id !== eventId(index+1) || !Number.isSafeInteger(e.time) || e.time<prev) issue('编号或时序不连续');
      prev = e.time;
      if (!equal(e.before,balances)) issue('期前余额与上笔不符');
      if (e.type === 'limits' || e.type === 'advance') {
        if (e.actor !== 'operator' || e.orderId !== null || e.from !== null || e.to !== null || e.lines.length!==0 || !equal(e.after,e.before)) issue('管理操作不应记账');
        if (e.type === 'limits') {
          if (e.previous.single !== single || e.previous.daily !== daily) issue('限额变更不连续');
          single = e.limits.single; daily = e.limits.daily;
          if (!Number.isSafeInteger(single) || single<1 || single>PER_ORDER || !Number.isSafeInteger(daily) || daily<1 || daily>MAX_DAY) issue('限额越界');
        } else {
          if (!Number.isSafeInteger(e.step) || e.step<=0 || e.step > DAY*7) issue('时钟增量无效');
          offset += e.step;
        }
        continue;
      }
      const o = orders.get(e.orderId);
      if (!o || !own(routes,e.type)) { issue('订单引用或事件类型无效'); continue; }
      const [rule,to,actors,src,dst] = routes[e.type];
      const legacy = index<legacyEvents;
      const from = legacy && e.type==='release' ? 'accepted' : rule;
      const allowed = Array.isArray(from) ? from.includes(e.from) : e.from===from;
      if (!allowed || e.to !== to || (states.get(o.id)??null) !== e.from || !actors.split('|').includes(e.actor) ||
          (legacy && e.type==='deliver')) issue('状态转换或操作人异常');
      states.set(o.id,to); last.set(o.id,e);
      const day = beijingDay(o.created);
      if (e.type === 'hold') {
        if (e.time!==o.created || e.deadline!==o.deadline || !Number.isSafeInteger(o.deadline) || o.deadline<=o.created ||
          o.deadline-o.created>DAY || e.title!==o.title || o.id!==orderId(states.size)) issue('冻结凭证与订单不符');
        const used = (perDay.get(day)??0)+o.amount;
        if (!Number.isSafeInteger(o.amount) || o.amount<1 || o.amount>single || used>daily || e.limits.single!==single || e.limits.daily!==daily) issue('冻结时超出限额');
        perDay.set(day,used);
      }
      if (e.type === 'accept' && (e.time!==o.acceptedAt || e.time>=o.deadline)) issue('接单已超过期限');
      if (e.type === 'expire' && e.time<o.deadline) issue('未到期提前退款');
      if (e.type === 'deliver' || e.type === 'dispute') {
        const receipt = e.type==='deliver' ? o.delivery : o.dispute;
        if (e.type==='deliver') delivered.add(o.id);
        if (!receipt || e.time!==receipt.time || e.actor!==receipt.actor || e.note!==receipt.note ||
            !validText(e.note,160) || e.photo!==receipt.photo || !validPhoto(e.photo)) issue(ACTION[e.type]+'凭证与订单不符');
      }
      if ((e.type==='ruleRefund'||e.type==='ruleRelease') && (e.time!==o.decision?.time || e.actor!==o.decision?.actor || e.note!==o.decision?.note ||
          o.decision?.decision!==(to==='refunded'?'refund':'release') || !e.note)) issue('裁决记录不符');
      if (to === 'refunded') perDay.set(day,(perDay.get(day)??0)-o.amount);
      if (src) {
        ++transfers;
        if (e.lines.length!==2) issue('缺少成对分录');
        for (const [i,key,delta] of [[0,src,-o.amount],[1,dst,o.amount]]) {
          const ln = e.lines[i];
          if (ln?.account!==key || ln?.delta!==delta || ln?.before!==balances[key] || ln?.after!==balances[key]+delta) issue('分录方向、变动或余额错误');
          balances[key] += delta;
          if (balances[key]<0) issue('账户出现负数');
        }
      } else if (e.lines.length) issue('非积分操作不应产生分录');
      lines += e.lines.length;
      if (!equal(e.after,balances) || sum(e.after)!==book.opening) issue('期末余额异常');
    }
    if (book.lastEvent!==prev || book.offset!==offset || single!==book.limits.single || daily!==book.limits.daily) fault('账本时钟或限额记录不连续');
    let outstanding=0, released=0, returned=0, holds=0;
    for (const o of book.orders) {
      const e = last.get(o.id);
      if (!e || o.state!==states.get(o.id) || o.updated!==e.time || o.outcome!==(ACTIVE.includes(o.state)?null:e.type)) fault(o.id+' 当前状态与记录不符');
      if ((o.state==='waiting'||o.outcome==='expire') !== (o.acceptedAt===null) ||
          Boolean(o.delivery) !== delivered.has(o.id) ||
          Boolean(o.dispute) !== (o.state==='disputed'||Boolean(o.decision)) ||
          Boolean(o.decision) !== ['ruleRefund','ruleRelease'].includes(o.outcome)) fault(o.id+' 业务信息缺失或冗余');
      if (ACTIVE.includes(o.state)) { outstanding+=o.amount; holds++; }
      if (o.state === 'released') released+=o.amount;
      if (o.state === 'refunded') returned+=o.amount;
    }
    if (!equal(balances,book.balances)) fault('流水重放后余额不符');
    if (outstanding!==book.balances.frozen || released!==book.balances.earned) fault('在途冻结或乙方收款不符');
    const total = sum(book.balances), difference = total - book.opening;
    if (difference) fault('积分总额不守恒');
    return {ok:!faults.length, faults, total, difference, holds, outstanding, released, returned, transfers, lines, checked:book.orders.length, replay:balances};
  }
  function example(wall) {
    const book = makeBook('demo','示例账本',100,wall-3600000);
    function at(minute, op, actor, fields) {
      return act(book,{op,actor,...fields},wall+minute*60000).orderId;
    }
    function order(minute,title,amount,timeoutSec=1800) {
      return at(minute,'create','requester',{title,amount,timeoutSec});
    }
    function accept(minute,orderId) { at(minute,'accept','helper',{orderId}); }
    function deliver(minute,orderId,note) { at(minute,'deliver','helper',{orderId,note}); }
    function confirm(minute,orderId) { at(minute,'confirm','requester',{orderId}); }
    const a = order(-56,'代取图书馆预约书',12);
    accept(-55,a); deliver(-51,a,'预约书已当面交给甲同学。'); confirm(-49,a);
    order(-45,'带一份食堂午餐',8,300);
    expire(book,wall-40*60000);
    const b = order(-36,'代领社团活动物料',16);
    accept(-34,b); deliver(-30,b,'活动物料已放到社团活动室门口。');
    at(-28,'dispute','requester',{orderId:b,note:'清单有两袋物料，实际只收到一袋，请核对交接记录。'});
    const c = order(-25,'送还羽毛球拍',6);
    accept(-24,c); deliver(-16,c,'羽毛球拍已交给体育馆前台，请凭借用登记取回。');
    const d = order(-12,'代取自习室打印资料',10);
    accept(-10,d);
    order(-3,'从驿站带回快递',14,1800);
    return book;
  }
  function fingerprint(c) { return JSON.stringify(Object.keys(c).sort().filter(k=>k!=='requestId').map(k=>[k,c[k]])); }
  function publicView(book, now, result) {
    const {requests,...snapshot} = book;
    const quota=usage(book,now);
    return {result, book:snapshot, now, usage:quota, points:points(book,now,quota), audit:audit(book)};
  }
  // 调用方保证在同一个 SQLite / IndexedDB 写事务内读取、运行、保存。
  function dispatch(original, key, command, wall=Date.now(), encodeFingerprint=s=>s) {
    let book = original, changed = false, result;
    if (!isBookId(key)) return {book:null,changed:false,view:{result:{ok:false,code:'INVALID',message:'账本编号无效。'}}};
    try {
      if (!book && key==='demo') {book=example(wall); changed=true;}
      if (!book && key==='lab') {book=makeBook('lab','练习账本',100,wall); changed=true;}
      if (command && own(command,'role') && !canAct(command.role,command.op,command.actor))
        bad('ROLE','当前端没有此操作权限。');
      if (command?.op==='new') {
        if (!key.startsWith('b_') || book) bad('EXISTS','已有相同编号的账本，请更换编号。');
        checkRole(command,'operator');
        book=makeBook(key,command.title,command.opening,wall);
        changed=true;
        result={ok:true,code:'CREATED',message:'已建立独立空白账本。'};
      }
      if (!book) bad('NOT_FOUND','没有此账本，请从列表中选择。');
      if (book.id!==key) bad('INTEGRITY','账本编号不一致。');
      const baseline = audit(book);
      if (!baseline.ok) bad('INTEGRITY','流水核查失败，已停止写入。' + baseline.faults[0]);
      if (book.schema===1) {
        book={...book,schema:2,legacyEvents:book.events.length};
        changed=true;
      }
      const originalNow = effectiveTime(book,wall);
      const expired = expire(book,originalNow);
      if (expired.length) changed=true;
      if (!result && !command) result={ok:true,code:'OK',expired,message:expired.length?'已自动退回超时订单。':''};
      if (!result) {
        const c=command;
        if (c.epoch!==book.epoch) bad('STALE','账本版本已变化，请核对最新状态后再操作。');
        if (typeof c.requestId!=='string' || !/^[a-zA-Z0-9_-]{1,96}$/.test(c.requestId)) bad('INVALID','缺少有效的操作编号。');
        const previous = book.requests.find(r=>r.id===c.requestId);
        if (previous) {
          if (previous.fingerprint!==encodeFingerprint(fingerprint(c))) bad('CONFLICT','同一操作编号不可用于不同请求。');
          result = {...previous.result,code:'REPLAY',replayed:true,message:'已处理过此请求，未再次执行。'};
        } else if (c.op==='reset') {
          checkRole(c,'operator');
          if (key!=='demo' || c.confirm!=='RESET_DEMO') bad('FORBIDDEN','仅示例账本允许确认后恢复。');
          if (c.version!==undefined && c.version!==book.events.length) bad('STALE','示例账本刚刚更新，请核对后再恢复。');
          book=example(wall); changed=true;
          result={ok:true,code:'RESET',message:'示例账本已恢复，其他账本不受影响。'};
        } else {
          const draft = copy(book);
          if (c.version!==undefined && c.version!==draft.events.length) bad('STALE','操作前账本已更新，请核对后再试。');
          const action=act(draft,c,originalNow);
          const check=audit(draft);
          if (!check.ok) bad('INTEGRITY','核对失败，本次操作已回滚。' + check.faults[0]);
          result={ok:true,code:'OK',...action,expired:expired.concat(action.expired??[])};
          draft.requests.push({id:c.requestId,fingerprint:encodeFingerprint(fingerprint(c)),result});
          book=draft; changed=true;
        }
      }
    } catch(e) {
      if (!e.domain) throw e;
      result={ok:false,code:e.domain,message:e.message};
    }
    const view=book ? publicView(book,effectiveTime(book,wall),result) : {result};
    return {book,changed,view};
  }
  function summary(book) {
    return {id:book.id,title:book.title,opened:book.opened,opening:book.opening,count:book.orders.length};
  }
  return Object.freeze({STATUS,ACTOR,ACCOUNT,ACTION,ACTIVE,PER_ORDER,PER_DAY,MAX_DAY,dispatch,audit,usage,points,
    beijingDay,beijingTime,nextDay,summary,isBookId,canAct});
});
