import * as T from 'three';
import {createPieces as emerald} from './pieces.js';
import {createPieces as classic} from './sets/classic.js';
import {createPieces as spires} from './sets/spires.js';
import {createPieces as lotus} from './sets/lotus.js';
import {createPieces as guard} from './sets/guard.js';
import {createPieces as regalia} from './sets/regalia.js';
import {DEFAULT_PIECES,DEFAULT_BOARD} from './catalog.js';

const factories={classic,spires,guard,regalia,emerald,lotus};
const boardFinishes={
  terracotta:{light:0xe7ccc1,dark:0x99594d,frame:0x5a3029,trim:0xba8062},
  royal:{light:0xd0ae79,dark:0x6f3841,frame:0x472221,trim:0xb57c36},
  forest:{light:0xd7cba4,dark:0x315b4c,frame:0x1d342b,trim:0xb79955},
  midnight:{light:0xcac2cf,dark:0x465474,frame:0x272b42,trim:0xaba8ba}
};
export function createBoard(container, choose) {
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(34, 1, .1, 100);
  const renderer = new T.WebGLRenderer({alpha:true,antialias:true});
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.12;
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.type = T.PCFShadowMap;
  container.append(renderer.domElement);
  scene.add(new T.HemisphereLight(0xffebd2,0x88758d,2.30));
  const light = new T.DirectionalLight(0xffe1b7,3.1);
  light.position.set(-5,10,4);
  light.castShadow=true;
  light.shadow.mapSize.set(1024,1024);
  Object.assign(light.shadow.camera,{left:-7,right:7,top:7,bottom:-7});
  light.shadow.normalBias=.035;
  scene.add(light);
  const rim = new T.DirectionalLight(0xe4d6ff,2.25);
  rim.position.set(4,5,-6);
  scene.add(rim);
  const material = (color,metalness=.15,roughness=.38) => new T.MeshStandardMaterial({color,metalness,roughness});
  const gold=material(0xb57c36,.65), wood=material(0x472221);
  const squares=[], pieces=new T.Group(), labels=new T.Group();
  const builders=new Map(), occupied=new Map(), motions=new Map();
  let appearance={w:DEFAULT_PIECES,b:DEFAULT_PIECES,board:DEFAULT_BOARD};
  scene.add(pieces,labels);
  function mesh(parent,geometry,mat,x,y,z,shadow=true) {
    const m=new T.Mesh(geometry,mat);
    m.position.set(x,y,z);
    m.castShadow=shadow;
    m.receiveShadow=true;
    parent.add(m);
    return m;
  }
  const box=(parent,mat,w,h,d,x,y,z,shadow)=>mesh(parent,new T.BoxGeometry(w,h,d),mat,x,y,z,shadow);
  box(scene,wood,8.84,.43,8.84,0,-.30,0,false);
  box(scene,gold,8.72,.075,8.72,0,-.08,0,false);
  box(scene,wood,8.6,.08,8.6,0,-.035,0,false);
  box(scene,gold,8.54,.035,8.54,0,-.49,0,false);
  for(let r=0;r<8;r++) for(let c=0;c<8;c++){
    const color=(r+c)%2?0x6f3841:0xd0ae79;
    const tile=box(scene,material(color,.10,.5),.997,.075,.997,c-3.5,0,r-3.5,false);
    tile.userData={square:'abcdefgh'[c]+(8-r),color};
    squares.push(tile);
  }
  const surface=.043;
  const squarePosition=square=>new T.Vector3(square.charCodeAt(0)-100.5,surface,4.5-Number(square[1]));
  function addPiece(p) {
    const set=appearance[p.color];
    if(!builders.has(set))builders.set(set,factories[set]());
    const group=builders.get(set)(p.type,p.color);
    group.userData={square:p.square,type:p.type,color:p.color};
    group.position.copy(squarePosition(p.square));
    pieces.add(group);
    return group;
  }
  function animatePiece(group,square,now) {
    group.userData.square=square;
    motions.set(group,{start:now,from:group.position.clone(),to:squarePosition(square)});
  }
  function retire(group,now) {
    group.userData.square=null;
    motions.set(group,{start:now,capture:true});
  }
  const hit=new T.Raycaster(), pointer=new T.Vector2(), boardPoint=new T.Vector3();
  const boardPlane=new T.Plane(new T.Vector3(0,1,0),-.0375);
  let targets=new Set(), turn='w';
  renderer.domElement.addEventListener('click',event=>{
    if(event.button!==0)return;
    const bounds=renderer.domElement.getBoundingClientRect();
    pointer.set((event.clientX-bounds.left)/bounds.width*2-1,1-(event.clientY-bounds.top)/bounds.height*2);
    hit.setFromCamera(pointer,camera);
    let tile;
    if(hit.ray.intersectPlane(boardPlane,boardPoint)&&Math.abs(boardPoint.x)<4&&Math.abs(boardPoint.z)<4){
      tile='abcdefgh'[Math.floor(boardPoint.x+4)]+(8-Math.floor(boardPoint.z+4));
    }
    const piece=occupied.get(tile);
    // A legal destination or the current side's pawn square remains
    // clickable even when another piece projects over part of that square.
    if(targets.has(tile)||(piece?.userData.type==='p'&&piece.userData.color===turn)){
      choose(tile);
      return;
    }
    const result=hit.intersectObjects([...occupied.values()],true)[0];
    choose(result?.object.parent.userData.square??tile);
  });
  const textures=new Map();
  function label(text,x,z){
    if(!textures.has(text)){
      const canvas=document.createElement('canvas');canvas.width=64;canvas.height=64;
      const context=canvas.getContext('2d');context.font='bold 43px Georgia';context.fillStyle='#e8c483';
      context.textAlign='center';context.textBaseline='middle';context.fillText(text,32,34);
      const texture=new T.CanvasTexture(canvas);texture.colorSpace=T.SRGBColorSpace;textures.set(text,texture);
    }
    const m=new T.Mesh(new T.PlaneGeometry(.30,.30),new T.MeshBasicMaterial({map:textures.get(text),transparent:true,depthWrite:false}));
    m.position.set(x,.046,z);m.rotation.x=-Math.PI/2;
    labels.add(m);
  }
  let angle=0, frame=0, distance=17, rotation, glowStart=null, key;
  const canvas=renderer.domElement;
  let elevation=Math.atan2(.82,.60), drag=null;
  canvas.addEventListener('contextmenu',event=>event.preventDefault());
  canvas.addEventListener('pointerdown',event=>{
    if(event.button!==2||drag)return;
    event.preventDefault();
    rotation=null;
    drag={id:event.pointerId,x:event.clientX,y:event.clientY};
    canvas.setPointerCapture(event.pointerId);
    canvas.style.cursor='grabbing';
  });
  canvas.addEventListener('pointermove',event=>{
    if(drag?.id!==event.pointerId)return;
    const sensitivity=Math.PI/Math.max(canvas.clientHeight,240);
    angle-=(event.clientX-drag.x)*sensitivity;
    elevation=T.MathUtils.clamp(elevation+(event.clientY-drag.y)*sensitivity,.28,1.49);
    drag.x=event.clientX;drag.y=event.clientY;
    schedule();
  });
  function endDrag(event){
    if(drag?.id!==event.pointerId)return;
    drag=null;
    canvas.style.cursor='';
    if(canvas.hasPointerCapture(event.pointerId))canvas.releasePointerCapture(event.pointerId);
  }
  canvas.addEventListener('pointerup',endDrag);
  canvas.addEventListener('pointercancel',endDrag);
  canvas.addEventListener('lostpointercapture',endDrag);
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const ease=t=>t*t*(3-2*t);
  const progress=(now,start,duration)=>Math.min(1,Math.max(0,(now-start)/duration));
  function render(){
    if(container.hidden)return;
    const framing=distance*(1+.27*Math.abs(Math.sin(2*angle)));
    const horizontal=framing*Math.cos(elevation);
    camera.position.set(Math.sin(angle)*horizontal,framing*Math.sin(elevation),Math.cos(angle)*horizontal);
    camera.lookAt(0,.16,0);
    renderer.render(scene,camera);
  }
  function tick(now){
    frame=0;
    if(rotation){
      const t=progress(now,rotation.start,580);
      angle=T.MathUtils.lerp(rotation.from,rotation.to,ease(t));
      if(t===1)rotation=null;
    }
    if(glowStart!==null){
      const t=ease(progress(now,glowStart,180));
      for(const tile of squares){
        const {from,to,glowFrom,glowTo}=tile.userData;
        tile.material.color.lerpColors(from,to,t);
        tile.material.emissive.lerpColors(glowFrom,glowTo,t);
      }
      if(t===1)glowStart=null;
    }
    if(motions.size)renderer.shadowMap.needsUpdate=true;
    for(const [group,motion] of motions){
      const t=progress(now,motion.start,motion.capture?215:315);
      if(motion.capture){
        group.scale.setScalar(1-.99*ease(t));
        group.position.y=surface-.09*ease(t);
        if(t===1)pieces.remove(group);
      }else{
        group.position.lerpVectors(motion.from,motion.to,ease(t));
        group.position.y+=.12*Math.sin(Math.PI*t);
      }
      if(t===1)motions.delete(group);
    }
    render();
    if(rotation||glowStart!==null||motions.size)schedule();
  }
  function schedule(){
    if(!frame)frame=requestAnimationFrame(tick);
  }
  function resize(){
    const {clientWidth:w,clientHeight:h}=container;
    if(!w||!h)return;
    camera.aspect=w/h;
    camera.updateProjectionMatrix();
    distance=Math.max(16.8,18.9/camera.aspect);
    renderer.setSize(w,h,false);
    render();
  }
  new ResizeObserver(resize).observe(container);

  function orient(flipped,animate=true){
    for(const item of [...labels.children]){
      item.geometry.dispose();item.material.dispose();labels.remove(item);
    }
    for(let i=0;i<8;i++){
      label('abcdefgh'[i],i-3.5,flipped?-4.17:4.17);
      label(String(8-i),flipped?4.17:-4.17,i-3.5);
    }
    if(flipped)for(const m of labels.children)m.rotateZ(Math.PI);
    const facing=flipped?Math.PI:0;
    const end=angle+Math.atan2(Math.sin(facing-angle),Math.cos(facing-angle));
    if(animate&&!reduced.matches){
      rotation={from:angle,to:end,start:performance.now()};
      schedule();
    }else{rotation=null;angle=end;render();}
  }

  function sync(position,move,now,animate){
    if(move&&animate){
      const moving=occupied.get(move.from);
      if(moving){
        occupied.delete(move.from);
        const captured=move.isEnPassant()?move.to[0]+move.from[1]:move.to;
        const taken=occupied.get(captured);
        if(taken){occupied.delete(captured);retire(taken,now);}
        occupied.set(move.to,moving);
        animatePiece(moving,move.to,now);
        if(move.isKingsideCastle()||move.isQueensideCastle()){
          const short=move.isKingsideCastle();
          const from=(short?'h':'a')+move.from[1], to=(short?'f':'d')+move.from[1];
          const rook=occupied.get(from);
          occupied.delete(from);
          if(rook){occupied.set(to,rook);animatePiece(rook,to,now);}
        }
      }
    }else{
      for(const [group,motion] of motions){
        if(motion.capture)pieces.remove(group);
        else group.position.copy(motion.to);
      }
      motions.clear();
    }
    for(const [square,group] of occupied){
      const p=position.get(square);
      if(!p||p.color!==group.userData.color||p.type!==group.userData.type){
        if(p&&motions.has(group)){
          const replacement=addPiece(p);
          replacement.position.copy(group.position);
          motions.set(replacement,motions.get(group));
          position.delete(square);
          occupied.set(square,replacement);
        }else occupied.delete(square);
        motions.delete(group);
        pieces.remove(group);
      }else position.delete(square);
    }
    for(const p of position.values())occupied.set(p.square,addPiece(p));
    renderer.shadowMap.needsUpdate=true;
  }

  function setAppearance({w=DEFAULT_PIECES,b=DEFAULT_PIECES,board=DEFAULT_BOARD}={}){
    const next={w:Object.hasOwn(factories,w)?w:DEFAULT_PIECES,
      b:Object.hasOwn(factories,b)?b:DEFAULT_PIECES,board:Object.hasOwn(boardFinishes,board)?board:DEFAULT_BOARD};
    if(appearance.w===next.w&&appearance.b===next.b&&appearance.board===next.board)return;
    const changed=appearance.w!==next.w||appearance.b!==next.b;
    appearance=next;
    if(changed){
      for(const [group,motion] of motions){
        if(motion.capture)pieces.remove(group);
        else group.position.copy(motion.to);
      }
      motions.clear();
      for(const [square,old] of occupied){
        pieces.remove(old);
        occupied.set(square,addPiece(old.userData));
      }
    }
    const finish=boardFinishes[next.board];
    gold.color.setHex(finish.trim);
    wood.color.setHex(finish.frame);
    for(const tile of squares){
      const label=tile.userData.square;
      const dark=(label.charCodeAt(0)-97+8-Number(label[1]))%2;
      tile.userData.color=dark?finish.dark:finish.light;
      tile.material.color.setHex(tile.userData.color);
    }
    glowStart=null;
    renderer.shadowMap.needsUpdate=true;
    render();
  }
  return {resize,orient,setAppearance,update(board,selected,legalTargets,last,move,side){
    targets=legalTargets;
    turn=side;
    const now=performance.now();
    const nextKey=board.flat().map(p=>p?p.color+p.type:'-').join('');
    const animate=!container.hidden&&!reduced.matches;
    if(nextKey!==key){
      key=nextKey;
      sync(new Map(board.flat().filter(Boolean).map(p=>[p.square,p])),move,now,animate);
    }
    for(const tile of squares){
      const data=tile.userData;
      const {square,color}=data;
      data.from=tile.material.color.clone();
      data.glowFrom=tile.material.emissive.clone();
      data.to=new T.Color(square===selected?0xe6b653:targets.has(square)?0xb29145:last?.has(square)?0xaa794c:color);
      data.glowTo=new T.Color(targets.has(square)?0x432b08:0);
      if(!animate){
        tile.material.color.copy(data.to);
        tile.material.emissive.copy(data.glowTo);
      }
    }
    glowStart=animate?now:null;
    if(animate)schedule();
    else render();
  }};
}
