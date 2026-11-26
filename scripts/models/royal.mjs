// Sculptures in the second collection use the same board-unit convention and
// ground-contact normalization as the first. Their bodies and capitals are
// separate so an openwork shaft stays open even under a wide royal crown.
const pi=Math.PI;
function crown(t,g,y,r=.13,sides=6){
  const {ball,gem,cone,box,profile,radial,rod}=g;
  const h=y;
  if(t==='p'){ball(r*.69,.084,r*.69,0,h+.067,0);return;}
  if(t==='n'){
    profile([[-.11,h],[-.108,h+.107],[-.057,h+.197],[-.014,h+.239],[.011,h+.195],[.077,h+.178],[.142,h+.085],[.105,h+.047],[.041,h+.09],[-.001,h+.067],[.037,h]],.127);
    for(const side of [-1,1])ball(.013,.01,.01,.060,h+.148,side*.073,1);
    return;
  }
  if(t==='r'){
    cone(r*1.12,r*.92,.059,h+.022,0,sides);
    radial(sides,(a,c,s)=>{box(.056,.06,.062,c*r*.89,h+.078,s*r*.89).rotation.y=-a;});
    return;
  }
  if(t==='b'){
    gem(r*.83,.137,r*.69,0,h+.096,0);
    rod([-.035,h+.063,r*.67],[.056,h+.165,r*.38],.009,1);return;
  }
  cone(r,r*.68,.064,h+.026,1,sides);
  radial(sides,(a,c,s)=>gem(.034,.064,.034,c*r*.84,h+.10,s*r*.84));
  if(t==='q'){ball(.056,.069,.056,0,h+.138,0,1);return;}
  box(.045,.173,.052,0,h+.156,0,1);box(.14,.037,.052,0,h+.192,0,1);
}

function fanfold(t,g){
  const {cone,box,profile,ball,rod}=g;
  cone(.17,.23,.074,.037,0,8);
  // Two pierced folding fans meet back to back at their hinge.
  for(const side of [-1,1]){
    for(let i=-3;i<=3;i++){
      const angle=i*.16,reach=t==='q'?.45:.405;
      const x=reach*Math.sin(angle),y=.1+reach*Math.cos(angle),z=side*(.07+.012*(i%2));
      profile([[0,.105],[x-.032,y-.02],[x,y+.012],[x+.033,y-.017]],.024,i%3===0?1:0).position.z=z;
      rod([0,.11,side*.07],[x,y,z],.008,1);
    }
    ball(.052,.052,.021,0,.108,side*.086,1);
  }
  box(.19,.055,.18,0,.486,0);crown(t,g,.511,.125,5);
}

function nautilus(t,g){
  const {cone,ball,rod,band}=g;
  cone(.178,.234,.076,.038,0,12);
  // A widening spiral with overlapping chambers; the outer lip supports the cap.
  const steps=23;
  let previous;
  for(let i=0;i<steps;i++){
    const f=i/(steps-1),angle=-pi*.63+f*pi*2.18,r=.027+f*.145;
    const x=r*Math.cos(angle),y=.255+r*Math.sin(angle);
    const chamber=ball(.039+.023*f,.051+.027*f,.091+.042*f,x,y,0);
    chamber.rotation.z=angle;
    const rib=[x,y,.084+.045*f];if(previous)rod(previous,rib,.012,1);previous=rib;
  }
  cone(.103,.13,.05,.437);band(.104,.009,.455);crown(t,g,.462,.122,6);
}

function suspension(t,g){
  const {box,rod,gem}=g;
  box(.45,.056,.31,0,.028,0);
  for(const z of [-.099,.099]){
    for(const sign of [-1,1]){
      const x=sign*.137;
      box(.049,.421,.051,x,.258,z);gem(.042,.046,.04,x,.484,z,1);
      rod([x,.43,z],[0,.245,z],.012,1);rod([x,.42,z],[sign*.195,.066,z],.012,1);
    }
    rod([-.139,.207,z],[.139,.207,z],.025);
    for(const x of [-.075,0,.075])rod([x,.207,z],[x,.245+Math.abs(x)*1.36,z],.009,1);
  }
  box(.323,.054,.245,0,.466,0);crown(t,g,.493,.113,4);
}

function batten(t,g){
  const {cone,box,band,rod,radial}=g;
  cone(.172,.22,.076,.038,0,6);
  cone(.10,.13,.08,.11,0,6);
  cone(.163,.102,.104,.196,0,6);cone(.164,.164,.108,.302,0,6);cone(.111,.163,.093,.402,0,6);
  radial(6,(a,c,s)=>{
    // Upright bamboo battens frame a hexagonal glazed lantern.
    rod([c*.105,.151,s*.105],[c*.163,.245,s*.163],.012,1);
    rod([c*.163,.245,s*.163],[c*.163,.36,s*.163],.012,1);
    rod([c*.163,.36,s*.163],[c*.105,.448,s*.105],.012,1);
  });
  cone(.149,.115,.035,.461,1,6);cone(.075,.16,.07,.511,0,6);
  if(t==='p'){band(.044,.012,.548);box(.019,.044,.019,0,.563,0,1);}
  crown(t,g,.536,.107,6);
}

