import * as T from 'three';

// Carved porcelain with a copper fillet and an overlapping lotus collar.
export function createPieces(){
  const material=(color,metalness,roughness)=>new T.MeshStandardMaterial({color,metalness,roughness});
  const palettes={
    w:[material(0xefe2b9,.12,.34),material(0xc7864e,.55,.30),material(0x558b78,.18,.36)],
    b:[material(0x23324c,.21,.34),material(0xc38e64,.57,.30),material(0x729c95,.21,.38)]
  };
  const cache=new Map();
  const proportions={p:[.23,.33,.12],r:[.267,.49,.151],n:[.263,.28,.125],b:[.255,.51,.101],q:[.268,.56,.107],k:[.275,.61,.116]};
  function sculpt(type,color){
    const palette=palettes[color],group=new T.Group();
    const [base,shoulder,neck]=proportions[type];
    function mesh(geometry,tone=0){
      const part=new T.Mesh(geometry,palette[tone]);
      part.castShadow=part.receiveShadow=true;
      group.add(part);
      return part;
    }
    function turn(profile,tone=0){
      return mesh(new T.LatheGeometry(profile.map(([r,y])=>new T.Vector2(r,y)),40),tone);
    }
    function orb(x,y,z,rx,ry,rz,tone=0){
      const geometry=new T.SphereGeometry(1,20,16).scale(rx,ry,rz).translate(x,y,z);
      return mesh(geometry,tone);
    }
    function plate(points,depth,tone){
      const shape=new T.Shape(points.map(([x,y])=>new T.Vector2(x,y)));
      shape.closePath();
      return mesh(new T.ExtrudeGeometry(shape,{depth,bevelEnabled:true,bevelThickness:.009,bevelSize:.008,bevelSegments:2}).translate(0,0,-depth/2),tone);
    }
    function petals(radius,y,height,count,tone){
      const profile=[new T.Vector2(0,0),new T.Vector2(.55,.18),new T.Vector2(1,.56),new T.Vector2(.67,.79),new T.Vector2(0,1)];
      for(let i=0;i<count;i++){
        const angle=i*2*Math.PI/count;
        const geometry=new T.LatheGeometry(profile,12);
        geometry.scale(radius*.41,height,radius*.21);
        geometry.rotateX(.31);geometry.translate(0,y,radius*.72);geometry.rotateY(angle);
        mesh(geometry,tone);
      }
    }
    turn([[0,0],[base*.81,0],[base,.031],[base,.062],[base*.91,.093],[base*.94,.12],[base*.76,.156],[base*.66,.18],[neck,.26],[neck*.88,shoulder-.04],[neck*1.18,shoulder],[0,shoulder]]);
    turn([[base,.048],[base*1.009,.057],[base*1.005,.066],[base*.961,.08]],1);
    petals(base*.86,.089,Math.min(.28,shoulder-.10),8,0);
    turn([[neck,shoulder-.04],[neck*1.28,shoulder-.018],[neck*1.34,shoulder],[neck*1.14,shoulder+.025],[0,shoulder+.025]],1);
    if(type==='p'){
      orb(0,.43,0,.132,.148,.132);
      petals(.112,.34,.19,5,1);
      orb(0,.575,0,.032,.044,.032,2);
    }else if(type==='r'){
      turn([[0,.48],[.153,.48],[.153,.555],[.198,.60],[.211,.63],[.211,.674],[.148,.674],[.148,.62],[0,.62]]);
      for(let i=0;i<8;i++){
        const a=Math.PI*i/4;
        const geometry=new T.CylinderGeometry(.051,.059,.108,4).rotateY(Math.PI/4).translate(0,.702,.175).rotateY(a);
        mesh(geometry);
      }
      turn([[.199,.59],[.209,.604],[.211,.614]],1);
    }else if(type==='n'){
      const horse=[[-.151,.297],[-.204,.408],[-.216,.56],[-.17,.677],[-.075,.752],[-.038,.78],[-.017,.89],[.038,.859],[.061,.799],[.136,.757],[.16,.659],[.26,.574],[.255,.523],[.194,.49],[.128,.535],[.088,.582],[.037,.581],[.012,.529],[.019,.459],[.085,.363],[.113,.299]];
      plate(horse,.138,0);
      for(const z of [-.083,.083]){
        orb(.107,.697,z,.024,.018,.016,2);
        for(let i=0;i<3;i++){
          const x=-.151+i*.035;
          const curve=new T.CatmullRomCurve3([[x,.431,z],[x-.032,.565,z],[x+.006,.692,z],[x+.063,.748,z]].map(a=>new T.Vector3(...a)));
          mesh(new T.TubeGeometry(curve,14,.009,6),1);
        }
      }
      group.rotation.y=color==='w'?-.24:Math.PI-.24;
    }else if(type==='b'){
      orb(0,.656,0,.116,.166,.112);
      petals(.098,.564,.22,4,2);
      mesh(new T.OctahedronGeometry(.071).scale(1,1.55,1).translate(0,.827,0),1);
    }else{
      turn([[0,shoulder],[.083,shoulder],[.101,shoulder+.057],[.112,shoulder+.11],[.092,shoulder+.177],[0,shoulder+.203]]);
      petals(.165,shoulder+.115,.163,type==='k'?6:8,1);
      orb(0,shoulder+.205,0,.089,.068,.089,2);
      if(type==='k'){
        mesh(new T.BoxGeometry(.036,.149,.044).translate(0,.921,0),1);
        mesh(new T.BoxGeometry(.127,.036,.044).translate(0,.943,0),1);
      }else{
        mesh(new T.OctahedronGeometry(.050).scale(1,1.36,1).translate(0,.835,0),1);
      }
    }
    return group;
  }
  return function build(type,color){
    const key=type+color;
    if(!cache.has(key))cache.set(key,sculpt(type,color));
    return cache.get(key).clone();
  };
}
