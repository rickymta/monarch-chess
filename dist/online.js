import {CATALOG,DEFAULT_PIECES,DEFAULT_PORTRAITS,DEFAULT_BOARD} from './catalog.js';
import {piecePreview,portrait} from './portraits.js';

const equipment=[
  {kind:'pieces',key:'set',select:'loadout-piece',label:'Bộ quân 3D'},
  {kind:'portraits',key:'set2d',select:'loadout-portrait',label:'Bộ quân 2D'},
  {kind:'board',key:'board',select:'loadout-board',label:'Bàn cờ'}
];

const el=id=>document.getElementById(id);
const titleFor=id=>CATALOG.find(item=>item.id===id)?.name??id;
const sideName=color=>color==='w'?'Trắng':'Đen';
const statusName={waiting:'Chờ đối thủ',active:'Đang chơi',cancelled:'Đã hủy',finished:'Đã kết thúc'};
const dateFormat=new Intl.DateTimeFormat('vi-VN',{dateStyle:'short',timeStyle:'short'});
const initialCode=new URL(location.href).searchParams.get('room');
const storageKey='monarch-loadout-v1';

function node(tag,text,cls){
  const element=document.createElement(tag);
  if(text!==undefined)element.textContent=text;
  if(cls)element.className=cls;
  return element;
}
function loadPreferences(){
  try{return JSON.parse(localStorage.getItem(storageKey))||{};}catch{return {};}
}
function resultLabel(room){
  if(room.status!=='finished')return statusName[room.status]??room.status;
  if(room.result==='draw')return 'Hòa';
  return room.result===room.color?'Thắng · +10 điểm':'Thua';
}

async function api(path,body){
  const options={cache:'no-store',credentials:'same-origin'};
  if(body!==undefined){
    options.method='POST';
    options.headers={'Content-Type':'application/json'};
    options.body=JSON.stringify(body);
  }
  const response=await fetch('/api/'+path,options);
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data){
    const error=new Error(data?.error??'Chưa kết nối được máy chủ. Hãy thử lại.');
    error.status=response.status;
    throw error;
  }
  return data;
}

