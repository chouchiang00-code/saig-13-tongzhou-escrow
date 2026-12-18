'use strict';
// 可选的界面回归。只连临时 SQLite，完全不访问线上站点。
const {chromium}=require('playwright');
const {randomBytes}=require('node:crypto');
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const random=()=>randomBytes(32).toString('hex');
async function run(){
  const {environment,serve}=await import('../dev.mjs');
  const owner=random(),errors=[];
  let now=Date.now();
  const store=environment(':memory:',{owner,clock:()=>now,onError:e=>errors.push(e)});
  const site=await serve(store),origin=new URL(site.url).origin;
  let browser;
  const out=process.env.TZ_QA_DIR;
  if(out)fs.mkdirSync(out,{recursive:true});
  try{
    browser=await chromium.launch({headless:true,channel:process.env.TZ_BROWSER||(process.platform==='win32'?'msedge':'chromium')});
    const selector=op=>'[data-do="'+op+'"]';
    const inspect=async(f,api)=>{
      const d=await f.p.evaluate(u=>fetch('/api/'+u).then(r=>r.json()),api);
      assert.ok(d.ok,d.message);return d;
    };
    async function checkWidth(f,widths=[320,360,390,768,1024,1366,1920]){
      for(const width of widths){
        await f.p.setViewportSize({width,height:920});
        const ok=await f.p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth);
        assert.ok(ok,'页面超出视口 '+width+' px · '+await f.p.title());
      }
      await f.p.setViewportSize({width:1400,height:920});
    }
    async function shot(f,name){
      if(!out)return;
      assert.equal(await f.p.locator('#recovery-code, input[type=password]:not(:placeholder-shown)').count(),0);
      await f.p.locator('#notice').waitFor({state:'hidden'});
      await f.p.screenshot({path:path.join(out,name+'.png'),fullPage:true});
    }
    async function context(username){
      const ctx=await browser.newContext({viewport:{width:1400,height:920},locale:'zh-CN',timezoneId:'Asia/Shanghai'});
      const p=await ctx.newPage();
      p.on('pageerror',e=>{errors.push(e);console.error(e.message);});
      p.setDefaultTimeout(7000);
      await p.goto(site.url);await p.locator('.auth-card').waitFor();
      const act=op=>p.locator(selector(op)).first().click();
      const role=tab=>p.locator(selector('nav')+'[data-val="'+tab+'"]').first().click();
      const fill=(n,v)=>p.locator('input[name="'+n+'"],textarea[name="'+n+'"]').first().fill(v);
      const submit=()=>p.locator('dialog[open] button[type=submit],.auth-right [type=submit]').first().click();
      const f={p,ctx,username,secret:random(),act,role,fill,submit};
      f.sign=async(mode='login',code)=>{
        await p.locator('button[data-val="'+mode+'"]').click();
        await fill('username',username);await fill('password',f.secret);
        if(mode!=='login')await fill('repeat',f.secret);
        if(mode==='reset')await fill('recovery',code);
        const result=p.waitForResponse(r=>r.url()===site.url+'api/'+mode);
        await submit();assert.equal((await result).status(),200);
        if(mode!=='login'){
          f.code=await p.locator('#recovery-code').innerText();
          assert.equal(f.code.length,47);
          await act('saved');
        }
        await p.locator('.profile').waitFor();
        const view=await inspect(f,'board');
        assert.equal(view.me.display,username);f.me=view.me;
        if(mode==='register'){
          assert.equal(view.wallet.available,100);assert.equal(view.me.admin,false);
          assert.equal(await p.locator('[data-val=admin]').count(),0);
        }
      };
      f.logout=async()=>{await act('profile');await act('logout');await p.locator('.auth-card').waitFor();};
      return f;
    }
    const A=await context('林同学'),B=await context('赵同学'),M=await context('复核专员');
    await checkWidth(A);await shot(A,'01-login');
    await A.p.locator('button[data-val=register]').click();await checkWidth(A);
    await A.p.setViewportSize({width:390,height:844});await shot(A,'02-register');
    await A.p.setViewportSize({width:1400,height:920});
    for(const f of [A,B,M])await f.sign('register');
    const promoted=await fetch(site.url+'api/appoint',{method:'POST',headers:{Origin:origin,'X-Owner-Code':owner,
      'X-Tongzhou':'4','Content-Type':'application/json'},body:JSON.stringify({memberId:M.me.id,confirm:M.username})});
    assert.ok(promoted.ok);
    await M.p.reload();await M.p.locator('.auth-card').waitFor();await M.sign();
    assert.ok(M.me.admin);await M.p.locator('[data-val=admin]').waitFor();
    assert.equal(await M.p.locator('nav [data-val=lobby],nav [data-val=send]').count(),0);
    console.log('✓ 三个独立浏览器账号，管理端授权后重新登录');
    const fire=async(f,key,prepare=async()=>{})=>{
      await f.act(key);await f.p.locator('#modal[open]').waitFor();
      await prepare(f);const wait=f.p.waitForResponse(r=>r.url()===origin+'/api/act',{timeout:30000});
      await f.submit();const res=await wait,body=await res.json();
      if(!body.ok)throw Error('Invalid action: '+key);
      await f.p.locator('#modal[open]').waitFor({state:'hidden'});
      const after={hold:'waiting',accept:'accepted',deliver:'delivered',release:'released',dispute:'disputed',ruleRefund:'refunded',ruleRelease:'released'};
      if(after[body.kind])await f.p.locator('.order[data-val="'+body.id+'"] .'+after[body.kind]).waitFor();
      return body;
    };
    const task=async(name,amount,secs=900)=>{
      now+=1000;
      const done=await fire(A,'new',async f=>{await f.fill('title',name);await f.fill('amount',String(amount));await f.p.locator('select[name=seconds]').selectOption(String(secs));});
      await A.p.locator('.order[data-val="'+done.id+'"]').waitFor();
      return done.id;
    };
    const choose=async(f,id,nav)=>{
      if(nav==='take'&&!(await f.p.locator('[data-val="take"].nav').count())) { await f.role('lobby'); await f.p.locator('[data-val="take"].nav').waitFor(); }
      await f.role(nav);await f.p.locator('.nav[data-val="'+nav+'"][aria-pressed=true]').first().waitFor();const btn=f.p.locator('.order[data-val="'+id+'"]');
      await btn.waitFor();await btn.click();await f.p.locator('#detail .meta').filter({hasText:id.slice(-8).toUpperCase()}).waitFor();
    };
    const checkMoney=async(a,b,held)=>{
      const x=(await inspect(A,'wallet')).wallet,y=(await inspect(B,'wallet')).wallet;
      assert.deepEqual([x.available,x.frozen,y.available,y.frozen],[a,held,b,0]);
      const audit=await inspect(M,'audit');if(!audit.balanced)throw Error('audit mismatch');
    };
    const proof=async f=>{
      await f.fill('note','模拟凭证，资料已交至指定位置。');
      await f.p.locator('#photo').setInputFiles({name:'invalid.png',mimeType:'image/png',buffer:Buffer.from('invalid')});
      await f.p.locator('#modal .form-error').filter({hasText:'无法读取'}).waitFor();
      const png=await f.p.locator('.brief').screenshot();
      await f.p.locator('#photo').setInputFiles({name:'demo.png',mimeType:'image/png',buffer:png});await f.p.locator('#preview').waitFor();
    };
    await checkWidth(A);
    // 模拟切换端时网络中断，重试一次仍失败后应保留原端和原按钮。
    let release;
    const paused=new Promise(resolve=>{release=resolve;});
    const lobby='**/api/board?tab=lobby*';
    let attempts=0;
    await A.p.route(lobby,async route=>{attempts++;await paused;await route.abort('failed');});
    await A.role('lobby');
    await A.p.locator('#root[inert][aria-busy=true]').waitFor();
    assert.equal(await A.p.locator('#modal[open]').count(),0);
    release();
    await A.p.locator('#connection').filter({hasText:'暂时离线'}).waitFor();
    assert.equal(attempts,2);assert.equal(await A.p.locator('#root[inert]').count(),0);
    await A.p.unroute(lobby);
    await A.act('refresh');
    await A.p.locator('#connection').filter({hasText:'本机预演'}).waitFor();
    assert.equal(await A.p.locator('[data-val=send][aria-pressed=true]').count(),1);
    console.log('✓ 慢网切换期间禁用旧按钮，断线重试后保留原页面');
    const id=await task('代取图书馆预约资料',12);
    await checkMoney(88,100,12);
    await choose(B,id,'lobby');await checkWidth(B);await shot(B,'03-lobby');
    await fire(B,'accept');await checkMoney(88,100,12);
    await choose(B,id,'take');await fire(B,'deliver',proof);
    await checkMoney(88,100,12);
    await choose(A,id,'send');await A.p.locator('.timeline summary').first().click();
    await A.p.waitForFunction(()=>document.querySelector('.proof')?.naturalWidth>0);
    await checkWidth(A);await shot(A,'04-confirm');await fire(A,'confirm');
    await checkMoney(88,112,0);
    console.log('✓ 12 分跨账号流转，损坏图片提示、重新上传与授权查看');
    const second=await task('代领社团活动物料',18);
    await choose(B,second,'lobby');await fire(B,'accept');
    await choose(B,second,'take');await fire(B,'dispute',f=>f.fill('note','活动取消，双方已协商退回积分。'));
    await checkMoney(70,112,18);await choose(M,second,'admin');
    await checkWidth(M);await shot(M,'05-review');
    await fire(M,'resolve',async f=>{
      await f.p.locator('[value=refund]').check();await f.fill('note','已核对双方记录，全部退回。');
    });
    await checkMoney(88,112,0);
    const third=await task('归还体育器材',9,15);
    now+=16000;
    await A.act('refresh');
    await A.p.locator('.order[data-val="'+third+'"] .refunded').waitFor();
    await checkMoney(88,112,0);
    await M.role('audit');await M.p.locator('.audit .released').waitFor();
    await checkWidth(M);await shot(M,'06-audit');
    await M.fill('daily','76');
    await M.p.locator('[data-form=limits] [type=submit]').click();
    await M.p.locator('.audit').filter({hasText:'76 分'}).first().waitFor();
    assert.equal((await inspect(A,'wallet')).wallet.remaining,64);
    console.log('✓ 争议裁决、超时退回、限额更新与全站对账');
    await A.role('wallet');await A.p.locator('.ledger').waitFor();
    await checkWidth(A);await shot(A,'07-wallet');
    const download=A.p.waitForEvent('download');await A.act('csv');
    const csv=fs.readFileSync(await (await download).path(),'utf8');
    assert.ok(csv.includes('注册赠分')&&csv.includes('确认放款'));
    assert.ok(!csv.includes(B.username)&&!csv.includes(M.username));
    await A.act('fromLedger');await A.p.locator('#detail').waitFor();
    await M.role('admin');await M.role('journal');await M.p.locator('.ledger').waitFor();
    const globalDownload=M.p.waitForEvent('download');await M.act('csv');
    const full=fs.readFileSync(await (await globalDownload).path(),'utf8');
    assert.ok(full.includes(B.username)&&full.includes(M.username));
    console.log('✓ 个人和全站 CSV 隔离，流水可回看原单');
    const old=A.code;
    await A.logout();await A.sign();
    await checkMoney(88,112,0);
    await A.act('profile');await A.act('password');
    await A.fill('currentPassword',A.secret);A.secret=random();
    await A.fill('password',A.secret);await A.fill('repeat',A.secret);
    await A.submit();const changed=await A.p.locator('#recovery-code').innerText();
    assert.ok(old!==changed);await A.act('saved');await A.logout();
    A.secret=random();await A.sign('reset',changed);assert.ok(A.code!==changed);
    await A.p.reload();await A.p.locator('.profile').waitFor();await checkMoney(88,112,0);
    assert.deepEqual(errors,[]);
    console.log('✓ 退出、登录、改密、一次性恢复码、重载后余额与多宽度布局');
  }finally{if(browser)await browser.close();await site.stop();store.close();}
}
run().catch(err=>{console.error(err);process.exitCode=1;});
