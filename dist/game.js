import {Chess} from './chess.js';
import {createBoard} from './board.js';

const byId=id=>document.getElementById(id);
const game=new Chess(), mode=byId('mode'), dialog=byId('promotion'), flat=byId('flat'), scene=byId('scene');
const glyph={w:'♙♘♗♖♕♔',b:'♟♞♝♜♛♚'}, names={p:'Tốt',n:'Mã',b:'Tượng',r:'Xe',q:'Hậu',k:'Vua'};
let selected=null, legal=[], flipped=false, flatView=false, pending=null, timer, board3d;
const computerTurn=()=>mode.value==='cpu'&&game.turn()==='b'&&!game.isGameOver();

try {
  board3d=createBoard(scene,choose);
} catch {
  flatView=true;
  byId('toggle').hidden=true;
}
const grid=document.createElement('div');
grid.className='grid';
flat.append(grid);

function choose(square){
  if(!square||pending||game.isGameOver()||computerTurn())return;
  const choices=legal.filter(move=>move.to===square);
  if(choices.length){
    if(choices[0].promotion){
      pending={from:selected,to:square};
      dialog.returnValue='';
      dialog.showModal();
    }else play({from:selected,to:square});
    return;
  }
  selected=game.get(square)?.color===game.turn()&&square!==selected?square:null;
  legal=selected?game.moves({square:selected,verbose:true}):[];
  draw();
}
dialog.addEventListener('close',()=>{
  const move=pending;
  pending=null;
  if(move&&['q','r','b','n'].includes(dialog.returnValue))play({...move,promotion:dialog.returnValue});
});
function play(move){
  game.move(move);
  selected=null;legal=[];
  draw();
  if(computerTurn())timer=setTimeout(reply,300);
}
const value={p:100,n:320,b:330,r:500,q:900,k:0};
function score(){
  if(game.isCheckmate())return game.turn()==='w'?100000:-100000;
  if(game.isDraw())return 0;
  return game.board().flat().reduce((total,p)=>{
    if(!p)return total;
    const x=p.square.charCodeAt(0)-97, y=Number(p.square[1])-1;
    const center=7-Math.abs(3.5-x)-Math.abs(3.5-y);
    const bonus=p.type==='p'?(p.color==='w'?y:7-y)*5:p.type==='k'?0:center*4;
    return total+(p.color==='b'?1:-1)*(value[p.type]+bonus);
  },0);
}
function reply(){
  if(!computerTurn())return;
  let best, bestScore=-Infinity;
  for(const move of game.moves({verbose:true})){
    game.move(move);
    let worst=Infinity;
    const replies=game.moves({verbose:true});
    if(!replies.length)worst=score();
    for(const response of replies){
      game.move(response);worst=Math.min(worst,score());game.undo();
      if(worst<bestScore)break;
    }
    game.undo();
    const adjusted=worst+Math.random()*.8;
    if(adjusted>bestScore){bestScore=adjusted;best=move;}
  }
  if(best)play(best);
}
function reset(){
  clearTimeout(timer);
  pending=null;
  if(dialog.open)dialog.close();
  game.reset();selected=null;legal=[];draw();
}
function draw(){
  const board=game.board(), targets=new Set(legal.map(m=>m.to)), history=game.history({verbose:true}), previous=history.at(-1);
  const last=previous?new Set([previous.from,previous.to]):null;
  scene.hidden=flatView;
  flat.hidden=!flatView;
  const toggle=byId('toggle');
  toggle.textContent=flatView?'3D':'2D';
  toggle.setAttribute('aria-pressed',String(flatView));
  if(!flatView){
    board3d.resize();
    board3d.update(board,selected,targets,last);
  }else{
    const focused=document.activeElement?.dataset.square;
    const cells=[];
    for(let row=0;row<8;row++)for(let col=0;col<8;col++){
      const r=flipped?7-row:row,c=flipped?7-col:col;
      const square='abcdefgh'[c]+(8-r), p=board[r][c], button=document.createElement('button');
      button.dataset.square=square;
      button.classList.toggle('ivory',(r+c)%2===0);
      button.classList.toggle('white',p?.color==='w');
      button.classList.toggle('selected',selected===square);
      button.classList.toggle('target',targets.has(square));
      button.setAttribute('aria-label',square+(p?' '+names[p.type]+(p.color==='w'?' trắng':' đen'):'')+(targets.has(square)?', nước đi hợp lệ':''));
      button.setAttribute('aria-pressed',String(selected===square));
      button.textContent=p?glyph[p.color]['pnbrqk'.indexOf(p.type)]:'';
      button.addEventListener('click',()=>choose(square));
      cells.push(button);
    }
    grid.replaceChildren(...cells);
    cells.find(cell=>cell.dataset.square===focused)?.focus();
  }
  const white=game.turn()==='w';
  byId('indicator').textContent=white?'♔':'♚';
  byId('turn').textContent=game.isCheckmate()?(white?'Đen thắng':'Trắng thắng'):game.isDraw()?'Hòa cờ':white?'Lượt Trắng':'Lượt Đen';
  byId('state').textContent=game.isCheckmate()?'Chiếu hết':game.isStalemate()?'Hết nước đi hợp lệ':game.isThreefoldRepetition()?'Lặp lại thế cờ ba lần':game.isInsufficientMaterial()?'Không đủ quân để chiếu hết':game.isDraw()?'Luật 50 nước':game.isCheck()?'Đang bị chiếu':computerTurn()?'Máy đang suy nghĩ…':'Ván đấu đang diễn ra';
  byId('undo').disabled=!history.length;
  const log=byId('history');
  log.replaceChildren();
  if(!history.length){
    const empty=document.createElement('p');empty.textContent='Chưa có nước đi.';log.append(empty);
  }
  for(let i=0;i<history.length;i+=2){
    const row=document.createElement('div');row.className='row';
    for(const text of [String(i/2+1)+'.',history[i].san,history[i+1]?.san??'']){
      const cell=document.createElement('span');cell.textContent=text;row.append(cell);
    }
    log.append(row);
  }
  log.scrollTop=log.scrollHeight;
}
mode.addEventListener('change',reset);
byId('reset').addEventListener('click',reset);
byId('undo').addEventListener('click',()=>{
  clearTimeout(timer);
  game.undo();
  if(mode.value==='cpu'&&game.turn()==='b')game.undo();
  selected=null;legal=[];draw();
});
byId('flip').addEventListener('click',()=>{flipped=!flipped;board3d?.orient(flipped,!flatView);if(flatView)draw();});
byId('toggle').addEventListener('click',()=>{flatView=!flatView;draw();});
board3d?.orient(false,false);
draw();
