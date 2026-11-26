import {build} from 'esbuild';
import {readFile,readdir} from 'node:fs/promises';
import path from 'node:path';

const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8',
  '.json':'application/json','.txt':'text/plain; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp',
  '.jpg':'image/jpeg','.woff2':'font/woff2','.ico':'image/x-icon'};
const assets={};
async function collect(directory){
  for(const entry of await readdir(path.join('dist',directory),{withFileTypes:true})){
    if(entry.name.startsWith('.')||entry.name==='server')continue;
    const filename=path.join(directory,entry.name);
    if(entry.isDirectory()){await collect(filename);continue;}
    const extension=path.extname(filename);
    if(!mime[extension])throw Error('Missing asset type for '+filename);
    const binary=['.png','.webp','.jpg','.woff2','.ico'].includes(extension);
    const buffer=await readFile(path.join('dist',filename));
    assets['/'+filename]=[mime[extension],buffer.toString(binary?'base64':'utf8'),binary];
  }
}
await collect('');
await build({entryPoints:['backend/worker.js'],outfile:'dist/server/index.js',format:'esm',platform:'browser',
  target:'es2022',bundle:true,minify:true,plugins:[{name:'client-assets',setup(plugin){
    plugin.onResolve({filter:/^monarch:assets$/},()=>({path:'data',namespace:'client-assets'}));
    plugin.onLoad({filter:/.*/,namespace:'client-assets'},()=>({contents:JSON.stringify(assets),loader:'json'}));
  }}]});
