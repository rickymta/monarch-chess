import {Chess} from '../dist/chess.js';
import {CATALOG, DEFAULT_BOARD, DEFAULT_PIECES} from '../dist/catalog.js';

const WIN_POINTS=10;
const defaultPortrait='ink-classic';
// These five products included both renderings before styles became separate.
const legacyPieces=new Set(['classic','spires','guard','regalia','emerald']);
function legacyPortrait(set){
  return legacyPieces.has(set)?'ink-'+set:null;
}
const items=new Map(CATALOG.map(item=>[item.id,item]));
const starterItems=CATALOG.filter(item=>item.price===0).map(item=>item.id);
const balanceSql=`(
  SELECT COUNT(*) * ${WIN_POINTS} FROM games
  WHERE status='finished' AND ((white=?1 AND result='w') OR (black=?1 AND result='b'))
) - (SELECT COALESCE(SUM(price),0) FROM purchases WHERE player=?1)`;

class ApiError extends Error {
  constructor(status,message){super(message);this.status=status;}
}

function json(value,status=200){
  return Response.json(value,{status,headers:{'Cache-Control':'private, no-store'}});
}

function ownGame(row,player){
  if(!row||(row.white!==player&&row.black!==player))throw new ApiError(404,'Không tìm thấy phòng của bạn.');
  return {
    id:row.id,color:row.white===player?'w':'b',status:row.status,
    moves:JSON.parse(row.moves),result:row.result,board:row.board,
    sets:{w:row.white_set,b:row.black_set},
    sets2d:{w:row.white_set_2d??legacyPortrait(row.white_set),b:row.black_set_2d??legacyPortrait(row.black_set)},created:row.created
  };
}

async function loadRoom(db,id){
  return db.prepare('SELECT * FROM games WHERE id=?').bind(id).first();
}

async function profile(db,player){
  const [balance,purchases,history]=await db.batch([
    db.prepare('SELECT '+balanceSql+' AS points').bind(player),
    db.prepare('SELECT item,separate_styles FROM purchases WHERE player=? ORDER BY item').bind(player),
    db.prepare('SELECT * FROM games WHERE white=?1 OR black=?1 ORDER BY created DESC, id DESC').bind(player)
  ]);
  const owned=new Set(starterItems);
  for(const row of purchases.results){
    owned.add(row.item);
    const bundled=row.separate_styles===null&&legacyPortrait(row.item);
    if(bundled)owned.add(bundled);
  }
  return {signedIn:true,points:balance.results[0].points,owned:[...owned],
    games:history.results.map(row=>ownGame(row,player))};
}

function legacyPieceFor(item){
  if(item.kind!=='portraits'||!item.id.startsWith('ink-'))return null;
  const piece=item.id.slice(4);
  return legacyPieces.has(piece)?piece:null;
}
async function ownsPaidItem(db,player,item){
  return db.prepare(`SELECT 1 FROM purchases WHERE player=?1
    AND (item=?2 OR (item=?3 AND separate_styles IS NULL))`).bind(player,item.id,legacyPieceFor(item)).first();
}
async function authorizeItem(db,player,id,kind){
  const item=items.get(id);
  if(!item||item.kind!==kind)throw new ApiError(400,'Mẫu đã chọn không hợp lệ.');
  if(item.price===0)return;
  const owned=await ownsPaidItem(db,player,item);
  if(!owned)throw new ApiError(403,'Hãy mở khóa mẫu này trước khi vào ván.');
}

async function buy(db,player,id){
  const item=items.get(id);
  if(!item)throw new ApiError(400,'Không tìm thấy vật phẩm.');
  if(item.price>0){
    // One conditional SQLite write serializes competing spends. Completed
    // games are the earnings ledger, and a player can buy each item once.
    await db.prepare(`INSERT INTO purchases(player,item,price,separate_styles)
      SELECT ?1,?2,?3,1 WHERE (${balanceSql}) >= ?3
      AND NOT EXISTS (SELECT 1 FROM purchases WHERE player=?1 AND item=?4 AND separate_styles IS NULL)
      ON CONFLICT(player,item) DO NOTHING`).bind(player,id,item.price,legacyPieceFor(item)).run();
  }
  const me=await profile(db,player);
  if(!me.owned.includes(id))throw new ApiError(409,'Bạn chưa đủ điểm để mua vật phẩm này.');
  return me;
}

async function roomStyles(db,player,input){
  const set=input.set??DEFAULT_PIECES;
  await authorizeItem(db,player,set,'pieces');
  let set2d=input.set2d;
  if(set2d==null){
    // An older client sends just one set. Keep the bundled art if owned.
    const paired=items.get(legacyPortrait(set));
    set2d=paired&&(paired.price===0||await ownsPaidItem(db,player,paired))?paired.id:defaultPortrait;
  }else{
    await authorizeItem(db,player,set2d,'portraits');
  }
  return {set,set2d};
}

