'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const read=file=>fs.readFileSync(path.join(__dirname,'src',file),'utf8').replaceAll('\r\n','\n');
const script=['engine','store','icons','diagram','views','database-view','app'].map(id=>read(id+'.js')).join('\n;\n');
const style=read('style.css');
if (/<\/script/i.test(script) || /<\/style/i.test(style)) throw new Error('Illegal inline end tag');
const digest='sha256-'+createHash('sha256').update(script,'utf8').digest('base64');
const html=read('shell.html').replace('__HASH__',digest).replace('__STYLE__',()=>style).replace('__SCRIPT__',()=>script);
function output(file,data) {
  const dest=path.join(__dirname,file);
  if (process.argv.includes('--check')) {
    if (data!==fs.readFileSync(dest,'utf8').replaceAll('\r\n','\n')) throw new Error('请运行 node build.cjs 更新 '+file);
  } else fs.writeFileSync(dest,data);
}
output('index.html',html);
for(const [role,name] of [['requester','发单端'],['helper','接单端'],['admin','管理端']]) {
  const link='index.html?role='+role;
  output(name+'.html',`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="0;url=${link}">
<title>同舟 · ${name}</title></head><body><a href="${link}">进入同舟${name}</a></body></html>\n`);
}
console.log(process.argv.includes('--check')?'三端入口与源码一致':'已生成三端入口和独立应用 index.html');

