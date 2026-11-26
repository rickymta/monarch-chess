import * as T from 'three';
export function createPieces(){
  const material = (color,metalness=.15,roughness=.38) => new T.MeshStandardMaterial({color,metalness,roughness});
  const gold=material(0xb57c36,.65), pearl=material(0xf1d4a0,.19), onyx=material(0x321b29,.32), silver=material(0x9c6d77,.48);
  function mesh(parent,geometry,mat,x,y,z,shadow=true) {
    const m=new T.Mesh(geometry,mat);
    m.position.set(x,y,z);
    m.castShadow=shadow;
    m.receiveShadow=true;
    parent.add(m);
    return m;
  }
  const box=(parent,mat,w,h,d,x,y,z,shadow)=>mesh(parent,new T.BoxGeometry(w,h,d),mat,x,y,z,shadow);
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
  function piece(type,color){
    const g=new T.Group();
    g.rotation.y=color==='w'?0:Math.PI;
    const body=color==='w'?pearl:onyx, trim=color==='w'?gold:silver;
    mesh(g,lathe(profiles[type]),body,0,0,0);
    mesh(g,lathe([[.23,.093],[.247,.103],[.235,.122]]),trim,0,0,0);
    switch(type){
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
    return g;
  }
  const templates=new Map();
  return (type,color)=>{
    const id=type+color;
    if(!templates.has(id))templates.set(id,piece(type,color));
    return templates.get(id).clone();
  };
}
