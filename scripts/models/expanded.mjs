import * as T from '../../dist/three.module.js';
import {royalDesigns} from './royal.mjs';
import {atelierDesigns} from './atelier.mjs';

// Two design starting points. Hartwig's natural and stained pear wood and
// geometric construction suggested the interlocking Joinery set. The Met's
// stonepaste set uses throne, tusk, horse-head and chariot abstractions;
// Glazed reinterprets these cues in new proportions. All geometry is authored here.
// https://www.moma.org/collection/works/4240
// https://www.metmuseum.org/art/collection/search/452204

const designs = {
  ...royalDesigns,
  ...atelierDesigns,
  joinery:  { sculpt:joinery,  white:0xe9c791, black:0x392a2a, detail:0xa86637 },
  folded:   { sculpt:folded,   white:0xf3e5d3, black:0x333954, detail:0xbd785b },
  armillary:{ sculpt:armillary,white:0xeae0c9, black:0x183546, detail:0xb79452 },
  arcade:   { sculpt:arcade,   white:0xf0d5ab, black:0x493839, detail:0xb28061 },
  fluted:   { sculpt:fluted,   white:0xf5e7cd, black:0x3c474b, detail:0x84765c },
  glazed:   { sculpt:glazed,   white:0xe6d9b8, black:0x17494e, detail:0xb38759 },
  beacon:   { sculpt:beacon,   white:0xf1ddc4, black:0x263d52, detail:0xbe7e48 },
  stratum:  { sculpt:stratum,  white:0xeadac0, black:0x3b3541, detail:0xad8058 },
  reed:     { sculpt:reed,     white:0xe3deb8, black:0x274536, detail:0xab915c },
  clockwork:{ sculpt:clockwork,white:0xebd5a3, black:0x363444, detail:0xba824b }
};
export const expandedIds=Object.keys(designs);

const height={p:.63,n:.86,b:.90,r:.78,q:.98,k:1.04};
const pi=Math.PI;

// Components use y=0 for the contact surface. Normalization at the end gives
// each role a consistent playing height without changing any family silhouette.
function tools(group,materials){
  function put(geometry,tone=0,x=0,y=0,z=0){
    const m=new T.Mesh(geometry,materials[tone]);m.position.set(x,y,z);group.add(m);return m;
  }
  const box=(w,h,d,x,y,z,t=0)=>put(new T.BoxGeometry(w,h,d),t,x,y,z);
  const cone=(top,bottom,h,y,t=0,sides=28)=>put(new T.CylinderGeometry(top,bottom,h,sides),t,0,y,0);
  const ball=(rx,ry,rz,x,y,z,t=0)=>put(new T.SphereGeometry(1,18,12).scale(rx,ry,rz),t,x,y,z);
  const gem=(rx,ry,rz,x,y,z,t=0)=>put(new T.OctahedronGeometry(1).scale(rx,ry,rz),t,x,y,z);
  const hoop=(r,tube,x,y,z,t=1)=>put(new T.TorusGeometry(r,tube,8,36),t,x,y,z);
  const band=(radius,w,y,t=1)=>{const ring=hoop(radius,w,0,y,0,t);ring.rotation.x=pi/2;return ring};
  function rod(a,b,r,t=0){
    const from=new T.Vector3(...a),to=new T.Vector3(...b),v=to.clone().sub(from);
    const m=put(new T.CylinderGeometry(r,r,v.length(),10),t);
    m.position.copy(from).lerp(to,.5);m.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),v.normalize());return m;
  }
  function profile(points,depth,t=0){
    const shape=new T.Shape(points.map(([x,y])=>new T.Vector2(x,y)));shape.closePath();
    return put(new T.ExtrudeGeometry(shape,{depth,bevelSize:.009,bevelThickness:.009,bevelSegments:2})
      .translate(0,0,-depth/2),t);
  }
  function radial(count,fn){for(let i=0;i<count;i++){const a=2*pi*i/count;fn(a,Math.cos(a),Math.sin(a),i);}}
  return {box,cone,ball,gem,hoop,band,rod,profile,radial};
}

