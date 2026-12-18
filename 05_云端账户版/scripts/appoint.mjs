// 只供独立部署的站点所有者在受信任的电脑上运行。不要把原始密钥放入命令行或源码。
import {createHash} from 'node:crypto';
import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';

async function ask(prompt,hidden=false) {
  if(!process.stdin.isTTY)throw Error('请在交互式终端中运行。');
  const silent=new Writable({write(_chunk,_encoding,cb){cb();}});
  const rl=createInterface({input:process.stdin,output:hidden?silent:process.stdout,terminal:true});
  try{
    process.stdout.write(prompt);
    return (await rl.question('')).trim();
  }finally{rl.close();if(hidden)process.stdout.write('\n');}
}
async function main(){
  const [command,memberId]=process.argv.slice(2);
  if(!command||command==='--help'){
    console.log('计算授权摘要     node scripts/appoint.mjs --digest');
    console.log('绑定专职管理员   node scripts/appoint.mjs https://你的站点 完整账户编号');
    return;
  }
  let site;
  if(command!=='--digest'){
    site=new URL(command);
    if(site.protocol!=='https:'||site.username||site.password||site.pathname!=='/'||site.search||site.hash)
      throw Error('请指定自己控制的 HTTPS 站点根地址。');
    if(!/^[a-f0-9]{32}$/.test(memberId||''))throw Error('请在账号设置中复制 32 位账户编号。');
    console.log('将向 '+site.origin+' 请求授权。请核实此站点由你控制。');
    if(await ask('再次输入站点域名确认 → ')!==site.host)throw Error('站点不匹配，已取消。');
  }
  const key=process.env.TZ_ADMIN_KEY||await ask('输入 64 位小写十六进制授权密钥（输入隐藏） → ',true);
  if(!/^[a-f0-9]{64}$/.test(key))throw Error('授权密钥格式不正确。');
  if(command==='--digest'){
    console.log(createHash('sha256').update(key).digest('hex'));return;
  }
  const grant=async payload=>{
    const response=await fetch(new URL('/api/appoint',site),{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),
      headers:{'X-Tongzhou':'4','X-Owner-Code':key,'Content-Type':'application/json',Origin:site.origin},
      body:JSON.stringify({memberId,...payload})});
    const data=await response.json();
    if(!response.ok||!data.ok)throw Error(data.message||'授权未完成。');
    return data;
  };
  const {display}=await grant({preview:true});
  console.log('将此账号设为唯一专职管理员 → '+display+'（'+memberId+'）');
  const confirm=await ask('重新输入完整账号名确认绑定，留空取消 → ');
  if(confirm!==display)throw Error('账号名称不匹配，已取消。');
  await grant({confirm});console.log('已绑定，请使用此账号重新登录。');
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
