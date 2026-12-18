'use strict';
(() => {
  const root=$('#root'), modal=$('#modal'), toast=$('#flash');
  let view, busy=false, reading=0, clockStart=0, timer, modalInfo=null, pending=null, counter=0;
  let deferredBook=null;
  let requestedOrder=new URLSearchParams(location.search).get('order');
  const sync=('BroadcastChannel' in window)?new BroadcastChannel('tongzhou13:'+location.pathname):null;
  if (sync) sync.onmessage=({data})=>{ if (data===key) read(); };
  const queryBook=new URLSearchParams(location.search).get('book');
  function addressBook() {
    const hash=location.hash.slice(1);
    if (!hash) return E.isBookId(queryBook)?queryBook:'demo';
    return E.isBookId(hash)?hash:null; // #main 和其他页面锚点不代表账本。
  }
  let key=addressBook()||(E.isBookId(queryBook)?queryBook:'demo');
  const ui={
    page:admin&&new URLSearchParams(location.search).get('page')==='database'?'database':'desk',
    dbReport:null,dbBackup:null,disconnected:false,selected:null,filter:'all',sort:'created',index:0,query:'',ledgerId:'',ledgerPage:0,replay:false,feedback:null,
    now:()=>view.now+Math.round(performance.now()-clockStart)
  };
  function flash(text,error=false) {
    if (!text) return;
    clearTimeout(timer);toast.className=error?'visible failure':'visible';
    toast.innerHTML=icon(error?'warning':'checked',18)+`<span>${escapeText(text)}</span>`;
    timer=setTimeout(()=>{toast.className='';},error?5600:3200);
  }
  function clockUpdate() {
    if (!view) return;
    const time=ui.now();
    const el=$('[data-live-clock]');
    if (el) el.textContent=E.beijingTime(time);
    const count=$('[data-countdown]');
    if (count) count.textContent=secText((Number(count.dataset.countdown)-time)/1000);
  }
  function render() {
    root.innerHTML=screen(view,ui);
    const current=$('.filters .current');
    if(current) current.parentElement.scrollLeft=Math.max(0,current.offsetLeft-current.parentElement.offsetLeft-20);
    clockUpdate();
  }
  function showOrder(orderId) {
    ui.page='desk';ui.query='';ui.filter='all';ui.index=0;ui.selected=orderId;
    if (!orderId) return;
    const sorted=[...view.book.orders].sort((a,b)=>ui.sort==='updated'?b.updated-a.updated||b.created-a.created:b.created-a.created);
    ui.index=Math.max(0,Math.floor(sorted.findIndex(o=>o.id===orderId)/8));
  }
  function detailOnMobile() {
    if (matchMedia('(max-width: 880px)').matches) $('#detail')?.scrollIntoView({block:'start'});
  }
  // 只更新新单草稿的数字，保留已填事项、积分、时限和光标。确认放款、裁决等
  // 针对已有订单的操作始终使用打开弹窗时的版本，由引擎拒绝过期操作。
  function refreshDraft() {
    if (!view || !modal.open || !['create','again'].includes(modalInfo?.action)) return;
    if (modalInfo.epoch!==view.book.epoch) {
      $('#quota-preview').textContent='当前账本已重置';
      $('#forecast').textContent='旧草稿不能提交。请保存填写内容后重新打开下单窗口。';
      return;
    }
    // 上次提交的响应可能丢失。保留原版本和请求编号，重试时才能识别同一笔。
    if (!pending) modalInfo.version=view.book.events.length;
    if (modalInfo.quotaError && $('#modal .form-error').textContent===modalInfo.quotaError) formError('');
    $('#quota-preview').innerHTML=quotaPreview(view);
    $('#forecast').innerHTML=forecast(view,$('#modal [name=amount]').value);
  }
  function adopt(next,reset=false) {
    const updated=reset||ui.disconnected||!view||next.stamp!==view.stamp||next.book.epoch!==view.book.epoch||next.book.events.length!==view.book.events.length||
      next.usage.today!==view.usage.today||next.audit.ok!==view.audit.ok;
    if (view?.storage?.instance!==next.storage?.instance) {ui.dbReport=null;ui.dbBackup=null;}
    ui.disconnected=false;view=next;clockStart=performance.now();
    if (updated) {
      const focus=document.activeElement;
      const searchFocus=focus?.id==='query';
      const selection=searchFocus?[focus.selectionStart,focus.selectionEnd]:null;
      const form=$('#limits-form');
      const draft=!reset&&form?.dataset.edited?new FormData(form):null;
      render();
      refreshDraft();
      if (selection && $('#query')) {$('#query').focus({preventScroll:true});$('#query').setSelectionRange(...selection);}
      if (draft && $('#limits-form')) {
        const f=$('#limits-form');f.dataset.edited='1';
        for (const [k,v] of draft) f.elements[k].value=v;
      }
    }
    clockUpdate();
  }
  function networkError() {
    ui.disconnected=true;
    const badge=$('#storage-state');
    if(badge){badge.classList.add('failed');badge.textContent='存储不可用';}
    const text=Store.local?'无法读写当前浏览器的本地账本。请允许此页面使用浏览器存储，或通过启动脚本使用本机服务。':
      '无法读取数据库。请确认启动窗口仍在运行，或运行 node database-tools.cjs check 检查文件。';
    const conn=$('#connection');
    if (conn) {
      conn.hidden=false;
      conn.innerHTML=`<div class="alert error">${icon('warning',18)}<span>${text}</span><button class="textbtn" data-action="retry">重试</button></div>`;
    } else {
      root.innerHTML=`<main class="startup"><h1>账本暂不可用</h1><p>${text}</p><button class="btn primary" data-action="retry">重新连接</button></main>`;
    }
    if (modal.open) formError('保存结果暂未确认。恢复连接后按原内容重试，系统会核查操作编号。');
  }
  async function read(force=false) {
    if (busy||reading) return;
    const request=++counter;
    reading=request;
    try {
      const next=await Store.run(key,null,!force&&!ui.disconnected&&view?.book.id===key?view.stamp:'');
      if (request!==counter || busy) return;
      if (next.unchanged&&view) {
        view.now=next.now;clockStart=performance.now();clockUpdate();return;
      }
      if (!next.book) {
        if(next.result.code==='OLD'){
          view=null;root.innerHTML='<main class="startup"><h1>请启动数据库版服务</h1><p>'+escapeText(next.result.message)+'</p><button class="btn primary" data-action="retry">重试</button></main>';return;
        }
        root.innerHTML=`<main class="startup"><h1>没有找到这个账本</h1><p>${escapeText(next.result.message)}</p><button class="btn primary" data-action="switch" data-id="demo">打开示例账本</button></main>`;
        view=null; return;
      }
      const old=view?.book.epoch===next.book.epoch?view.book.events.length:next.book.events.length;
      const count=next.book.events.slice(old).filter(e=>e.type==='expire').length;
      if (count) flash(`${count} 笔订单超时未接单，已自动全额退回。`);
      const conn=$('#connection');
      if (conn) conn.hidden=true;
      const incoming=next.book.events.slice(old);
      const follow=incoming.findLast(e=>(helper&&e.type==='hold')||(requester&&e.type==='deliver')||(admin&&e.type==='dispute'));
      if (requestedOrder && next.book.orders.some(o=>o.id===requestedOrder)) {
        view=next;showOrder(requestedOrder);force=true;
      } else if(follow && ui.page==='desk'&&!ui.query&&ui.filter==='all'&&!modal.open) {
        view=next;showOrder(follow.orderId);force=true;ui.feedback=null;
      }
      requestedOrder=null;
      adopt(next,force);
    } catch { if (request===counter) networkError(); }
    finally {if (reading===request) reading=0;}
  }
  function resetUi() {
    Object.assign(ui,{query:'',selected:null,page:'desk',index:0,filter:'all',ledgerId:'',ledgerPage:0,feedback:null,replay:false});
  }
  function remember(book) {
    key=book;requestedOrder=null;
    try { history.replaceState(null,'','#'+book); } catch { location.hash=book; }
  }
  async function switchBook(next) {
    if (!E.isBookId(next)) return;
    if (busy) { deferredBook=next;return; }
    close();resetUi();pending=null;clearTimeout(timer);toast.className='';
    if (reading) {counter++;reading=0;}
    remember(next);view=null;root.innerHTML='<main class="startup">正在读取本地账本…</main>';
    await read(true);
    window.scrollTo(0,0);
  }
  window.addEventListener('hashchange',()=>{
    const next=addressBook();
    if (!next) return;
    if (busy) {deferredBook=next;return;}
    if (next!==key||!view) switchBook(next);
  });
  function formError(message) {
    const target=modal.open?$('#modal .form-error'):$('#limits-form .form-error');
    if (target) {target.textContent=message;return;}
    flash(message,true);
  }
  function close() { modal.close(); modalInfo=null;modal.innerHTML=''; }
  function fillDialog(body,data) {
    modalInfo=data;modal.innerHTML=body;
    if (!modal.open) modal.showModal();
    modal.scrollTop=0;
    refreshDraft();
  }
  async function show(action,id) {
    if (!view) return;
    if (action==='windows') {fillDialog(otherWindows(view,ui),{action});return;}
    if (action==='books') {
      const origin=view.book.epoch;
      try {
        const choices=await Store.books();
        if (origin===view?.book.epoch) fillDialog(bookList(choices,view.book),{action});
      } catch {if(origin===view?.book.epoch)networkError();}
      return;
    }
    const order=view.book.orders.find(o=>o.id===id);
    const body=popup(action,view,order,ui.now());
    if (body) fillDialog(body,{action,order,version:view.book.events.length,epoch:view.book.epoch});
  }
  async function command(data,source='',newKey=null) {
    if (busy || !view) return;
    const addressed=addressBook();
    if (addressed && addressed!==key) return switchBook(addressed);
    const context=modal.open?modalInfo:null;
    const target=newKey||key;
    if (!E.canAct(role,data.op,data.actor)) return formError('当前端不能执行此操作。');
    if (data.op==='create' && context?.epoch!==view.book.epoch) return formError('账本已重置，请重新打开下单窗口。');
    const payload={...data,role,epoch:context?.epoch??view.book.epoch,version:context?.version??view.book.events.length};
    const fingerprint=JSON.stringify([target,payload]);
    if (pending?.fingerprint!==fingerprint) pending={fingerprint,requestId:crypto.randomUUID()};
    const req={...payload,requestId:pending.requestId};
    const submitter=modal.open?$('#modal [type=submit]'):null;
    if (submitter) submitter.disabled=true;
    if (modal.open) $('#modal .form-error')?.replaceChildren();
    busy=true;counter++;
    try {
      const next=await Store.run(target,req);
      pending=null;
      if (next?.result?.ok) sync?.postMessage(target);
      if (deferredBook) return;
      const {result:r}=next;
      if (newKey&&!r.ok) {formError(r.message);return;}
      if (!next.book) {formError(r.message);return;}
      const expected=(source==='repeat'&&r.code==='CLOSED')||(source==='check-lock'&&r.code==='IN_REVIEW');
      if (expected) {
        ui.feedback={id:data.orderId,text:r.message};
        adopt(next,true);return;
      }
      if (!r.ok) {
        if (data.op==='create' && r.code==='STALE') {
          // 若到期退款等操作先于本次提交生效，保留表单，明确要求重新提交。
          adopt(next,true);
          if (context.epoch===next.book.epoch) formError('账本刚刚更新，本次未下单。请核对最新余额和限额后再次提交。');
          return;
        }
        const stale=['STALE','CLOSED','IN_REVIEW','NOT_FOUND'].includes(r.code);
        if (stale) close();
        adopt(next,stale);
        if (data.op==='create' && ['SINGLE_LIMIT','DAILY_LIMIT','INSUFFICIENT'].includes(r.code)) context.quotaError=r.message;
        if (stale) flash(r.message,true); else formError(r.message);
        return;
      }
      close();
      if (newKey||data.op==='reset') {remember(target);resetUi();}
      ui.feedback=null;
      view=next;
      if (data.op==='create') showOrder(r.orderId);
      if (r.orderId && ui.page==='desk') {
        if (ui.filter!=='all'&&ui.filter!==next.book.orders.find(o=>o.id===r.orderId)?.state) ui.filter='all';
        ui.selected=r.orderId;
      }
      if (source==='timeout') showOrder(context?.order?.id);
      adopt(next,true);
      flash(r.message);
      if (r.orderId||source==='timeout') detailOnMobile();
    } catch {networkError();}
    finally {
      busy=false;if (submitter) submitter.disabled=false;
      if (deferredBook) {
        const requested=deferredBook;deferredBook=null;
        await switchBook(requested);
        flash('已离开原账本。刚才的操作仅发往原账本，请返回核对结果。');
      }
    }
  }
  function downloadFile(data,type,name) {
    const url=URL.createObjectURL(new Blob([data],{type}));
    const a=document.createElement('a');
    a.href=url;a.download=name;document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  async function databaseAction(action,file) {
    if (!admin||busy||ui.page!=='database'||!view) return;
    if (action==='import'&&!file) return;
    busy=true;counter++;
    const state=$('.db-status');
    if (state) state.textContent='处理中，请稍候…';
    for(const b of $$('button[data-action^="db-"]')) b.disabled=true;
    let target,notice;
    try {
      if (action==='export') {
        const current=await Store.run(key);
        if(!current.book||!current.audit.ok) throw new Error('账本无法读取或未通过核对，未导出。');
        adopt(current);
        const data=JSON.stringify({format:'tongzhou.book.v1',book:current.book});
        downloadFile(data,'application/json',`同舟_${key}_${current.usage.today}.tongzhou.json`);
        return flash('已生成当前账本文件。文件包含凭证，请妥善保管。');
      }
      let data;
      if(action==='import') {
        if(file.size>32*1024*1024-1024) throw new Error('单本文件应小于 32 MB。大账本请使用 SQLite 整库备份。');
        try {data=JSON.parse(await file.text());}
        catch {throw new Error('无法读取 JSON，请选择从同舟管理端导出的账本文件。');}
      }
      const r=await Store.database(action,data);
      if(action==='import') {
        target=r.id;
        notice=r.already?'已打开之前导入的账本，未重复创建。':'已导入并切换到新账本，原账本未更改。';
        sync?.postMessage(target);
      } else {
        ui.dbReport=r;
        if(action==='backup') ui.dbBackup=r;
        render();
        flash(action==='backup'?'所有账本已备份并核查通过。':'SQLite 文件、外键与各账本流水核查通过。');
      }
    } catch(err) {
      if(action==='check') ui.dbReport=null;
      const message=err.name==='TimeoutError'?'请求超时，请先检查本机服务及备份目录。':err.message;
      if(!Store.local&&action!=='import'&&action!=='export') render();
      flash(message||'操作未完成，请检查数据库。',true);
    } finally {
      busy=false;
      if (state) state.textContent='';
      for(const b of $$('button[data-action^="db-"]')) b.disabled=false;
      if(deferredBook) {
        const requested=deferredBook;deferredBook=null;
        await switchBook(requested);
      } else if(target) {
        await switchBook(target);
        if(view?.book.id===target) flash(notice);
      } else if(!Store.local) await read();
    }
  }
  function csv(view,orderId='') {
    const esc=value=>{
      let s=String(value??'');
      if (typeof value==='string'&&/^[\s\uFEFF]*[=+\-@＝＋－＠]/u.test(s)) s="'"+s;
      return '"'+s.replaceAll('"','""')+'"';
    };
    const rows=[['虚拟账本','期初积分','凭证号','北京时间','互助单号','事项','动作','角色','前状态','后状态','账户','变动前','积分变动','变动后','全账甲可用','全账冻结','全账乙收款','全账合计','说明']];
    for (const e of view.book.events) {
      if (!e.lines.length || (orderId&&e.orderId!==orderId)) continue;
      const order=view.book.orders.find(o=>o.id===e.orderId);
      for (const line of e.lines) {
        const {available,frozen,earned}=e.after;
        rows.push([view.book.title,view.book.opening,e.id,E.beijingTime(e.time),e.orderId,order.title,E.ACTION[e.type],
          E.ACTOR[e.actor],E.STATUS[e.from]||'新建',E.STATUS[e.to],E.ACCOUNT[line.account],line.before,line.delta,line.after,
          available,frozen,earned,available+frozen+earned,e.note]);
      }
    }
    const data='\ufeff'+rows.map(row=>row.map(esc).join(',')).join('\r\n')+'\r\n';
    downloadFile(data,'text/csv;charset=utf-8',`同舟_${orderId||'全账'}_积分流水_${view.usage.today}.csv`);
    flash(`已生成 ${rows.length-1} 条积分分录。`);
  }
  function int(value,label) {
    if (!/^[1-9]\d*$/.test(value)||!Number.isSafeInteger(Number(value))) throw new Error(label+'须为正整数。');
    return Number(value);
  }
  async function selectPhoto(input) {
    const ctx=modalInfo, image=$('#preview img'), preview=$('#preview'), submitter=$('#modal [type=submit]');
    if (!ctx||!preview) return;
    const file=input.files[0];
    const token=ctx.upload=Symbol();
    ctx.photo=null;ctx.processing=!!file;submitter.disabled=!!file;
    preview.hidden=true;image.removeAttribute('src');formError('');
    if (!file) return;
    let bitmap;
    try {
      if (!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>10*1024*1024)
        throw new Error('请选择 10 MB 以内的 JPG、PNG 或 WebP 图片。');
      try { bitmap=await createImageBitmap(file); }
      catch { throw new Error('无法读取图片，请重新选择。'); }
      if (ctx!==modalInfo||ctx.upload!==token) return;
      const canvas=document.createElement('canvas'), g=canvas.getContext('2d');
      for (const maxSize of [960,720,540,400,300,220]) {
        const ratio=Math.min(1,maxSize/Math.max(bitmap.width,bitmap.height));
        canvas.width=Math.max(1,Math.round(bitmap.width*ratio));
        canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
        g.fillStyle='#fff';g.fillRect(0,0,canvas.width,canvas.height);
        g.drawImage(bitmap,0,0,canvas.width,canvas.height);
        const data=canvas.toDataURL('image/jpeg',.8);
        if (data.length<=100000 && data.startsWith('data:image/jpeg;base64,')) {
          ctx.photo=data;image.src=data;preview.hidden=false;return;
        }
      }
      throw new Error('图片过大，请换一张更小的图片。');
    } catch(err) {
      if(ctx===modalInfo&&ctx.upload===token){input.value='';formError(err.message);}
    } finally {
      bitmap?.close();
      if(ctx===modalInfo&&ctx.upload===token){ctx.processing=false;submitter.disabled=false;}
    }
  }
  function submit(form) {
    if (modalInfo?.processing) throw new Error('请等待照片处理完成。');
    const f=Object.fromEntries(new FormData(form));
    const order=modalInfo?.order;
    const action=form.dataset.actionForm;
    const required=(s,label)=>{if(!s?.trim())throw new Error('请填写'+label+'。');return s.trim();};
    if (form.id==='limits-form') return command({op:'limits',actor:'operator',single:int(f.single,'单笔上限'),daily:int(f.daily,'每日上限')});
    switch(action) {
      case 'newbook': {
        if (!modalInfo.newKey) modalInfo.newKey='b_'+crypto.randomUUID();
        return command({op:'new',actor:'operator',title:required(f.title,'账本名称'),opening:int(f.opening,'期初积分')},action,modalInfo.newKey);
      }
      case 'create':case 'again':return command({op:'create',actor:'requester',title:required(f.title,'互助事项'),amount:int(f.amount,'跑腿积分'),timeoutSec:int(f.timeoutSec==='custom'?f.custom:f.timeoutSec,'接单时限')},action);
      case 'confirm': return command({op:'confirm',actor:'requester',orderId:order.id},action);
      case 'deliver':case 'dispute':
        return command({op:action,actor:role,orderId:order.id,
          note:required(f.note,action==='deliver'?'送达说明':'争议原因').replace(/[\r\n\t]+/g,' '),photo:modalInfo.photo||null},action);
      case 'resolve':
        if (!f.decision) throw new Error('请选择处理结论。');
        return command({op:'resolve',actor:'reviewer',orderId:order.id,note:required(f.note,'裁决依据').replace(/[\r\n\t]+/g,' '),decision:f.decision},action);
      case 'timeout': return command({op:'advance',actor:'operator',seconds:Math.max(1,Math.ceil((order.deadline-ui.now())/1000))},action);
      case 'clock':return command({op:'advance',actor:'operator',seconds:f.seconds==='tomorrow'?f.seconds:int(f.seconds==='custom'?f.custom:f.seconds,'推进秒数')},action);
      case 'reset':return command({op:'reset',actor:'operator',confirm:'RESET_DEMO'},action);
    }
  }
  document.addEventListener('submit',e=>{
    e.preventDefault();
    try {submit(e.target);} catch(err){formError(err.message);}
  });
  document.addEventListener('click',async event=>{
    if (event.target.closest('.skip')) {
      event.preventDefault();
      const main=$('#main'); if(main){main.tabIndex=-1;main.focus();}
      return;
    }
    const openLink=event.target.closest('[data-window]');
    if (openLink && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      const win=window.open(openLink.href,'_blank','popup,width=960,height=880,resizable=yes,scrollbars=yes');
      if(win) {win.opener=null;event.preventDefault();close();}
      return;
    }
    if (busy&&event.target.closest('a:not([download])')) { event.preventDefault();return; }
    const button=event.target.closest('[data-action]');
    if (!button||busy) return;
    const {action,id}=button.dataset;
    switch(action) {
      case 'close':return close();
      case 'remove-photo':$('#photo').value='';return selectPhoto($('#photo'));
      case 'switch':return switchBook(id);
      case 'retry':return read(true);
      case 'db-export':case 'db-backup':case 'db-check':return databaseAction(action.slice(3));
      case 'db-import':if(admin&&!Store.local) $('#import-file')?.click();return;
      case 'nav':
        if (!(admin?['desk','rules','ledger','database']:['desk','wallet']).includes(id)) return;
        ui.page=id;ui.feedback=null;
        if (id==='ledger') {ui.ledgerId='';ui.ledgerPage=0;ui.replay=false;}
        break;
      case 'sort':ui.sort=ui.sort==='updated'?'created':'updated';ui.index=0;break;
      case 'filter':
        if (button.closest('.metrics, .page-actions')) ui.query='';
        ui.filter=id;ui.index=0;ui.feedback=null;break;
      case 'clear':ui.filter='all';ui.query='';ui.index=0;break;
      case 'select':ui.selected=id;ui.feedback=null;render();detailOnMobile();return;
      case 'next':ui.index++;break;
      case 'prev':ui.index--;break;
      case 'ledger-next':ui.ledgerPage++;break;
      case 'ledger-prev':ui.ledgerPage--;break;
      case 'accept':return command({op:'accept',actor:'helper',orderId:id},action);
      case 'repeat':case 'check-lock':return command({op:'confirm',actor:'requester',orderId:id},action);
      case 'go-order':showOrder(id);render();detailOnMobile();return;
      case 'order-ledger':if(!admin)return;ui.page='ledger';ui.ledgerId=id;ui.replay=true;ui.ledgerPage=0;break;
      case 'replay':case 'pairs':ui.replay=action==='replay';ui.ledgerPage=0;break;
      case 'export':if(!admin)return;return csv(view,ui.ledgerId);
      case 'list-top':return $('.orders').scrollIntoView({block:'start'});
      default:return show(action,id);
    }
    render();
    if (['nav','order-ledger'].includes(action)) window.scrollTo(0,0);
  });
  document.addEventListener('input',e=>{
    const el=e.target;
    if (el.id==='query'&&!e.isComposing) {
      const sel=el.selectionStart;
      ui.query=el.value;ui.index=0;ui.feedback=null;render();
      $('#query').focus({preventScroll:true});$('#query').setSelectionRange(sel,sel);
    }
    if (el.closest('#limits-form')) el.form.dataset.edited='1';
    el.closest('form')?.querySelector('.form-error')?.replaceChildren();
    if (el.name==='amount') refreshDraft();
  });
  document.addEventListener('change',e=>{
    const el=e.target;
    if (el.id==='import-file') {
      const file=el.files[0];el.value='';
      return databaseAction('import',file);
    }
    if (el.id==='photo') return selectPhoto(el);
    if (el.id==='ledger-order') {ui.ledgerId=el.value;ui.ledgerPage=0;render();}
    if (['seconds','timeoutSec'].includes(el.name)) $('#custom-seconds').hidden=el.value!=='custom';
  });
  document.addEventListener('visibilitychange',()=>{if (document.visibilityState==='visible') read();});
  window.addEventListener('focus',()=>read());
  modal.addEventListener('cancel',e=>{if(busy)e.preventDefault();else modalInfo=null;});
  setInterval(clockUpdate,500);
  setInterval(()=>{if(view&&document.visibilityState==='visible')read();},1400);
  read(true);
})();