function joinery(t,{box,cone,ball,gem}){
  box(.42,.11,.42,0,.055,0);box(.34,.036,.34,0,.129,0,1);
  box(.205,.32,.205,0,.301,0);
  if(t==='p')box(.224,.18,.224,0,.5,0).rotation.y=pi/4;
  if(t==='r'){box(.41,.13,.405,0,.49,0);for(const x of [-.14,.14])for(const z of [-.14,.14])box(.105,.085,.105,x,.585,z);}
  if(t==='n'){box(.15,.26,.19,-.085,.535,0);box(.29,.15,.19,.012,.67,0);box(.07,.075,.12,-.06,.778,0,1);}
  if(t==='b'){box(.106,.37,.115,0,.54,0).rotation.z=.66;box(.106,.37,.115,0,.54,0,1).rotation.z=-.66;}
  if(t==='q'){cone(.17,.125,.065,.49,1,4);ball(.155,.155,.155,0,.645,0);gem(.052,.07,.052,0,.826,0,1);}
  if(t==='k'){box(.17,.30,.17,0,.58,0);box(.34,.10,.11,0,.67,0,1);box(.09,.18,.11,0,.742,0,1);}
}

function folded(t,{cone,profile,gem,box,radial}){
  cone(.217,.242,.075,.0375,0,4).rotation.y=pi/4;
  radial(4,(a,c,s)=>{
    const face=profile([[-.123,.072],[.113,.072],[.069,.37],[-.035,.46],[-.08,.33]],.029);
    face.rotation.y=a;face.position.set(s*.081,0,c*.081);
  });
  if(t==='p')gem(.149,.18,.149,0,.47,0,1);
  if(t==='n')profile([[-.16,.36],[-.19,.51],[-.068,.73],[.006,.805],[.021,.726],[.113,.69],[.176,.533],[.121,.491],[.036,.557],[-.002,.42]],.157);
  if(t==='b'){gem(.145,.243,.105,0,.563,0);const slit=box(.028,.174,.017,.024,.63,.076,1);slit.rotation.z=-.48;}
  if(t==='r'){cone(.199,.131,.18,.49,0,4).rotation.y=pi/4;radial(4,(a,c,s)=>{gem(.072,.083,.071,c*.13,.623,s*.13,1);});}
  if(t==='q'||t==='k'){
    radial(t==='k'?4:6,(a,c,s)=>{const leaf=gem(.064,t==='k'?.16:.125,.052,c*.102,.548,s*.102);leaf.rotation.z=-c*.28;leaf.rotation.x=s*.28;});
    if(t==='k'){box(.056,.20,.056,0,.684,0,1);box(.147,.045,.056,0,.732,0,1);}
    else gem(.074,.10,.074,0,.655,0,1);
  }
}

function armillary(t,{cone,ball,hoop,band,rod,gem,profile,box}){
  cone(.197,.243,.073,.0365);cone(.079,.146,.17,.151);cone(.054,.068,.196,.318,1);
  const radius=t==='p'?.105:.15, y=.43+radius*.54;
  hoop(radius,.018,0,y,0);hoop(radius,.015,0,y,0,0).rotation.y=pi/2;
  const equator=band(radius,.014,y,1);equator.rotation.z=.44;
  ball(radius*.48,radius*.48,radius*.48,0,y,0,0);
  if(t==='n')profile([[-.097,.61],[-.026,.735],[.017,.783],[.043,.737],[.104,.699],[.139,.625],[.089,.605],[.033,.638],[-.025,.599]],.079);
  if(t==='r'){cone(.133,.111,.053,.671,0,8);for(const x of [-.075,.075])for(const z of [-.075,.075])box(.056,.06,.056,x,.717,z,1);}
  if(t==='b'){const ring=hoop(.072,.018,0,.687,0);ring.rotation.z=-.42;rod([-.051,.633,0],[.058,.74,0],.013,0);}
  if(t==='q'){ball(.052,.052,.052,0,.713,0,1);hoop(.081,.012,0,.711,0,0).rotation.y=.55;}
  if(t==='k'){rod([0,.635,0],[0,.797,0],.024,1);rod([-.065,.735,0],[.065,.735,0],.018,1);gem(.034,.046,.034,0,.814,0);}
}

