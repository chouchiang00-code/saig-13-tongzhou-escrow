'use strict';
// 文件路径只从本机命令行读取，HTTP 不接收文件名或 SQL。
const { DatabaseSync }=require('node:sqlite');
const fs=require('node:fs');
const path=require('node:path');
const {LedgerDatabase,FILE,checkFile}=require('./database.cjs');

function restore(file,folder) {
  checkFile(file);
  if(fs.existsSync(folder)&&fs.readdirSync(folder).length) throw new Error('恢复目录必须为空，现有文件不会被覆盖。');
  fs.mkdirSync(folder,{recursive:true});
  const target=path.join(folder,FILE);
  const source=new DatabaseSync(file,{readOnly:true});
  try {
    source.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000;');
    // SQLite 只允许向新文件或空文件 VACUUM。使用独立临时目录并排他复制，防止覆盖已有数据库。
    const work=fs.mkdtempSync(path.join(folder,'restore-'));
    const snapshot=path.join(work,'snapshot.sqlite');
    try {
      source.prepare('VACUUM INTO ?').run(snapshot);
      checkFile(snapshot);
      fs.copyFileSync(snapshot,target,fs.constants.COPYFILE_EXCL);
    } finally {
      for(const suffix of ['','-shm','-wal','-journal']) {
        if(fs.existsSync(snapshot+suffix)) fs.unlinkSync(snapshot+suffix);
      }
      fs.rmdirSync(work);
    }
    return {...checkFile(target),file:target};
  } finally {source.close();}
}
function main(argv) {
  const args=[...argv];
  const pos=args.indexOf('--data');
  if(pos!==-1&&!args[pos+1]) throw new Error('请在 --data 后指定目录。');
  const folder=pos<0?path.resolve(__dirname,'data'):path.resolve(args.splice(pos,2)[1]);
  const [action,input,label]=args;
  const file=path.join(folder,FILE);
  if(action==='check') return checkFile(input?path.resolve(input):file);
  if(!['restore','migrate','import-old','backup'].includes(action))
    throw new Error('用法见 README.md。支持 check、backup、restore、migrate、import-old。');
  if(action!=='backup'&&(!input||!fs.statSync(input).isFile())) throw new Error('请指定来源数据库文件。');
  if(['restore','migrate'].includes(action)&&(pos<0||(fs.existsSync(folder)&&fs.readdirSync(folder).length)))
    throw new Error('请用 --data 指定一个新目录或空目录，原数据不会被覆盖。');
  if(action==='restore') return restore(path.resolve(input),folder);
  if(action!=='migrate'&&!fs.existsSync(file)) throw new Error('目标数据库不存在。请先启动数据库版或指定 --data。');
  const db=new LedgerDatabase(folder,action==='migrate'?{legacy:path.resolve(input)}:{});
  try {
    if(action==='backup') {
      const result=db.backup();
      return {...result,file:path.join(folder,'backups',result.name)};
    }
    const copies=action==='import-old'?db.importLegacy(path.resolve(input),label):undefined;
    return {...db.check(),file,copies};
  } finally {db.close();}
}
if(require.main===module) {
  try {console.log(JSON.stringify(main(process.argv.slice(2)),null,2));}
  catch(e){console.error('未完成。'+e.message);process.exitCode=1;}
}
module.exports={main,restore};
