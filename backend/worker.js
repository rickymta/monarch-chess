import assets from 'monarch:assets';
import {api} from './api.js';

export default {
  async fetch(request,env){
    const url=new URL(request.url);
    const player=request.headers.get('oai-authenticated-user-id');
    if(url.pathname.startsWith('/api/'))return api(request,env,player);
    if(request.method!=='GET'&&request.method!=='HEAD')return new Response(null,{status:405});
    const document=url.pathname==='/'||url.pathname==='/index.html';
    if(document&&!player){
      const signIn=new URL('/signin-with-chatgpt',url.origin);
      signIn.searchParams.set('return_to',url.pathname+url.search);
      return Response.redirect(signIn.href,302);
    }
    const file=assets[document?'/index.html':url.pathname];
    if(!Array.isArray(file))return new Response(null,{status:404});
    const [type,body,binary]=file;
    const bytes=request.method==='HEAD'?null:binary?Uint8Array.from(atob(body),c=>c.charCodeAt(0)):body;
    return new Response(bytes,{headers:{'Content-Type':type,'Cache-Control':'private, no-cache','X-Content-Type-Options':'nosniff'}});
  }
};