function arcade(t,{box,cone,profile,ball,gem,radial}){
  box(.49,.064,.43,0,.032,0);
  // A continuous pointed arch surrounding a real open lancet.
  const arch=[[-.205,.064],[-.205,.36],[-.129,.473],[0,.555],[.129,.473],[.205,.36],[.205,.064],
    [.125,.064],[.125,.325],[.073,.401],[0,.449],[-.073,.401],[-.125,.325],[-.125,.064]];
  profile(arch,.181);box(.38,.046,.22,0,.514,0,1);
  if(t==='p')ball(.111,.095,.099,0,.578,0);
  if(t==='r'){box(.432,.107,.247,0,.592,0);for(const x of [-.158,0,.158])box(.082,.084,.22,x,.681,0);}
  if(t==='n')profile([[-.087,.528],[-.137,.655],[-.044,.757],[.002,.806],[.042,.748],[.095,.733],[.158,.638],[.105,.601],[.042,.641],[.025,.531]],.129);
  if(t==='b'){gem(.13,.164,.092,0,.647,0);gem(.044,.066,.045,0,.825,0,1);}
  if(t==='q'||t==='k'){
    cone(.136,.155,.085,.57);radial(t==='k'?4:6,(a,c,s)=>{gem(.050,.107,.051,c*.108,.676,s*.108);});
    if(t==='k'){box(.046,.166,.053,0,.761,0,1);box(.141,.039,.053,0,.796,0,1);}
    else ball(.054,.065,.054,0,.751,0,1);
  }
}

function fluted(t,{cone,ball,rod,gem,band,radial,profile,box}){
  cone(.215,.242,.075,.0375);cone(.152,.195,.071,.104);
  cone(.114,.12,.28,.276);radial(10,(a,c,s)=>rod([c*.126,.138,s*.126],[c*.121,.408,s*.121],.023));
  cone(.16,.122,.058,.438);band(.148,.012,.464);
  if(t==='p')ball(.108,.113,.108,0,.543,0);
  if(t==='r'){cone(.182,.17,.084,.509,0,8);radial(6,(a,c,s)=>{box(.071,.061,.073,c*.139,.574,s*.139).rotation.y=-a;});}
  if(t==='b'){ball(.122,.149,.103,0,.579,0);gem(.061,.081,.052,0,.721,0,1);rod([-.055,.568,.099],[.058,.659,.082],.012,1);}
  if(t==='n')profile([[-.12,.457],[-.15,.562],[-.101,.704],[-.014,.79],[.008,.724],[.075,.708],[.153,.591],[.111,.552],[.043,.595],[-.015,.569],[.052,.46]],.148);
  if(t==='q'||t==='k'){
    cone(.159,.086,.114,.531);radial(6,(a,c,s)=>ball(.032,.044,.032,c*.135,.606,s*.135,1));
    if(t==='q')ball(.09,.086,.09,0,.629,0);
    else{box(.063,.172,.064,0,.660,0,1);box(.163,.047,.064,0,.675,0,1);}
  }
}

function glazed(t,{cone,ball,gem,box,band,profile,rod}){
  cone(.204,.231,.075,.0375,0,12);
  ball(.206,.174,.202,0,.189,0);
  band(.194,.013,.145);band(.158,.011,.295);
  if(t==='p')ball(.067,.075,.067,0,.393,0,1);
  if(t==='r'){box(.28,.119,.212,0,.354,0);profile([[-.143,.40],[-.143,.495],[0,.454],[.143,.495],[.143,.40]],.184);}
  if(t==='n'){gem(.118,.167,.09,-.039,.427,0);profile([[-.071,.448],[-.063,.598],[.001,.666],[.023,.597],[.119,.55],[.146,.476],[.102,.447],[.037,.479]],.123);}
  if(t==='b'){for(const x of [-.095,.095]){rod([x*.48,.316,0],[x,.514,0],.047);const tip=gem(.052,.101,.052,x,.556,0,1);tip.rotation.z=-x;}}
  if(t==='q'||t==='k'){
    box(.28,.082,.234,0,.33,0);for(const x of [-.12,.12])box(.066,.105,.219,x,.386,-.012);
    profile([[-.142,.346],[-.142,.473],[-.086,.554],[0,t==='k'?.658:.575],[.086,.554],[.142,.473],[.142,.346]],.08).position.z=-.091;
    if(t==='k'){gem(.056,.086,.034,0,.546,-.035,1);ball(.025,.032,.025,0,.67,-.092,1);}
    else gem(.054,.051,.03,0,.491,-.035,1);
  }
}

