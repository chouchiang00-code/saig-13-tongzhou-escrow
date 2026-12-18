import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url));
const read=p=>fs.readFileSync(path.join(root,p),'utf8').replaceAll('\r\n','\n');
const content={};
for(const [file,url,type] of [['index.html','/','text/html'],['app.js','/app.js','text/javascript'],['style.css','/style.css','text/css'],['boat.svg','/boat.svg','image/svg+xml']]){
  content[url]=[type,read('public/'+file)];
}
const scripts=['core','auth','orders','queries','routes'].map(name=>read('server/'+name+'.js'));
const output='const ASSETS='+JSON.stringify(content)+';\n'+scripts.join('\n');
const dist=path.join(root,'dist');
fs.mkdirSync(path.join(dist,'server'),{recursive:true});
fs.writeFileSync(path.join(dist,'server','index.js'),output);
const manifest=path.join(root,'.openai','hosting.json');
if(fs.existsSync(manifest)){
  fs.mkdirSync(path.join(dist,'.openai'),{recursive:true});
  fs.copyFileSync(manifest,path.join(dist,'.openai','hosting.json'));
  fs.cpSync(path.join(root,'drizzle'),path.join(dist,'.openai','drizzle'),{recursive:true});
}
console.log('同舟 · Cloudflare Worker '+Buffer.byteLength(output)+' bytes');
