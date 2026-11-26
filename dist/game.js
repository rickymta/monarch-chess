import {Chess} from './chess.js';
import {createBoard} from './board.js';
import {portrait} from './portraits.js';

const byId=id=>document.getElementById(id);
const game=new Chess(), mode=byId('mode'), dialog=byId('promotion'), flat=byId('flat'), scene=byId('scene');
const names={p:'Tốt',n:'Mã',b:'Tượng',r:'Xe',q:'Hậu',k:'Vua'};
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
      for(const button of dialog.querySelectorAll('form button')){
        button.replaceChildren(portrait(button.value,game.turn()));
      }
      dialog.returnValue='';
      dialog.showModal();
    }else play({from:selected,to:square});
    return;
  }
  selected=game.get(square)?.color===game.turn()&&square!==selected?square:null;
  legal=selected?game.moves({square:selected,verbose:true}):[];
  draw();
}
byId('cancel-promotion').addEventListener('click',()=>dialog.close(''));
dialog.addEventListener('close',()=>{
  const move=pending;
  pending=null;
  if(move&&['q','r','b','n'].includes(dialog.returnValue))play({...move,promotion:dialog.returnValue});
});
function play(move){
  const played=game.move(move);
  selected=null;legal=[];
  draw(played);
  if(computerTurn())timer=setTimeout(reply,340);
}
const worker=new Worker(new URL('./computer.js',import.meta.url),{type:'module'});
let requestId=0;
function reply(){
  if(computerTurn())worker.postMessage({id:++requestId,history:game.history()});
}
worker.addEventListener('message',({data:{id,move}})=>{
  if(id===requestId&&move&&computerTurn())play(move);
});
function cancelReply(){
  clearTimeout(timer);
  requestId++;
}
function reset(){
  cancelReply();
  pending=null;
  if(dialog.open)dialog.close();
  game.reset();selected=null;legal=[];draw();
}
function draw(move){
  const board=game.board(), targets=new Set(legal.map(m=>m.to)), history=game.history({verbose:true}), previous=history.at(-1);
  const last=previous?new Set([previous.from,previous.to]):null;
  const viewChanged=scene.hidden!==flatView;
  scene.hidden=flatView;
  flat.hidden=!flatView;
  const toggle=byId('toggle');
  toggle.textContent=flatView?'3D':'2D';
  toggle.setAttribute('aria-pressed',String(flatView));
  if(viewChanged&&!flatView)board3d.resize();
  board3d?.update(board,selected,targets,last,move,game.turn());
  if(flatView){
    const focused=document.activeElement?.dataset.square;
    const cells=[];
    for(let row=0;row<8;row++)for(let col=0;col<8;col++){
      const r=flipped?7-row:row,c=flipped?7-col:col;
      const square='abcdefgh'[c]+(8-r), p=board[r][c], button=document.createElement('button');
      button.dataset.square=square;
      button.classList.toggle('ivory',(r+c)%2===0);
      button.classList.toggle('last',Boolean(last?.has(square)));
      button.classList.toggle('occupied',Boolean(p));
      if(col===0)button.dataset.rank=String(8-r);
      if(row===7)button.dataset.file='abcdefgh'[c];
      button.classList.toggle('selected',selected===square);
      button.setAttribute('aria-label',square+(p?' '+names[p.type]+(p.color==='w'?' trắng':' đen'):'')+(targets.has(square)?', nước đi hợp lệ':''));
      button.setAttribute('aria-pressed',String(selected===square));
      if(p)button.append(portrait(p.type,p.color));
      if(targets.has(square)){
        const marker=document.createElement('i');
        marker.setAttribute('aria-hidden','true');
        button.append(marker);
      }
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
  cancelReply();
  game.undo();
  if(mode.value==='cpu'&&game.turn()==='b')game.undo();
  selected=null;legal=[];draw();
});
byId('flip').addEventListener('click',()=>{flipped=!flipped;board3d?.orient(flipped,!flatView);if(flatView)draw();});
byId('toggle').addEventListener('click',()=>{flatView=!flatView;draw();});
board3d?.orient(false,false);
draw();