function beacon(t,{cone,band,rod,radial,ball,gem,box,profile}){
  cone(.204,.236,.083,.0415);cone(.104,.17,.34,.253);
  cone(.12,.142,.087,.234,1);cone(.184,.119,.046,.443);
  band(.16,.012,.488);radial(6,(a,c,s)=>rod([c*.133,.464,s*.133],[c*.133,.591,s*.133],.015,1));
  ball(.061,.068,.061,0,.53,0,1);
  if(t==='p')cone(.025,.148,.107,.626);
  if(t==='r'){cone(.164,.143,.056,.622);radial(6,(a,c,s)=>{box(.057,.052,.06,c*.123,.667,s*.123);});}
  if(t==='n')profile([[-.102,.587],[-.115,.687],[-.049,.753],[.012,.806],[.019,.745],[.093,.722],[.159,.641],[.104,.611],[.043,.64],[.014,.589]],.12);
  if(t==='b'){cone(.017,.15,.193,.687);gem(.045,.072,.045,0,.796,0,1);}
  if(t==='q'||t==='k'){cone(.052,.16,.11,.642);radial(5,(a,c,s)=>gem(.034,.071,.035,c*.102,.695,s*.102,1));
    if(t==='k'){box(.038,.16,.044,0,.755,0);box(.132,.040,.045,0,.776,0);}
    else ball(.06,.067,.06,0,.741,0);}
}

function stratum(t,{cone,gem,box,ball,radial,profile}){
  for(let i=0;i<6;i++){
    const radius=[.238,.213,.184,.156,.135,.114][i];
    const slab=cone(radius*.94,radius,.072,.036+i*.061,i===2?1:0,6);
    slab.rotation.y=i*.17;slab.position.x=.018*Math.sin(i*1.25);
  }
  if(t==='p')gem(.112,.116,.109,0,.432,0);
  if(t==='n')profile([[-.143,.34],[-.164,.485],[-.08,.56],[-.02,.681],[.017,.592],[.09,.574],[.163,.471],[.12,.445],[.026,.48],[.014,.352]],.133);
  if(t==='b'){const blade=gem(.104,.218,.083,0,.499,0);blade.rotation.z=-.21;gem(.044,.072,.039,.06,.633,0,1);}
  if(t==='r'){cone(.175,.122,.061,.382,0,6);cone(.187,.17,.068,.435,0,6);radial(6,(a,c,s)=>{const cap=box(.069,.083,.082,c*.144,.501,s*.144);cap.rotation.y=-a;});}
  if(t==='q'||t==='k'){
    for(let i=0;i<3;i++)cone(.131+i*.013,.119+i*.011,.046,.369+i*.041,0,6).rotation.y=-i*.24;
    radial(t==='k'?4:6,(a,c,s)=>gem(.045,.069,.046,c*.119,.515,s*.119,1));
    if(t==='k'){box(.054,.165,.059,0,.569,0);box(.135,.047,.059,0,.604,0);}
    else ball(.057,.073,.057,0,.577,0);
  }
}

