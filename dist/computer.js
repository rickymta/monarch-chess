import {Chess} from './chess.js';

const game=new Chess();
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
function chooseReply(){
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
  return best&&{from:best.from,to:best.to,promotion:best.promotion};
}

self.addEventListener('message',({data:{id,history}})=>{
  game.reset();
  for(const move of history)game.move(move);
  self.postMessage({id,move:chooseReply()});
});
