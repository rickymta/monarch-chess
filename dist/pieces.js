import * as T from 'three';

const heights = {k:1.05,q:.99,b:.93,n:.90,r:.83,p:.76};

export function createPieces() {
  const material=(color,roughness,metalness)=>new T.MeshStandardMaterial({color,roughness,metalness});
  const palettes={
    w:[material(0xeee0bd,.32,.13),material(0xe1a747,.28,.52),material(0x644436,.54,.16),material(0x963949,.31,.22)],
    b:[material(0x173b36,.35,.22),material(0xc29358,.31,.49),material(0x18131d,.48,.19),material(0x2cad89,.30,.25)]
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
    function block(w,h,d,x,y,z,tone=0){
      add(new T.BoxGeometry(w,h,d).translate(x,y,z),tone);
    }
    function relief(points,depth,z,tone=0){
      const face=new T.Shape();
      points.forEach(([x,y],i)=>i?face.lineTo(x,y):face.moveTo(x,y));
      face.closePath();
      add(new T.ExtrudeGeometry(face,{depth,bevelEnabled:true,bevelThickness:.011,bevelSize:.009,bevelSegments:2})
        .translate(0,0,z),tone);
    }
    function jewel(x,y,z,r,scaleY=1) {
      add(new T.OctahedronGeometry(r).scale(1,scaleY,.64).translate(x,y,z),3);
    }
    const base=type==='p'?.256:.267;
    rings([[0,0],[0,base-.014],[.025,base],[.058,base],[.075,base-.018],[.094,base-.024],[.094,0]]);
    rings([[.025,base-.004],[.034,base+.003],[.046,base+.003],[.051,base-.005]],8,0,1);

    rings([[.063,base-.003],[.068,base-.002],[.076,base-.013],[.08,base-.024]],8,0,1);
    for(const side of [-1,1]){
      add(new T.OctahedronGeometry(.024).scale(1,.65,.38).translate(0,.047,side*base),1);
    }

    if(type==='n'){
      const head=new T.Shape();
      head.moveTo(-.16,.09);
      head.bezierCurveTo(-.19,.26,-.33,.40,-.29,.59);
      head.bezierCurveTo(-.25,.72,-.13,.77,-.03,.78);
      head.lineTo(-.012,.87);head.lineTo(.067,.89);head.lineTo(.065,.78);
      head.bezierCurveTo(.18,.73,.16,.62,.28,.51);
      head.lineTo(.29,.45);head.lineTo(.23,.40);head.lineTo(.145,.43);
      head.bezierCurveTo(.082,.51,.01,.53,.008,.44);
      head.bezierCurveTo(.03,.30,.13,.22,.15,.09);
      head.closePath();
      add(new T.ExtrudeGeometry(head,{depth:.19,bevelEnabled:true,bevelSegments:3,bevelSize:.021,bevelThickness:.025,curveSegments:12})
        .translate(0,0,-.095));
      for(const side of [-1,1]){
        const z=side*.119;
        line([[-.185,.164,z],[-.077,.177,z],[.05,.221,z],[.113,.253,z]],.014);
        jewel(-.086,.23,z,.035);

        line([[-.175,.18,z],[-.147,.32,z],[-.241,.51,z],[-.176,.684,z],[-.056,.768,z]],.017);
        line([[-.07,.20,z],[-.05,.33,z],[-.164,.50,z],[-.107,.66,z]],.011);
        line([[.088,.655,z],[.112,.665,z],[.141,.645,z]],.011,2);
        line([[.195,.464,z],[.238,.469,z]],.012,2);
      }
    }else if(type==='r'){
      rings([[.082,0],[.082,.238],[.15,.238],[.203,.210],[.26,.174],
        [.569,.167],[.607,.224],[.675,.231],[.731,.231],[.731,.15],[.62,.15],[.62,0]],8);
      for(let i=0;i<8;i++){
        const a=i*Math.PI/4;
        add(new T.BoxGeometry(.101,.096,.086).translate(0,height-.048,.183).rotateY(a));
      }
      for(const y of [.246,.317,.388,.459,.530,.688]){
        const radius=y>=.688?.231:y===.246?.188:.172;
        rings([[y,radius-.006],[y+.007,radius+.004],[y+.012,radius-.004]],8,0,y===.246||y===.688?1:2);
      }
      for(const side of [-1,1]){
        add(new T.BoxGeometry(.070,.123,.012).translate(0,.473,side*.169),2);
        line([[-.046,.415,side*.177],[-.046,.518,side*.177],[0,.569,side*.169],
          [.046,.518,side*.177],[.046,.415,side*.177]],.009);
        jewel(0,.188,side*.218,.039,.92);
        add(new T.SphereGeometry(.035,12,8,0,Math.PI*2,0,Math.PI/2).scale(1,1,.25).translate(0,.535,side*.174),2);
      }
    }else if(type==='p'){
      // The low, forward shield leaves a separate silhouette for the helmet.
      rings([[.085,0],[.085,.166],[.16,.178],[.36,.16],[.45,.218,.026],
        [.515,.146],[.548,.105],[.548,0]],4);
      rings([[.485,0],[.485,.103],[.56,.129],[.627,.126],[.70,.102,.019],
        [height,.004],[height,0]],4);
      line([[0,.52,.128],[0,.61,.137],[0,.69,.109],[0,.748,.032]],.013);
      line([[-.09,.604,.095],[0,.584,.134],[.09,.604,.095]],.014,2);
      const shield=[[-.161,.464],[-.11,.453],[0,.488],[.11,.453],[.161,.464],
        [.128,.306],[.066,.226],[0,.186],[-.066,.226],[-.128,.306]];
      relief(shield,.034,.143,1);
      relief(shield.map(([x,y])=>[x*.77,.339+(y-.339)*.77]),.016,.182);
      relief([[0,.435],[.054,.369],[0,.299],[-.054,.369]],.013,.198,1);
      jewel(0,.370,.218,.034,1.32);
    }else{
      const shoulder=type==='k'?.65:type==='q'?.61:.57;
      const width=type==='k'?.227:type==='q'?.186:.198;
      rings([[.085,0],[.085,.223],[.118,.213,.023],[.29,.155,.046],
        [.45,.121,.035],[shoulder-.072,.136,.024],[shoulder,width,.056,.024],
        [shoulder+.038,.113],[shoulder+.073,.077],[shoulder+.073,0]],6);
      for(const side of [-1,1]){
        line([[side*.159,.115,.157],[side*.102,.289,.126],[side*.067,.454,.111],
          [side*.178,shoulder-.015,.105]],.012);
        line([[side*.148,.128,-.164],[side*.119,.287,-.128],[side*.120,.451,-.108],
          [side*.17,shoulder-.010,-.108]],.010);
        jewel(side*(width-.025),shoulder+.003,.093,.031,.72);
      }
      rings([[shoulder+.018,0],[shoulder+.018,.071],[shoulder+.069,.092],[shoulder+.165,.088],
        [shoulder+.20,.047],[shoulder+.20,0]],5);
      if(type==='b'){
        rings([[.696,0],[.696,.102],[.766,.122,.02],[.83,.106,.024],[height,.002],[height,0]],4);
        line([[-.06,.715,.088],[0,.757,.127],[.056,.819,.089]],.012,2);
        relief([[-.054,.53],[.054,.53],[.042,.311],[0,.264],[-.042,.311]],.018,.121,1);
        jewel(0,.493,.148,.035,1.3);
      }else{
        const rim=type==='k'?.132:.127, y=height-.084;
        rings([[y-.057,.068],[y-.053,.104],[y,rim,.018,.018],[y+.014,rim+.006,.016,.071],
          [y+.013,rim-.021,.017,.066],[y-.032,.063],[y-.039,0]],type==='k'?6:5,0,1);
        if(type==='k'){
          relief([[0,.164],[-.033,.22],[-.021,.51],[.021,.51],[.033,.22]],.026,.150,1);
          block(.147,.036,.036,0,.532,.156,1);
          block(.032,.080,.035,0,.579,.156,2);
          jewel(0,.536,.180,.035,.9);
          block(.035,.130,.037,0,.981,0,1);
          block(.105,.032,.036,0,1.012,0,1);
        }else{
          relief([[0,.575],[.065,.525],[0,.443],[-.065,.525]],.016,.116,1);
          jewel(0,.525,.143,.041,1.2);
          line([[-.191,.607,.056],[-.109,.497,.116],[0,.447,.129],
            [.109,.497,.116],[.191,.607,.056]],.012);
        }
      }
    }
    // A cut brass plinth and a band of alternating enamel lozenges
    // carry the heraldic motif around the full circumference.
    rings([[.077,base-.024],[.086,base-.007,.022],[.105,base-.016,.022],[.115,base-.039]],8,0,1);
    for(let i=0;i<8;i++){
      const a=i*Math.PI/4;
      add(new T.OctahedronGeometry(.021).scale(1,.65,.38)
        .translate(0,.091,base-.009).rotateY(a),3);
    }
    if(type==='k'||type==='q'||type==='b'){
      const mantle=type==='k'?.65:type==='q'?.61:.57;
      for(let i=0;i<7;i++){
        const a=Math.PI*.55+i*Math.PI*.15;
        const fold=new T.Shape();
        fold.moveTo(-.038,.133);fold.quadraticCurveTo(-.017,.36,-.028,mantle);
        fold.lineTo(.029,mantle);fold.quadraticCurveTo(.014,.36,.042,.142);
        fold.lineTo(0,.109);fold.closePath();
        const cloth=new T.ExtrudeGeometry(fold,{depth:.016,bevelEnabled:false});
        const vertices=cloth.getAttribute('position');
        for(let j=0;j<vertices.count;j++){
          const t=(vertices.getY(j)-.11)/(mantle-.11);
          vertices.setZ(j,vertices.getZ(j)+.215-.076*Math.sin(Math.PI*t)-.043*t);
        }
        cloth.computeVertexNormals();
        add(cloth.rotateY(a),i%3===0?1:0);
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
      for(const tone of [0,1,2,3]){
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
    group.rotation.y=(color==='w'?0:Math.PI)+(type==='n'?-.38:0);
    return group;
  };
}