function reed(t,{cone,rod,band,radial,gem,ball,box,profile}){
  cone(.19,.237,.073,.0365);
  radial(7,(a,c,s)=>{
    rod([c*.169,.069,s*.169],[c*.067,.327,s*.067],.036);
    rod([c*.067,.327,s*.067],[c*.119,.455,s*.119],.032);
  });
  band(.092,.021,.288);band(.087,.021,.335);
  if(t==='p')gem(.099,.142,.099,0,.476,0,1);
  if(t==='r'){cone(.164,.133,.076,.474);radial(7,(a,c,s)=>rod([c*.129,.498,s*.129],[c*.14,.564,s*.14],.032));}
  if(t==='n')profile([[-.109,.427],[-.136,.559],[-.066,.662],[-.017,.731],[.007,.654],[.081,.645],[.142,.53],[.096,.506],[.031,.54],[.008,.433]],.129);
  if(t==='b'){const leaf=gem(.113,.176,.074,0,.542,0);leaf.rotation.z=.18;rod([-.025,.419,.065],[.013,.641,.041],.011,1);}
  if(t==='q'||t==='k'){radial(t==='q'?7:4,(a,c,s)=>{const leaf=gem(.041,.126,.044,c*.095,.503,s*.095);leaf.rotation.z=-c*.26;leaf.rotation.x=s*.26;});
    if(t==='k'){box(.055,.165,.056,0,.625,0,1);box(.136,.044,.056,0,.655,0,1);}
    else ball(.062,.079,.062,0,.611,0,1);}
}

function clockwork(t,{cone,radial,box,band,rod,hoop,gem,ball,profile}){
  function gear(radius,y,h,tone,teeth){
    cone(radius,radius,h,y,tone);
    radial(teeth,(a,c,s)=>{const tooth=box(radius*.34,h,radius*.24,c*radius,y,s*radius,tone);tooth.rotation.y=-a;});
  }
  gear(.206,.05,.1,0,12);
  cone(.089,.139,.109,.144,1,12);cone(.078,.078,.19,.273);
  gear(.127,.337,.044,1,9);
  if(t==='p'){ball(.107,.117,.107,0,.427,0);band(.104,.013,.426);}
  if(t==='r'){gear(.164,.396,.076,0,9);radial(4,(a,c,s)=>box(.072,.08,.071,c*.124,.458,s*.124,1));}
  if(t==='n'){profile([[-.103,.35],[-.148,.483],[-.083,.595],[-.017,.679],[.008,.597],[.10,.578],[.153,.47],[.108,.448],[.034,.485],[.018,.351]],.13);hoop(.054,.012,-.075,.438,.085,1);}
  if(t==='b'){const wheel=hoop(.117,.027,0,.509,0,0);wheel.rotation.y=.45;rod([-.074,.393,.011],[.067,.628,.006],.023,1);gem(.045,.067,.045,.079,.633,0);}
  if(t==='q'||t==='k'){
    cone(.138,.077,.094,.406);gear(.13,.461,.050,1,t==='q'?10:8);
    if(t==='q'){ball(.085,.082,.085,0,.535,0);radial(5,(a,c,s)=>ball(.025,.033,.025,c*.106,.521,s*.106));}
    else {box(.054,.211,.058,0,.545,0);box(.151,.048,.057,0,.595,0,1);}
  }
}

export function createExpandedSet(id){
  const design=designs[id];
  const surfaces={};
  for(const color of ['w','b']){
    const base=color==='w'?design.white:design.black;
    const metallic=['armillary','clockwork','folded'].includes(id);
    surfaces[color]=[new T.MeshStandardMaterial({color:base,metalness:metallic?.37:.10,roughness:id==='glazed'?.22:.42}),
      new T.MeshStandardMaterial({color:design.detail,metalness:.45,roughness:.34})];
  }
  return function build(type,color){
    const group=new T.Group();
    design.sculpt(type,tools(group,surfaces[color]));
    if(color==='b')group.rotation.y=pi;
    const bounds=new T.Box3().setFromObject(group);
    const size=bounds.getSize(new T.Vector3());
    group.scale.y=height[type]/size.y;
    const width=(type==='p'?.43:.53)/Math.max(size.x,size.z);
    group.scale.x=group.scale.z=width;
    group.position.y=-bounds.min.y*group.scale.y;
    return group;
  };
}
