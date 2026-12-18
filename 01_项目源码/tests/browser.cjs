'use strict';
// 可选界面回归，使用本机已有 Playwright 和浏览器。启动和业务自测无需此依赖。
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const {createHash}=require('node:crypto');
const {createService,start}=require('../server.cjs');
const args=process.argv.slice(2);
const arg=(name,fallback)=>args.includes(name)?args[args.indexOf(name)+1]:fallback;
const mode=arg('--mode','service'), channel=arg('--channel','msedge');
const out=path.resolve(arg('--out',path.join(__dirname,'浏览器结果-'+Date.now())));
const capture=args.includes('--capture');
assert.ok(['service','file'].includes(mode));
assert.ok(['msedge','chrome'].includes(channel));
fs.mkdirSync(out,{recursive:true});
const temp=fs.mkdtempSync(path.join(out,'本机浏览器-'));
process.env.TEMP=temp;process.env.TMP=temp;
const html=path.resolve(__dirname,'../index.html');
const report={
  start:new Date().toISOString(),mode,channel,
  sha256:createHash('sha256').update(fs.readFileSync(html)).digest('hex'),
  checks:[],externalRequests:[],pageErrors:[],expectedBusinessConflicts:0,screens:[],downloads:[]
};
const reportFile=path.join(out,'浏览器实测.json');
function save() {fs.writeFileSync(reportFile,JSON.stringify(report,null,2));}
function ok(name,values) {report.checks.push({name,values});console.log(name,JSON.stringify(values));save();}
function pause(t) {return new Promise(r=>setTimeout(r,t));}
let p,service,browser;
async function main() {
  let url=pathToFileURL(html).href;
  if(mode==='service') {service=createService(temp);url=await start(service,0);}
  browser=await chromium.launch({channel,headless:true,downloadsPath:temp});
  report.version=browser.version();
  const context=await browser.newContext({
    viewport:{width:1440,height:960},deviceScaleFactor:capture?1.5:1,offline:mode==='file',
    acceptDownloads:true,locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'
  });
  await context.route('**/*',route=>{
    const dest=new URL(route.request().url());
    if (['file:','data:','blob:'].includes(dest.protocol) || (mode==='service' && dest.origin===new URL(url).origin)) return route.continue();
    report.externalRequests.push(dest.origin);return route.abort();
  });
  // 三个独立页面通过「多窗演示」打开。在两个运行模式中复验相同流程。
  context.setDefaultTimeout(7500);
  const watch=page=>{
    page.setDefaultTimeout(7500);
    page.on('pageerror',error=>{report.pageErrors.push(error.message);console.error(error.message);});
    page.on('response',res=>{
      if(res.status()===409) report.expectedBusinessConflicts++;
      else if(res.status()>=400&&!res.url().includes('b_missing')) report.pageErrors.push('HTTP '+res.status());
    });
  };
  context.on('page',watch);
  const act=(page,name)=>page.locator('[data-action="'+name+'"]').first().click();
  const nav=(page,id)=>page.locator('[data-action=nav][data-id="'+id+'"]').first().click();
  const field=(page,name,value)=>page.locator('#modal [name="'+name+'"]').fill(String(value));
  const state=(page,label)=>page.locator('#detail .status').filter({hasText:label}).waitFor();
  const submit=async(page,valid=true)=>{
    await page.locator('#modal [type=submit]').click();
    if(valid) await page.locator('#modal').waitFor({state:'hidden'});
  };
  const snap=async(page,name)=>{
    if(!capture)return;
    await page.waitForFunction(()=>!document.querySelector('#flash').classList.contains('visible'));
    await pause(180);
    await page.evaluate(()=>window.scrollTo(0,0));
    const info=await page.evaluate(()=>({vw:innerWidth,vh:innerHeight,w:document.body.scrollWidth,h:document.body.scrollHeight}));
    assert.equal(info.vw,info.w);
    const data=await page.screenshot({path:path.join(out,name+'.png'),fullPage:true});
    report.screens.push({name,info,sha256:createHash('sha256').update(data).digest('hex')});save();
  };
  const no=async(page,actions)=>{
    for(const name of actions) assert.equal(await page.locator('[data-action="'+name+'"]').count(),0,name+' 不应出现在此端');
  };
  const balances=async(a,f,e)=>{
    await admin.waitForFunction(expected=>Array.from(document.querySelectorAll('[data-balance]')).map(el=>el.textContent).join()===expected,[a,f,e].join());
    await requester.locator('[data-balance=available]').filter({hasText:new RegExp('^'+a+'$')}).waitFor();
    await helper.locator('[data-balance=earned]').filter({hasText:new RegExp('^'+e+'$')}).waitFor();
  };
  const quota=async(remaining,dayAvailable,single,maxNext)=>{
    const expected=[remaining,dayAvailable,single,maxNext];
    await requester.waitForFunction(values=>Array.from(document.querySelectorAll('[data-quota]'),item=>Number(item.textContent.replaceAll(',',''))).join()===values.join(),expected);
  };
  const components=async(waiting,accepted,delivered,disputed)=>{
    for(const [tab,values] of [[helper,[accepted,delivered,disputed]],[admin,[waiting,accepted,delivered,disputed]]]){
      await tab.waitForFunction(vals=>Array.from(document.querySelectorAll('[data-portion]'),el=>Number(el.textContent.replaceAll(',',''))).join()===vals.join(),values);
    }
    const pending=accepted+delivered+disputed;
    assert.equal(parseInt(await helper.locator('[data-stat=pending]').textContent()),pending);
    assert.equal(parseInt(await requester.locator('[data-stat=active]').textContent()),waiting+pending);
  };
  const openRole=async id=>{
    await act(requester,'windows');
    const ready=context.waitForEvent('page');
    await requester.locator('[data-window='+id+']').click();
    const page=await ready;
    await page.setViewportSize({width:1440,height:900});
    await page.locator('body[data-role='+id+'] .orders').waitFor();
    assert.equal(new URL(page.url()).hash,new URL(requester.url()).hash);
    return page;
  };
  const requester=p=await context.newPage();
  await requester.goto(url);
  await requester.locator('.orders').waitFor();
  assert.equal(await requester.locator('.order-row').count(),6);
  await act(requester,'newbook');await field(requester,'title','校园互助演示');await field(requester,'opening',100);await submit(requester);
  const helper=await openRole('helper'),admin=await openRole('admin');
  const pages=[requester,helper,admin];
  await balances(100,0,0);
  await no(helper,['create','newbook','confirm','clock','resolve']);
  await no(admin,['create','accept','confirm','deliver','dispute']);
  await no(requester,['accept','deliver','resolve','clock']);
  ok('多窗演示打开三端，同一账本，操作入口按角色分开',true);
  const create=async(title,amount,timeout='900',valid=true)=>{
    await act(requester,'create');await field(requester,'title',title);await field(requester,'amount',amount);
    const custom=!['15','60','300','900','1800','3600','86400'].includes(timeout);
    await requester.locator('select[name=timeoutSec]').selectOption(custom?'custom':timeout);
    if(custom)await field(requester,'custom',timeout);
    await submit(requester,valid);
    if(valid && timeout!=='1') {
      for(const page of pages) await page.locator('.order-row').filter({hasText:title}).waitFor();
      await state(requester,'待接单');
    }
  };
  const choose=async(page,id)=>page.locator('.order-row[data-id="HZ-000'+id+'"]').click();
  const accept=async id=>{
    await choose(helper,id);await act(helper,'accept');
    await state(requester,'进行中');await state(helper,'进行中');await no(requester,['confirm']);await no(helper,['confirm','accept']);
  };
  const deliver=async(note,photo=false)=>{
    await act(helper,'deliver');
    await submit(helper,false);await helper.locator('#modal .form-error').filter({hasText:'送达说明'}).waitFor();
    await field(helper,'note',note);
    if(photo) {
      const proof=await helper.locator('.order-summary').screenshot();
      await helper.locator('#photo').setInputFiles({name:'模拟交接.png',mimeType:'image/png',buffer:proof});
      await helper.locator('#preview img').waitFor();
    }
    await submit(helper);await state(requester,'待确认');
    assert.ok((await requester.locator('.proof').innerText()).includes(note));
    await no(helper,['deliver','confirm']);
    if(photo){
      await requester.locator('.proof summary').click();
      await requester.waitForFunction(()=>document.querySelector('.proof img')?.naturalWidth>0);
      await requester.locator('.proof summary').click();
    }
  };
  const dispute=async(page,note,photo=false)=>{
    await act(page,'dispute');
    assert.equal(await page.locator('#modal [name=actor]').count(),0);
    await field(page,'note',note);
    if(photo){
      const shot=await page.locator('.order-summary').screenshot();
      await page.locator('#photo').setInputFiles({name:'核查.png',mimeType:'image/png',buffer:shot});
      await page.locator('#preview img').waitFor();
    }
    await submit(page);
    for(const tab of pages)await state(tab,'争议中');
    await no(helper,['resolve','confirm']);await no(requester,['resolve','confirm']);
  };
  const resolve=async(decision,note)=>{
    await act(admin,'resolve');await admin.locator('input[value='+decision+']').check();
    await field(admin,'note',note);await submit(admin);
    for(const page of pages)await state(page,decision==='release'?'已放款':'已退回');
  };
  await create('代借实验室护目镜',9,'60');await balances(91,9,0);
  await act(admin,'timeout');await submit(admin);
  await balances(100,0,0);for(const page of pages)await state(page,'已退回');
  ok('管理端模拟超时，三端同步全额退回',[100,0,0]);
  await create('代取一份食堂套餐',12);await balances(88,12,0);
  await components(12,0,0,0);await quota(68,68,50,50);
  await snap(requester,'01_发单端下单冻结');
  await accept(2);await balances(88,12,0);
  await components(0,12,0,0);
  await helper.locator('#query').fill('不存在的任务');
  await helper.locator('.value[data-id=pending]').click();
  assert.equal(await helper.locator('#query').inputValue(),'');
  assert.equal(await helper.locator('.order-row').count(),1);
  await helper.locator('.filter[data-id=all]').click();
  await snap(helper,'02_接单端进行中');
  await deliver('已在食堂一楼取餐点当面交接。',true);
  await balances(88,12,0);
  await components(0,0,12,0);
  await snap(requester,'03_发单端核对送达凭证');
  await act(requester,'confirm');await submit(requester);
  await balances(88,0,12);await state(helper,'已放款');
  await act(requester,'repeat');await requester.locator('.feedback').waitFor();
  await balances(88,0,12);
  for(const page of [requester,helper]) {
    await nav(page,'wallet');
    const events=await page.locator('.wallet-list [data-event]').evaluateAll(els=>els.map(el=>el.dataset.event));
    assert.deepEqual(events,page===requester?['release','hold','expire','hold']:['release']);
    if(page===requester){
      assert.equal(await page.locator('[data-refunded]').innerText(),'9');
      assert.match(await page.locator('.wallet-formula').innerText(),/已放款 12 .* 可用 88/);
    }
    await page.locator('.wallet-list [data-event=release]').click();
    await state(page,'已放款');
  }
  ok('禁止提前确认，送达附图，放款一次，支出和收入明细对应',[88,0,12]);
  await create('代领活动资料袋',18);await accept(3);
  await deliver('两袋资料已放到社团服务台，请按登记表签收。');
  await dispute(requester,'清单有两袋，现场只找到一袋，请核对交接记录。');
  await balances(70,18,12);
  await act(requester,'check-lock');await requester.locator('.feedback').waitFor();
  await act(admin,'clock');await admin.locator('select[name=seconds]').selectOption('tomorrow');await submit(admin);
  await balances(70,18,12);await state(admin,'争议中');
  await components(0,0,0,18);await quota(80,70,50,50);
  ok('冻结分项与已接未结同步，支出不重复累计，跨日额度受余额及单笔限制',[80,70,50,50]);
  await snap(admin,'04_管理端争议复核');
  await resolve('release','已核对服务台签领记录，甲同学确认两袋均已取回。');
  await balances(70,0,30);
  ok('送达后发单人争议，跨日继续冻结，管理员裁决放款',[70,0,30]);
  const key=new URL(requester.url()).hash.slice(1);
  if (mode==='service'){
    const {book,audit,usage,points}=await fetch(url+'api/state?book='+key).then(r=>r.json());
    const {opening,balances,limits,orders,events}=book;
    fs.writeFileSync(path.join(out,'三笔互助单回放.json'),JSON.stringify({opening,balances,limits,orders,events,audit,usage,points},null,2));
    assert.equal(audit.lines,12);assert.equal(audit.ok,true);
  }
  const download=async(name,records)=>{
    const pending=admin.waitForEvent('download');await act(admin,'export');
    const file=path.join(out,name+'.csv');
    await (await pending).saveAs(file);
    const data=fs.readFileSync(file);
    assert.equal(data.toString().trim().split(/\r?\n/).length-1,records);
    report.downloads.push({name,records,sha256:createHash('sha256').update(data).digest('hex')});
  };
  await nav(admin,'ledger');
  await download('全账_成对积分流水',12);
  await admin.locator('#ledger-order').selectOption('HZ-0003');
  await download('争议单_成对积分流水',4);
  await act(admin,'replay');await snap(admin,'05_管理端逐单回放与对账');
  ok('全账导出及按单对账',[12,4]);
  await nav(admin,'desk');await nav(admin,'rules');
  await admin.locator('#limits-form [name=single]').fill('16');
  await admin.locator('#limits-form [name=daily]').fill('18');
  await admin.locator('#limits-form button').click();
  await quota(18,18,16,16);
  await create('超出单笔限额',17,'900',false);await requester.locator('#modal .form-error').filter({hasText:'单笔'}).waitFor();await act(requester,'close');
  await nav(admin,'desk');await create('再取一份资料',16);
  await create('超过每日余量',3,'900',false);await requester.locator('#modal .form-error').filter({hasText:'今日'}).waitFor();await act(requester,'close');
  await accept(4);await dispute(helper,'接单后得知取件地点变更，双方同意退回。',true);
  await admin.locator('.proof summary').click();await admin.waitForFunction(()=>document.querySelector('.proof img')?.naturalWidth>0);
  await resolve('refund','核实后双方同意取消。');await balances(70,0,30);
  ok('配置限额，跨端生效，进行中乙方附图争议并裁决退回',true);
  await create('自然到期',5,'1');await state(requester,'已退回');await balances(70,0,30);
  ok('真实倒计时自动退回',true);
  for(const page of pages) {
    await page.reload();await page.locator('.order-row').first().waitFor();
    assert.equal(await page.locator('.order-row').count(),5);
  }
  await balances(70,0,30);
  await choose(requester,2);
  await requester.locator('.proof summary').click();
  await requester.waitForFunction(()=>document.querySelector('.proof img')?.naturalWidth>0);
  ok('刷新后订单、凭证和余额保留',true);
  await nav(admin,'database');
  for(const tab of pages) {
    assert.equal(await tab.locator('#storage-state').textContent(),mode==='file'?'浏览器离线':'SQLite 已连接');
  }
  if(mode==='service') {
    await act(admin,'db-check');await admin.locator('.db-result').filter({hasText:'全库核查通过'}).waitFor();
    await act(admin,'db-backup');const backup=admin.locator('.db-result code');
    await backup.waitFor();
    const name=path.basename(await backup.textContent());
    const {checkFile}=require('../database.cjs');
    const copied=checkFile(path.join(temp,'backups',name));
    assert.deepEqual([copied.books,copied.orders,copied.attachments],[3,11,2]);
    const diff=await admin.locator('.db-posted tbody tr td:last-child').allTextContents();
    assert.deepEqual(diff,['0','0','0']);
    if(capture) {
      await admin.locator('#flash.visible').waitFor({state:'hidden'});
      const shot=await admin.screenshot({path:path.join(out,'数据库核查与备份.png'),fullPage:true});
      report.database={sha256:createHash('sha256').update(shot).digest('hex'),diff,backup:copied};
    }
    ok('SQL 与账户逐项核对，整库备份可独立复核',[copied.books,copied.orders,copied.attachments]);
  } else {
    await no(admin,['db-check','db-backup','db-import']);
  }
  const readyFile=admin.waitForEvent('download');
  await act(admin,'db-export');
  const file=path.join(temp,'export.tongzhou.json');
  await (await readyFile).saveAs(file);
  const exported=JSON.parse(fs.readFileSync(file,'utf8'));
  assert.equal(exported.format,'tongzhou.book.v1');assert.equal(exported.book.id,key);
  assert.equal(exported.book.orders.length,5);assert.ok(!('requests' in exported.book));
  assert.ok(exported.book.orders[1].delivery.photo.startsWith('data:image/jpeg;base64,'));
  if(mode==='service') {
    for (let i=0;i<2;i++) {
      const loaded=admin.waitForResponse(r=>r.url().endsWith('/api/database/import'));
      const before=admin.waitForEvent('filechooser');
      await act(admin,'db-import');
      await (await before).setFiles(file);
      const data=await (await loaded).json();assert.equal(data.already,i===1);
      await admin.locator('.book-btn').filter({hasText:'导入·校园互助演示'}).waitFor();
      await admin.locator('.orders').waitFor();
      assert.equal(new URL(admin.url()).hash,'#'+data.id);
      assert.notEqual(data.id,key);
      assert.equal(new URL(helper.url()).hash,'#'+key);
      if(!i){await nav(admin,'database');}
    }
    const list=await (await fetch(url+'api/books')).json();assert.equal(list.books.length,4);
    ok('管理端导入另建账本，重复导入返回同一副本，其他窗口保留原账本',true);
  } else {
    const {LedgerDatabase}=require('../database.cjs');
    const db=new LedgerDatabase(path.join(temp,'offline-import'));
    try {
      const copy=db.run(db.importBook(exported.book).id);
      assert.deepEqual(copy.book.orders,exported.book.orders);
      assert.equal(copy.storage.counts.attachments,2);assert.equal(db.check().books,3);
    } finally {db.close();}
    ok('浏览器离线导出文件导入 SQLite，凭证和全部订单一致',true);
  }
  // 低余额且额度有余，检查首页、草稿和个人明细是否指向同一笔冻结。
  await act(requester,'newbook');await field(requester,'title','十积分边界');await field(requester,'opening',10);await submit(requester);
  const low=new URL(requester.url()).hash;
  for(const [tab,id] of [[helper,'helper'],[admin,'admin']]){
    await tab.goto(url+'?role='+id+low);await tab.locator('.book-btn').filter({hasText:'十积分边界'}).waitFor();
  }
  await quota(80,10,50,10);await balances(10,0,0);
  await create('冻结全部积分',10,'60');await balances(0,10,0);await quota(70,0,50,0);
  await components(10,0,0,0);
  await nav(requester,'wallet');
  assert.equal(await requester.locator('[data-event=hold]').count(),1);
  assert.match(await requester.locator('.wallet-formula').innerText(),/当前冻结 10 .* 已放款 0 .* 可用 0/);
  await nav(requester,'desk');
  await act(requester,'create');await field(requester,'title','保留我的草稿');await field(requester,'amount',7);
  await requester.locator('#quota-preview [data-max-next]').filter({hasText:/^0$/}).waitFor();
  await act(admin,'timeout');await submit(admin);
  await requester.locator('#quota-preview [data-max-next]').filter({hasText:/^10$/}).waitFor();
  assert.equal(await requester.locator('#modal [name=title]').inputValue(),'保留我的草稿');
  assert.equal(await requester.locator('#modal [name=amount]').inputValue(),'7');
  assert.match(await requester.locator('#forecast').innerText(),/10 → 3/);
  await quota(80,10,50,10);await balances(10,0,0);
  await submit(requester);await balances(3,7,0);await quota(73,3,50,3);
  await nav(requester,'wallet');
  assert.equal(await requester.locator('[data-refunded]').textContent(),'10');
  assert.deepEqual(await requester.locator('.wallet-list [data-event]').evaluateAll(els=>els.map(el=>el.dataset.event)),['hold','expire','hold']);
  await nav(requester,'desk');
  ok('10 分全部冻结后下一单为 0，跨端退款刷新弹窗并保留草稿，重新提交只冻结一次',true);
  for (const width of [320,390,768,1024,1366,1440,1920]) {
    for(const page of pages) {
      await page.setViewportSize({width,height:900});
      const fit=async()=>assert.equal(await page.evaluate(()=>document.body.scrollWidth),width,page.url()+' '+width);
      await fit();
      for(const id of page===admin?['ledger','rules','database']:['wallet']) {await nav(page,id);await fit();await nav(page,'desk');}
    }
  }
  ok('三端工作台、个人明细、流水、规则与数据库整页宽度检查',[320,390,768,1024,1366,1440,1920]);
  const route=new URL(url);
  for (const [file,id] of [['发单端','requester'],['接单端','helper'],['管理端','admin']]) {
    await requester.goto(new URL(file+'.html',route).href);
    await requester.locator('body[data-role='+id+'] .orders').waitFor();
  }
  await requester.locator('a[data-role-link=helper]').click();await requester.locator('body[data-role=helper] .orders').waitFor();
  ok('三个独立入口和页内角色切换',true);
  assert.deepEqual(report.externalRequests,[]);assert.deepEqual(report.pageErrors,[]);
  ok('外部请求和页面脚本错误',[0,0]);
  report.complete=true;
}
main().catch(async e=>{
  console.error(e);process.exitCode=1;report.complete=false;report.failed=e.message.slice(0,400);
  if(p) for (const [i,page] of p.context().pages().entries()) await page.screenshot({path:path.join(out,'failed'+i+'.png'),fullPage:true}).catch(()=>{});
}).finally(async()=>{
  if (browser) await browser.close();
  if (service) await new Promise(r=>{service.close(r);service.closeAllConnections();});
  report.end=new Date().toISOString();save();
});