function chevron(t,g){
  const {profile,cone,box}=g;
  cone(.187,.231,.065,.0325,0,4).rotation.y=pi/4;
  // Twin swept wings rise from opposite sides of a narrow central spar.
  box(.064,.395,.077,0,.254,0);
  for(const z of [-.064,.064]){
    for(let i=0;i<3;i++){
      const y=.092+i*.098,w=.172-i*.014;
      profile([[-w,y+.112],[0,y+.045],[w,y+.112],[w*.75,y+.024],[0,y-.018],[-w*.75,y+.024]],.036,i===1?1:0).position.z=z;
    }
  }
  cone(.099,.054,.043,.455,1,6);crown(t,g,.474,.137,4);
}

function trefoil(t,g){
  const {cone,ball,hoop,rod,radial}=g;
  cone(.184,.231,.085,.0425,0,12);cone(.059,.145,.125,.141);
  // Three upright open lobes around a slim stem are legible from any angle.
  radial(3,(a,c,s)=>{
    const lobe=hoop(.10,.034,c*.066,.302,s*.066,0);
    lobe.scale.y=1.31;lobe.rotation.y=-a+pi/2;
    rod([c*.035,.139,s*.035],[c*.082,.226,s*.082],.026,1);
  });
  rod([0,.165,0],[0,.446,0],.039);ball(.096,.055,.096,0,.454,0,1);
  crown(t,g,.494,.112,6);
}

function abacus(t,g){
  const {box,rod,ball}=g;
  box(.435,.064,.26,0,.032,0);
  for(const x of [-.17,.17])box(.047,.36,.104,x,.243,0);
  const rows=t==='p'?2:3;
  for(let i=0;i<rows;i++){
    const y=.115+i*.098;rod([-.147,y,0],[.147,y,0],.013,1);
    for(let j=0;j<3;j++){
      const x=-.105+j*.056+(i%2===0?.04:0);
      ball(.025,.041,.041,x,y,0,j===2?1:0);
    }
  }
  box(.387,.06,.142,0,.424,0);crown(t,g,.452,.128,4);
}

function kiln(t,g){
  const {cone,ball,band,hoop,radial}=g;
  cone(.129,.174,.078,.039);
  ball(.167,.163,.148,0,.203,0);cone(.086,.13,.103,.345);cone(.109,.086,.067,.421);
  band(.102,.018,.45);band(.146,.010,.27);
  for(const sign of [-1,1]){
    const ear=hoop(.065,.017,sign*.139,.304,0,1);
    ear.scale.y=1.18;ear.rotation.z=sign*-.36;
  }
  radial(7,(a,c,s)=>ball(.017,.021,.017,c*.156,.196,s*.14,1));
  crown(t,g,.464,.116,7);
}

function spindle(t,g){
  const {cone,rod,band,ball}=g;
  cone(.212,.231,.062,.031,0,12);cone(.13,.21,.055,.088,0,12);
  cone(.172,.083,.067,.149);cone(.077,.172,.145,.253);cone(.17,.077,.121,.385);cone(.092,.17,.058,.474);
  // Shallow double helix tracks the actual changing radius of the bobbin.
  for(const phase of [0,pi]){
    let previous;
    for(let i=0;i<=24;i++){
      const f=i/24,y=.183+f*.255,r=.081+Math.abs(f-.55)*.17;
      const a=f*pi*2.3+phase,p=[r*Math.cos(a),y,r*Math.sin(a)];
      if(previous)rod(previous,p,.009,1);
      previous=p;
    }
  }
  band(.153,.01,.447);ball(.088,.044,.088,0,.503,0,1);crown(t,g,.526,.107,8);
}

function observatory(t,g){
  const {cone,box,ball,band,rod,radial}=g;
  cone(.223,.236,.062,.031,0,10);cone(.161,.191,.085,.105,0,10);
  cone(.149,.155,.127,.209,0,10);
  radial(8,(a,c,s)=>{const frame=box(.038,.088,.022,c*.151,.209,s*.151,1);frame.rotation.y=pi/2-a;});
  cone(.189,.163,.043,.291);ball(.179,.143,.179,0,.308,0);
  band(.18,.013,.318,1);
  // Slit shutters follow the curvature of the dome.
  for(const x of [-.022,.022]){
    let prev;
    for(let i=0;i<=12;i++){
      const a=i*pi/12,p=[x,.308+.14*Math.sin(a),.177*Math.cos(a)];
      if(prev)rod(prev,p,.009,1);
      prev=p;
    }
  }
  crown(t,g,.447,.115,8);
}

export const royalDesigns={
  fanfold:{sculpt:fanfold,white:0xf2dbb9,black:0x44384c,detail:0xb37d5b},
  nautilus:{sculpt:nautilus,white:0xebd6c1,black:0x2a4552,detail:0xaf8b63},
  suspension:{sculpt:suspension,white:0xdacfb9,black:0x3c4650,detail:0xc18b63},
  batten:{sculpt:batten,white:0xf3dfba,black:0x474036,detail:0x9a724c},
  chevron:{sculpt:chevron,white:0xeae7d6,black:0x273b50,detail:0xb1895f},
  trefoil:{sculpt:trefoil,white:0xe4e1c5,black:0x254437,detail:0xa68b4d},
  abacus:{sculpt:abacus,white:0xe5c492,black:0x45312e,detail:0xaf7452},
  kiln:{sculpt:kiln,white:0xe9d3b5,black:0x3d464d,detail:0xaa7858},
  spindle:{sculpt:spindle,white:0xe8d9c8,black:0x43394a,detail:0xab7c68},
  observatory:{sculpt:observatory,white:0xeee2c8,black:0x303e50,detail:0xb29a6c}
};