async function createRoom(db,player,input){
  const {set,set2d}=await roomStyles(db,player,input);
  const board=input.board??DEFAULT_BOARD;
  await authorizeItem(db,player,board,'board');
  const white=(crypto.getRandomValues(new Uint8Array(1))[0]&1)===0;
  const id=crypto.randomUUID().replaceAll('-','').slice(0,12).toUpperCase();
  await db.prepare(`INSERT INTO games(id,white,black,white_set,black_set,white_set_2d,black_set_2d,board,status,created)
    VALUES(?,?,?,?,?,?,?,?,'waiting',?)`).bind(id,white?player:null,white?null:player,
    white?set:null,white?null:set,white?set2d:null,white?null:set2d,board,Date.now()).run();
  return ownGame(await loadRoom(db,id),player);
}

async function join(db,player,id,input){
  const before=await loadRoom(db,id);
  if(!before)throw new ApiError(404,'Mã phòng không tồn tại.');
  if(before.white===player||before.black===player)return ownGame(before,player);
  if(before.status!=='waiting')throw new ApiError(409,'Phòng đã bắt đầu hoặc đã đóng.');
  const {set,set2d}=await roomStyles(db,player,input);
  const slot=before.white===null?'white':'black';
  const joined=await db.prepare(`UPDATE games SET ${slot}=?, ${slot}_set=?,${slot}_set_2d=?,status='active'
    WHERE id=? AND status='waiting' AND ${slot} IS NULL`).bind(player,set,set2d,id).run();
  if(!joined.meta.changes)throw new ApiError(409,'Phòng vừa có người khác tham gia.');
  return ownGame(await loadRoom(db,id),player);
}

async function updateRoom(db,player,id,action,input){
  const room=ownGame(await loadRoom(db,id),player);
  let changed;
  if(action==='cancel'){
    changed=await db.prepare("UPDATE games SET status='cancelled' WHERE id=? AND status='waiting'").bind(id).run();
  }else if(action==='resign'){
    const winner=room.color==='w'?'b':'w';
    changed=await db.prepare("UPDATE games SET result=?,status='finished' WHERE id=? AND status='active'").bind(winner,id).run();
  }else{
    if(room.status!=='active')throw new ApiError(409,'Ván chưa bắt đầu hoặc đã kết thúc.');
    if(input.ply!==room.moves.length)throw new ApiError(409,'Bàn cờ đã thay đổi. Hãy đồng bộ lại.');
    const chess=new Chess();
    for(const move of room.moves)chess.move(move);
    if(chess.turn()!==room.color)throw new ApiError(409,'Chưa đến lượt bạn.');
    if(typeof input.from!=='string'||typeof input.to!=='string')throw new ApiError(400,'Ô đi hoặc ô đến không hợp lệ.');
    let move;
    try{move=chess.move({from:input.from,to:input.to,promotion:input.promotion});}
    catch{throw new ApiError(400,'Nước đi không hợp lệ.');}
    const result=chess.isCheckmate()?room.color:chess.isDraw()?'draw':null;
    changed=await db.prepare(`UPDATE games SET moves=?,ply=ply+1,status=?,result=?
      WHERE id=? AND ply=? AND status='active'`).bind(JSON.stringify([...room.moves,move.san]),
      result?'finished':'active',result,id,input.ply).run();
  }
  if(!changed.meta.changes)throw new ApiError(409,'Trạng thái ván đấu đã thay đổi.');
  return ownGame(await loadRoom(db,id),player);
}

export async function api(request,env,player){
  try{
    if(!player)throw new ApiError(401,'Hãy đăng nhập để chơi online.');
    const url=new URL(request.url),path=url.pathname;
    const db=env.DB.withSession?env.DB.withSession('first-primary'):env.DB;
    if(request.method==='GET'&&path==='/api/me')return json(await profile(db,player));
    const match=path.match(/^\/api\/games\/([a-f0-9]{12})(?:\/(join|move|resign|cancel))?$/i);
    const id=match?.[1].toUpperCase(),action=match?.[2];
    if(request.method==='GET'&&id&&!action)return json(ownGame(await loadRoom(db,id),player));
    if(request.method!=='POST')throw new ApiError(404,'Không tìm thấy yêu cầu.');
    const origin=request.headers.get('Origin');
    if(origin&&origin!==url.origin)throw new ApiError(403,'Nguồn yêu cầu không hợp lệ.');
    if(request.headers.get('Content-Type')?.split(';')[0].trim()!=='application/json')
      throw new ApiError(415,'Dữ liệu cần ở định dạng JSON.');
    let input;
    try{input=await request.json();}catch{throw new ApiError(400,'Dữ liệu JSON không hợp lệ.');}
    if(!input||typeof input!=='object'||Array.isArray(input))throw new ApiError(400,'Dữ liệu không hợp lệ.');
    if(path==='/api/shop')return json(await buy(db,player,input.item));
    if(path==='/api/games')return json(await createRoom(db,player,input),201);
    if(id&&action==='join')return json(await join(db,player,id,input));
    if(id&&action)return json(await updateRoom(db,player,id,action,input));
    throw new ApiError(404,'Không tìm thấy yêu cầu.');
  }catch(error){
    if(error instanceof ApiError)return json({error:error.message},error.status);
    console.error('Monarch storage request failed',error?.message);
    return json({error:'Máy chủ chưa thể xử lý yêu cầu. Vui lòng thử lại.'},503);
  }
}