export function connectOnline({onRoom,onAppearance,onMode}){
  const mode=el('mode'),account=el('account-dialog');
  let profile=null,room=null,working=false,polling=false,tab='shop', signedOut=false;
  let preferences=loadPreferences(),epoch=0;
  const online=()=>mode.value==='online';
  const active=()=>online()?room:null;
  const owned=id=>id===DEFAULT_BOARD||id===DEFAULT_PIECES||id===DEFAULT_PORTRAITS||profile?.owned.includes(id);
  const allowed=(kind,id)=>CATALOG.some(item=>item.kind===kind&&item.id===id&&owned(id));
  function loadout(){
    const legacyPortrait=preferences.set?'ink-'+preferences.set:DEFAULT_PORTRAITS;
    const preferredPortrait=preferences.set2d??legacyPortrait;
    return {
      set:allowed('pieces',preferences.set)?preferences.set:DEFAULT_PIECES,
      set2d:allowed('portraits',preferredPortrait)?preferredPortrait:DEFAULT_PORTRAITS,
      board:allowed('board',preferences.board)?preferences.board:DEFAULT_BOARD
    };
  }
  function appearance(){
    if(active()){
      const sets2d=room.sets2d??{};
      return {...room.sets,sets2d:{
        w:sets2d.w??(room.sets?.w?'ink-'+room.sets.w:DEFAULT_PORTRAITS),
        b:sets2d.b??(room.sets?.b?'ink-'+room.sets.b:DEFAULT_PORTRAITS)
      },board:room.board};
    }
    const gear=loadout();
    return {w:gear.set,b:gear.set,sets2d:{w:gear.set2d,b:gear.set2d},board:gear.board};
  }
  const say=message=>{el('network-note').textContent=message;};
  function setUrl(code){
    const url=new URL(location.href);
    if(code)url.searchParams.set('room',code);
    else url.searchParams.delete('room');
    history.replaceState(null,'',url);
  }
  function saveSelection(key,id){
    preferences={...loadout(),[key]:id};
    try{localStorage.setItem(storageKey,JSON.stringify(preferences));}catch{}
    fillSelectors();
    onAppearance(appearance());
  }
  function fillSelectors(){
    const gear=loadout();
    for(const {kind,key,select:selectId} of equipment){
      const select=el(selectId);
      select.replaceChildren(...CATALOG.filter(i=>i.kind===kind&&owned(i.id)).map(i=>new Option(i.name,i.id)));
      select.value=gear[key];
    }
  }
  function acceptProfile(next){
    profile=next;
    signedOut=next.signedIn===false;
    el('wallet').textContent=(next.points??0)+' điểm';
    fillSelectors();
    display();
    if(account.open)renderAccount();
  }
  function display(){
    el('lobby').hidden=!online();
    el('local-actions').hidden=online();
    el('setup').hidden=Boolean(room);
    el('match').hidden=!room;
    el('signin').hidden=!signedOut;
    el('signin').href='/signin-with-chatgpt?returnTo='+encodeURIComponent(location.pathname+location.search);
    for(const id of ['host','loadout-piece','loadout-portrait','loadout-board','room-code'])el(id).disabled=working||signedOut;
    el('join-form').querySelector('button').disabled=working||signedOut;
    if(!room)return;
    el('current-code').textContent=room.id;
    const set=room.sets?.[room.color]||DEFAULT_PIECES;
    const set2d=room.sets2d?.[room.color]??'ink-'+set;
    el('seat').textContent='Bạn cầm '+sideName(room.color)+' · 3D: '+titleFor(set)+' · 2D: '+titleFor(set2d)+' · '+titleFor(room.board);
    el('end-room').hidden=!['waiting','active'].includes(room.status);
    el('end-room').textContent=room.status==='active'?'Nhận thua':'Hủy phòng';
    el('end-room').disabled=working;
  }
  function enter(next){
    const previous=room;
    // Concurrent polls may arrive after a move, resignation, or cancellation.
    if(previous?.id===next.id){
      if(next.moves.length<previous.moves.length)return;
      if(previous.status==='finished'&&next.status!=='finished')return;
      if(previous.status==='cancelled'&&next.status!=='cancelled')return;
      if(previous.status==='active'&&next.status==='waiting')return;
    }
    const changed=previous?.id!==next.id||previous.status!==next.status||previous.moves.length!==next.moves.length;
    room=next;
    setUrl(room.id);
    display();
    if(changed){
      onRoom(next,previous?.id!==next.id);
      if(next.status==='finished'&&previous?.status!=='finished')refreshProfile().catch(()=>{});
    }
  }
  async function refreshProfile(){
    const next=await api('me');
    if(next.signedIn===false){signedOut=true;display();throw new Error('Đăng nhập để dùng phòng online và lưu điểm.');}
    acceptProfile(next);
    return next;
  }
  function report(error){
    if(error.status===401){signedOut=true;display();}
    say(error.message);
    if(account.open)el('account-note').textContent=error.message;
  }
  async function action(task){
    if(working)return;
    working=true;say('');display();
    try{await task();}catch(error){report(error);}
    finally{working=false;display();}
  }
  function clearRoom(){
    epoch++;
    room=null;setUrl(null);say('');display();onRoom(null,true);
  }
  async function openRoom(path,body){
    const generation=++epoch;
    const next=await api(path,body);
    if(generation!==epoch||!online())return;
    enter(next);
    account.close();
  }
  async function poll(){
    if(!online()||!room||working||polling||document.hidden||!['waiting','active'].includes(room.status))return;
    const id=room.id,generation=epoch;
    polling=true;
    try{
      const next=await api('games/'+encodeURIComponent(id));
      if(generation===epoch&&room?.id===id&&!working&&online()){enter(next);say('');}
    }catch(error){if(generation===epoch&&online())report(error);}
    finally{polling=false;}
  }
  function showShop(content){
    const gear=loadout();
    el('account-note').textContent='Thắng một ván online được 10 điểm. Số dư: '+profile.points+' điểm.';
    for(const {kind,key,label} of equipment){
      content.append(node('h3',label,'store-heading'));
      const grid=node('div',undefined,'store-grid');
      for(const item of CATALOG.filter(entry=>entry.kind===kind)){
        const card=node('div',undefined,'store-card');
        if(kind==='pieces'||kind==='portraits'){
          const preview=kind==='pieces'?piecePreview:portrait;
          const sample=node('div',undefined,'sample-pieces');
          sample.append(preview('k','w',item.id),preview('n','b',item.id));card.append(sample);
        }else{
          const preview=node('div',undefined,'board-preview');
          preview.dataset.theme=item.id;card.append(preview);
        }
        const available=owned(item.id),equipped=gear[key]===item.id;
        const button=node('button',equipped?'Đang dùng':available?'Chọn mẫu':'Mua · '+item.price+' điểm');
        button.disabled=equipped||(!available&&profile.points<item.price);
        button.title=!available&&button.disabled?'Chưa đủ điểm':item.name;
        button.addEventListener('click',()=>action(async()=>{
          if(!available){
            const updated=await api('shop',{item:item.id});
            acceptProfile(updated);
          }
          saveSelection(key,item.id);
          renderAccount();
        }));
        card.append(node('strong',item.name),button);grid.append(card);
      }
      content.append(grid);
    }
  }
  function showArchive(content){
    el('account-note').textContent='Chọn một ván để vào phòng hoặc xem lại biên bản.';
    if(!profile.games.length){content.append(node('p','Bạn chưa chơi ván online nào.'));return;}
    for(const entry of profile.games){
      const button=node('button',undefined,'record');
      const description=node('span');
      description.append(node('strong',resultLabel(entry)),node('br'),node('small','Phòng '+entry.id+' · '+sideName(entry.color)));
      button.append(description,node('span',dateFormat.format(new Date(entry.created)),'archive-date'));
      button.addEventListener('click',()=>action(async()=>{
        if(!online()){mode.value='online';onMode();}
        await openRoom('games/'+encodeURIComponent(entry.id));
      }));
      content.append(button);
    }
  }
  function renderAccount(){
    const content=el('account-content');
    content.replaceChildren();
    el('account-title').textContent=tab==='shop'?'Bộ sưu tập & cửa hàng':'Lịch sử online';
    if(!profile){el('account-note').textContent='Đang tải…';return;}
    if(tab==='shop')showShop(content);
    else showArchive(content);
  }
  async function openAccount(nextTab){
    tab=nextTab;renderAccount();
    if(!account.open)account.showModal();
    try{await refreshProfile();}
    catch(error){
      report(error);
      if(signedOut){
        const link=el('signin').cloneNode(true);
        link.removeAttribute('id');link.hidden=false;el('account-content').replaceChildren(link);
      }
    }
  }
  el('archive').addEventListener('click',()=>openAccount('archive'));
  el('library').addEventListener('click',()=>openAccount('shop'));
  el('close-account').addEventListener('click',()=>account.close());
  el('host').addEventListener('click',()=>action(()=>openRoom('games',loadout())));
  el('join-form').addEventListener('submit',event=>{
    event.preventDefault();
    const code=el('room-code').value.trim();
    const {set,set2d}=loadout();
    if(code)action(()=>openRoom('games/'+encodeURIComponent(code)+'/join',{set,set2d}));
  });
  for(const {select,key} of equipment){
    el(select).addEventListener('change',event=>saveSelection(key,event.target.value));
  }
  el('copy-room').addEventListener('click',async()=>{
    if(!room)return;
    const url=new URL(location.href);url.searchParams.set('room',room.id);
    try{await navigator.clipboard.writeText(url.href);say('Đã sao chép liên kết mời.');}
    catch{say('Mã phòng để gửi cho đối thủ: '+room.id);}
  });
  el('exit-room').addEventListener('click',clearRoom);
  const endDialog=el('end-dialog');
  let endTarget=null;
  el('end-room').addEventListener('click',()=>{
    if(!room)return;
    endTarget={id:room.id,status:room.status};
    const resign=room.status==='active';
    el('end-title').textContent=resign?'Nhận thua ván này?':'Hủy phòng chờ?';
    el('end-description').textContent=resign?'Đối thủ sẽ thắng và nhận 10 điểm.':'Liên kết mời của phòng này sẽ hết hiệu lực.';
    endDialog.returnValue='';endDialog.showModal();
  });
  endDialog.addEventListener('close',()=>{
    if(endDialog.returnValue!=='yes'||!endTarget||room?.id!==endTarget.id||room.status!==endTarget.status)return;
    const suffix=room.status==='active'?'resign':'cancel';
    action(()=>openRoom('games/'+encodeURIComponent(room.id)+'/'+suffix,{}));
  });
  setInterval(poll,1800);
  document.addEventListener('visibilitychange',poll);
  fillSelectors();display();
  async function initialize(){
    try{
      const me=await refreshProfile();
      onAppearance(appearance());
      if(initialCode&&online()&&!room){
        if(me.games.some(entry=>entry.id===initialCode))await action(()=>openRoom('games/'+encodeURIComponent(initialCode)));
        else{el('room-code').value=initialCode;say('Chọn bộ quân rồi nhấn Vào phòng.');}
      }
    }catch(error){report(error);}
  }
  return {
    initialize,appearance,active,
    canMove(turn){return !online()||(!working&&room?.status==='active'&&room.color===turn);},
    submit(move){
      if(!room||working)return;
      const id=room.id,generation=epoch,ply=room.moves.length;
      action(async()=>{
        const next=await api('games/'+encodeURIComponent(id)+'/move',{...move,ply});
        if(generation===epoch&&room?.id===id&&online())enter(next);
      });
    },
    modeChanged(){
      epoch++;room=null;setUrl(null);say('');display();
      onAppearance(appearance());
      if(online())refreshProfile().catch(report);
    }
  };
}
