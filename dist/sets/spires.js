import * as T from 'three';

const heights = {k:1.50,q:1.33,b:1.14,n:1.04,r:.92,p:.80};
const shoulders = {k:.68,q:.64,b:.61,r:.65,p:.55};

export function createPieces() {
  const material = (color, roughness) => new T.MeshStandardMaterial({color, roughness, metalness:.09});
  const palettes = {
    w:[material(0xb6a078,.47),material(0xd9c397,.43),material(0x8c754e,.62)],
    b:[material(0x442922,.46),material(0x805443,.42),material(0x200f12,.61)]
  };
  const geometryByType = new Map();

  function shape(type) {
    const layers=[];
    const add=(geometry,tone=0)=>layers.push({geometry,tone});
    const height=heights[type];

    // Each row describes a ring. The last two fields vary its radius and
    // height across the flutes, creating the raised folds and pointed rim.
    function rings(rows, folds=6, twist=0, tone=0) {
      const sides=72, vertices=[], indices=[];
      rows.forEach(([y,r,flute=0,peak=0])=>{
        for(let i=0;i<sides;i++){
          const a=i/sides*Math.PI*2, fold=(1+Math.cos(folds*(a-y*twist)))/2;
          const radius=r+flute*(fold-.5);
          vertices.push(radius*Math.cos(a),y+peak*fold**3,radius*Math.sin(a));
        }
      });
      for(let row=0;row<rows.length-1;row++) for(let i=0;i<sides;i++){
        const a=row*sides+i,b=row*sides+(i+1)%sides;
        indices.push(a,a+sides,b,b,a+sides,b+sides);
      }
      const geometry=new T.BufferGeometry();
      geometry.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
      geometry.setIndex(indices);
      geometry.computeVertexNormals();
      add(geometry,tone);
    }
    function line(points, width=.012, tone=1) {
      const path=new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p)));
      add(new T.TubeGeometry(path,18,width,5),tone);
    }
    const polar=(a,y,r)=>[Math.cos(a)*r,y,Math.sin(a)*r];

    if(type==='n'){
      rings([[0,0],[0,.24],[.02,.28],[.08,.28],[.10,.24],[.10,0]],8,0,1);
      const head=new T.Shape();
      head.moveTo(-.18,.08);
      head.bezierCurveTo(-.15,.32,-.34,.48,-.30,.64);
      head.bezierCurveTo(-.25,.82,-.15,.90,-.025,.91);
      head.lineTo(.02,1.04);head.lineTo(.11,1.08);head.lineTo(.10,.94);
      head.bezierCurveTo(.23,.84,.19,.68,.31,.58);
      head.lineTo(.29,.49);head.lineTo(.20,.46);head.lineTo(.12,.51);
      head.bezierCurveTo(.04,.63,-.056,.62,-.022,.49);
      head.bezierCurveTo(.01,.32,.13,.20,.13,.08);
      head.closePath();
      const sculpture=new T.ExtrudeGeometry(head,{depth:.14,bevelEnabled:true,bevelSegments:3,bevelSize:.024,bevelThickness:.028,curveSegments:12});
      sculpture.translate(0,0,-.07);
      add(sculpture);
      for(const side of [-1,1]){
        for(let i=0;i<4;i++){
          const dx=i*.039,z=side*(.095+(3-i)*.008);
          line([[-.17+dx,.17,z],[-.16+dx,.38,z],[-.25+dx,.60,z],[-.18+dx,.79,z],[-.04+dx*.52,.91,z]],.014);
        }
        line([[.125,.74,side*.10],[.15,.755,side*.11],[.177,.73,side*.10]],.013,2);
        line([[.21,.53,side*.096],[.247,.55,side*.105],[.287,.55,side*.078]],.012,2);
      }
      return layers;
    }

    const base=type==='p'?.235:type==='k'?.319:.29, shoulder=height*shoulders[type];
    const twist=type==='k'?1.08:type==='p'?.35:0, waist=type==='r'?.113:.085;
    rings([[0,0],[0,base-.02],[.022,base,.040],[.065,base,.045],
      [.113,base*.90,.067],[height*.24,base*.73,.070],[height*.37,base*.49,.054],
      [shoulder*.84,waist,.037],[shoulder,waist+.011,.039],
      [shoulder+.068,base*.68,.091,.042],[shoulder+.081,waist+.029,.034],[shoulder+.102,.08],[shoulder+.102,0]],6,twist);

    for(let i=0;i<6;i++){
      const a=i*Math.PI/3;
      for(const sign of [-1,1]){
        const start=a+sign*.32;
        line([polar(start,.043,base+.017),polar(a+sign*.33+height*.24*twist,height*.24,base*.73+.015),
          polar(a+sign*.19+height*.37*twist,height*.37,base*.49+.025),
          polar(a+shoulder*twist,shoulder*.91,waist+.024),
          polar(a+sign*.19+(shoulder+.070)*twist,shoulder+.086,base*.68+.010)],.0105);
      }
    }

    if(type==='k'||type==='q'||type==='r'){
      const low=shoulder+.080, outer=type==='r'?.227:type==='q'?.245:.236, top=height-.075;
      rings([[low,0],[low,.080],[low+.032,.115,.031],
        [low+(top-low)*.50,outer*.81,.054,.018],[top,outer,.032,.075],
        [top-.012,outer-.027,.030,.074],[low+.11,.106,.020],[low+.065,.069],[low+.065,0]],type==='k'?8:6);
      const folds=type==='k'?8:6;
      for(let i=0;i<folds;i++){
        const a=i*Math.PI*2/folds;
        line([polar(a,low+.033,.131),polar(a-.23,low+(top-low)*.56,outer*.81+.016),
          polar(a,top+.053,outer+.017),polar(a+.23,low+(top-low)*.56,outer*.81+.016),polar(a,low+.033,.131)],.011);
      }
      if(type==='q'){
        rings([[low+.065,0],[low+.066,.068],[height-.125,.091],[height-.031,.055],[height,0]],6,0,2);
      }
    }else{
      const bottom=shoulder+.047, widest=type==='p'?.148:.153;
      const tip=type==='p'
        ? [[bottom+.045,.093,.032],[bottom+(height-bottom)*.60,widest,.043],[height-.055,.049,.014],[height,.003],[height,0]]
        : [[bottom+.029,.062,.021],[height-.157,.087,.025],[height-.122,widest,.051],[height-.070,.088,.028],[height,.002],[height,0]];
      rings([[bottom,0],[bottom,.059],...tip],4,type==='p'?2.3:0);
      for(let i=0;i<4;i++){
        const a=i*Math.PI/2;
        line([polar(a,bottom+.015,.079),polar(a+.19,bottom+(height-bottom)*.43,widest*.92),
          polar(a+.41,bottom+(height-bottom)*.67,widest*.96),polar(a+.52,height-.02,.027)],.010);
      }
    }
    return layers;
  }

  return function build(type,color) {
    if(!geometryByType.has(type)){
      const source=shape(type);
      const layers=[];
      // Batch each material into one draw call per piece while retaining the
      // normals of the individually sculpted surfaces.
      for(const tone of [0,1,2]){
        const matching=source.filter(layer=>layer.tone===tone);
        if(!matching.length)continue;
        const positions=[], normals=[], indices=[];
        for(const {geometry} of matching){
          const offset=positions.length/3, vertices=geometry.getAttribute('position');
          positions.push(...vertices.array);
          normals.push(...geometry.getAttribute('normal').array);
          const index=geometry.getIndex();
          if(index)for(const i of index.array)indices.push(offset+i);
          else for(let i=0;i<vertices.count;i++)indices.push(offset+i);
          geometry.dispose();
        }
        const geometry=new T.BufferGeometry();
        geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
        geometry.setAttribute('normal',new T.Float32BufferAttribute(normals,3));
        geometry.setIndex(indices);
        layers.push({geometry,tone});
      }
      geometryByType.set(type,layers);
    }
    const group=new T.Group();
    for(const {geometry,tone} of geometryByType.get(type)){
      const mesh=new T.Mesh(geometry,palettes[color][tone]);
      mesh.castShadow=true;
      mesh.receiveShadow=true;
      group.add(mesh);
    }
    if(type==='n')group.rotation.y=color==='w'?-.30:Math.PI-.30;
    return group;
  };
}
