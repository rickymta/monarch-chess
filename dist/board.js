import * as T from 'three';
export function createBoard(container, choose) {
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(34, 1, .1, 100);
  const renderer = new T.WebGLRenderer({alpha:true,antialias:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  container.append(renderer.domElement);
  scene.add(new T.HemisphereLight(0xffe4c1,0x9c6074,2.6));
  const light = new T.DirectionalLight(0xffdbab,3.2);
  light.position.set(-5,10,4);
  light.castShadow=true;
  light.shadow.mapSize.set(1024,1024);
  Object.assign(light.shadow.camera,{left:-7,right:7,top:7,bottom:-7});
  light.shadow.normalBias=.035;
  scene.add(light);
  const rim = new T.DirectionalLight(0xd6acff,1.5);
  rim.position.set(4,5,-6);
  scene.add(rim);
  const material = (color,metalness=.15,roughness=.38) => new T.MeshStandardMaterial({color,metalness,roughness});
  const gold=material(0xb57c36,.65), wood=material(0x472221), pearl=material(0xf1d4a0,.19), onyx=material(0x321b29,.32), silver=material(0x9c6d77,.48);
  const squares=[], pieces=new T.Group(), labels=new T.Group();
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
  const profiles={
    p:[[.21,0],[.22,.06],[.19,.13],[.11,.19],[.085,.36],[.13,.41],[.125,.46],[.07,.47]],
    n:[[.27,0],[.28,.07],[.24,.15],[.15,.24],[.15,.34],[.19,.42]],
    b:[[.255,0],[.265,.07],[.22,.15],[.14,.24],[.105,.47],[.175,.54],[.15,.62],[.08,.64]],
    r:[[.27,0],[.28,.07],[.24,.15],[.17,.22],[.17,.56],[.25,.64],[.25,.74],[.18,.74],[.18,.57]],
    q:[[.28,0],[.29,.07],[.24,.15],[.15,.25],[.12,.52],[.18,.65],[.23,.82],[.11,.85]],
    k:[[.29,0],[.30,.07],[.25,.16],[.15,.26],[.125,.57],[.2,.68],[.23,.80],[.13,.87]]
  };
  function lathe(points){return new T.LatheGeometry([[0,points[0][1]],...points,[0,points.at(-1)[1]]].map(([x,y])=>new T.Vector2(x,y)),32);}
  const sphere=new T.SphereGeometry(1,20,16);
  function ornament(parent,mat,x,y,z,sx,sy=sx,sz=sx){const m=mesh(parent,sphere,mat,x,y,z);m.scale.set(sx,sy,sz);return m;}
  function piece(p,x,z){
    const g=new T.Group();
    g.position.set(x,.043,z);
    g.rotation.y=p.color==='w'?0:Math.PI;
    g.userData.square=p.square;
    pieces.add(g);
    const body=p.color==='w'?pearl:onyx, trim=p.color==='w'?gold:silver;
    mesh(g,lathe(profiles[p.type]),body,0,0,0);
    mesh(g,lathe([[.23,.093],[.247,.103],[.235,.122]]),trim,0,0,0);
    switch(p.type){
      case 'p': ornament(g,body,0,.555,0,.126);break;
      case 'r':
        for(let i=0;i<8;i++){const a=i*Math.PI/4;const tooth=box(g,trim,.09,.12,.105,Math.sin(a)*.207,.79,Math.cos(a)*.207);tooth.rotation.y=a;}
        break;
      case 'b':{
        const mitre=ornament(g,body,0,.72,0,.139,.205,.133);
        mitre.rotation.z=-.13;
        const band=box(g,trim,.026,.23,.013,0,.765,.126);band.rotation.z=-.58;
        ornament(g,trim,0,.934,0,.048);break;
      }
      case 'q':
        for(let i=0;i<7;i++){const a=i*2*Math.PI/7;ornament(g,trim,Math.sin(a)*.187,.855,Math.cos(a)*.187,.051);}
        ornament(g,body,0,.861,0,.12);
        ornament(g,trim,0,.983,0,.059);break;
      case 'k':
        box(g,trim,.07,.28,.075,0,1,0);
        box(g,trim,.25,.067,.075,0,1.045,0);break;
      case 'n':{
        const outline=new T.Shape();
        outline.moveTo(-.19,.36);outline.quadraticCurveTo(-.23,.61,-.08,.76);
        outline.lineTo(-.09,1);outline.lineTo(.04,.91);outline.lineTo(.13,.94);
        outline.lineTo(.12,.79);outline.lineTo(.29,.64);outline.lineTo(.26,.54);
        outline.lineTo(.10,.53);outline.lineTo(.045,.62);outline.lineTo(.08,.37);outline.closePath();
        const head=new T.ExtrudeGeometry(outline,{depth:.15,bevelEnabled:true,bevelThickness:.034,bevelSize:.03,bevelSegments:3,steps:1,curveSegments:12});
        mesh(g,head,body,0,0,-.075);
        for(const side of [-1,1])ornament(g,trim,.092,.753,side*.105,.026);
        break;
      }
    }
  }
  const hit=new T.Raycaster(), pointer=new T.Vector2();
  renderer.domElement.addEventListener('click',event=>{
    const bounds=renderer.domElement.getBoundingClientRect();
    pointer.set((event.clientX-bounds.left)/bounds.width*2-1,1-(event.clientY-bounds.top)/bounds.height*2);
    hit.setFromCamera(pointer,camera);
    const result=hit.intersectObjects([...pieces.children,...squares],true)[0];
    if(result) choose(result.object.userData.square ?? result.object.parent.userData.square);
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
  let flipped=false, angle=0, frame=0, distance=17;
  function render(){
    camera.position.set(Math.sin(angle)*distance*.70,distance*.72,Math.cos(angle)*distance*.70);
    camera.lookAt(0,0,0);
    renderer.render(scene,camera);
  }
  function resize(){
    const {clientWidth:w,clientHeight:h}=container;
    if(!w||!h)return;
    camera.aspect=w/h;camera.updateProjectionMatrix();
    distance=Math.max(16.5,18.4/camera.aspect);
    renderer.setSize(w,h,false);render();
  }
  new ResizeObserver(resize).observe(container);
  function clear(group){
    for(const item of [...group.children]){
      item.traverse(o=>{if(o.geometry!==sphere)o.geometry?.dispose();if(group===labels)o.material?.dispose();});
      group.remove(item);
    }
  }
  function orient(next,animate=true){
    flipped=next;
    clear(labels);
    for(let i=0;i<8;i++){
      label('abcdefgh'[i],i-3.5,flipped?-4.17:4.17);
      label(String(8-i),flipped?4.17:-4.17,i-3.5);
    }
    if(flipped) for(const m of labels.children)m.rotateZ(Math.PI);
    cancelAnimationFrame(frame);
    const start=angle, end=flipped?Math.PI:0, t0=performance.now();
    function step(now){
      const t=Math.min((now-t0)/360,1);
      angle=start+(end-start)*(t*t*(3-2*t));render();
      if(t<1)frame=requestAnimationFrame(step);
    }
    if(animate&&!matchMedia('(prefers-reduced-motion: reduce)').matches)frame=requestAnimationFrame(step);
    else{angle=end;render();}
  }
  let boardKey;
  return {resize,orient,update(board,selected,targets,last){
    const key=board.flat().map(p=>p?p.color+p.type:'-').join('');
    if(key!==boardKey){
      boardKey=key;clear(pieces);
      board.forEach((row,r)=>row.forEach((p,c)=>{if(p)piece(p,c-3.5,r-3.5);}));
    }
    for(const tile of squares){
      const {square,color}=tile.userData;
      tile.material.color.setHex(square===selected?0xedbd57:targets.has(square)?0xb29145:last?.has(square)?0xaa794c:color);
      tile.material.emissive.setHex(targets.has(square)?0x392709:0);
    }
    render();
  }};
}
