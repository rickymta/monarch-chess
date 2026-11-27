// Atelier sculptures. Each openwork or solid body ends at a defined shoulder;
// the six role finials remain recognizable while the board rotates.
const pi=Math.PI;
function finial(type,g,y,r=.126){
  const {cone,ball,box,gem,profile,rod,radial}=g;
  if(type==='p'){cone(r*.72,r*.82,.029,y+.014,1);ball(r*.74,.075,r*.74,0,y+.082,0);return;}
  if(type==='n'){
    profile([[-.127,y],[-.129,y+.084],[-.097,y+.152],[-.058,y+.194],[-.021,y+.215],[.012,y+.251],[.026,y+.188],[.091,y+.164],[.137,y+.088],[.104,y+.059],[.049,y+.086],[.016,y+.066],[.048,y]],.127);
    for(const z of [-.075,.075])rod([-.085,y+.074,z],[-.049,y+.159,z],.01,1);
    return;
  }
  if(type==='b'){
    ball(r*.7,.12,r*.65,0,y+.104,0);
    gem(r*.59,.102,r*.53,0,y+.177,0,1);
    rod([-.037,y+.056,.062],[.037,y+.152,.075],.011,1);return;
  }
  if(type==='r'){
    cone(r*1.10,r*.85,.062,y+.03,0,8);
    radial(4,(a,c,s)=>{box(.082,.066,.079,c*r*.77,y+.086,s*r*.77).rotation.y=-a;});
    return;
  }
  cone(r*.94,r*.63,.057,y+.028,1,10);
  radial(type==='k'?4:6,(a,c,s)=>gem(.036,.078,.036,c*r*.73,y+.106,s*r*.73));
  if(type==='q'){gem(.063,.072,.063,0,y+.152,0,1);return;}
  box(.051,.160,.056,0,y+.158,0,1);box(.135,.040,.056,0,y+.187,0,1);
}

function cairn(t,g){
  const {ball,band}=g;
  const stones=[[.205,.072,.175,.0,.071,.0],[.161,.065,.132,.037,.177,.022],
    [.151,.057,.11,-.038,.267,-.009],[.106,.045,.101,.021,.346,.005],[.091,.036,.083,-.011,.405,0]];
  for(const [rx,ry,rz,x,y,z] of stones){
    const stone=ball(rx,ry,rz,x,y,z);stone.rotation.z=Math.sin(y*22)*.15;stone.rotation.y=y*2.1;
  }
  band(.086,.009,.40,1);finial(t,g,.433,.114);
}

function loom(t,g){
  const {box,rod}=g;
  box(.408,.072,.28,0,.036,0);
  for(const x of [-.148,.148])box(.043,.36,.085,x,.228,0);
  box(.337,.039,.087,0,.403,0);
  for(let k=0;k<7;k++){
    const x=-.113+k*.038;
    rod([x,.079,-.011],[x,.382,-.011],.009,1);
  }
  for(let row=0;row<5;row++)for(let col=0;col<6;col++){
    const x=-.115+col*.038,y=.094+row*.038;
    const z=(row+col)%2?.013:-.03;
    rod([x,y,z],[x+.038,y,-.017-z],.015);
  }
  const shuttle=box(.17,.039,.052,.032,.307,.02,1);shuttle.rotation.z=.28;
  finial(t,g,.42,.122);
}

function prism(t,g){
  const {cone,gem,rod}=g;
  cone(.189,.216,.066,.033,0,3).rotation.y=.23;
  const spires=[[-.084,.035,.136,.26,.08],[.063,.042,.107,.18,-.12],[.011,-.084,.090,.211,.17]];
  for(const [x,z,r,h,lean] of spires){
    const crystal=gem(r,h,r*.75,x,h+.059,z);crystal.rotation.z=lean;crystal.rotation.y=x*6;
    rod([x-r*.45,.10,z+r*.3],[x+r*.17,h+.077,z+r*.67],.008,1);
  }
  cone(.096,.119,.03,.481,1,3);finial(t,g,.493,.111);
}

function tidegate(t,g){
  const {box,cone,rod,hoop,band}=g;
  box(.443,.065,.277,0,.0325,0);
  for(const x of [-.161,.161]){
    box(.068,.325,.202,x,.217,0);
    const roof=cone(.013,.069,.080,.404,1,4);roof.position.x=x;roof.rotation.y=pi/4;
  }
  // The sluice is raised above an open spillway.
  box(.276,.136,.069,0,.256,-.005);
  for(const y of [.215,.261,.304])box(.259,.012,.079,0,y,-.001,1);
  rod([0,.322,0],[0,.439,0],.012,1);box(.374,.047,.094,0,.397,0);
  const wheel=hoop(.044,.009,0,.409,.049,1);wheel.rotation.z=pi/4;
  rod([-.036,.39,.050],[.036,.432,.050],.007,1);
  finial(t,g,.422,.128);
}

function bellows(t,g){
  const {cone,box,rod}=g;
  box(.403,.05,.302,0,.025,0);
  for(let i=0;i<5;i++){
    const y=.081+i*.063,r=.17+i*.003;
    const lower=cone(r,.115,.038,y,0,4);lower.rotation.y=pi/4;
    const upper=cone(.115,r,.03,y+.034,i===1||i===3?1:0,4);upper.rotation.y=pi/4;
  }
  box(.337,.04,.255,0,.408,0);
  rod([-.188,.046,.059],[-.151,.41,.059],.012,1);
  rod([.188,.046,-.059],[.151,.41,-.059],.012,1);
  finial(t,g,.432,.13);
}

function coral(t,g){
  const {ball,cone,rod,radial}=g;
  cone(.18,.222,.060,.03,0,11);
  rod([0,.049,0],[-.035,.224,.018],.068);
  rod([-.035,.224,.018],[.021,.398,0],.050);
  radial(5,(a,c,s,i)=>{
    const mid=[c*.096,.155+i*.022,s*.096],tip=[c*.156,.254+i*.019,s*.156];
    rod([0,.105,0],mid,.038);rod(mid,tip,.03);ball(.031,.035,.03,...tip);
    const bud=[c*.061,.291+i*.025,s*.107];rod(mid,bud,.023);ball(.026,.029,.026,...bud,1);
  });
  ball(.081,.042,.082,.008,.386,0);finial(t,g,.411,.117);
}

function sundial(t,g){
  const {cone,box,profile,rod,radial}=g;
  cone(.191,.233,.071,.0355,0,16);cone(.084,.13,.144,.142);cone(.159,.084,.065,.248);
  const plate=cone(.204,.188,.036,.293,0,32);plate.rotation.z=-.083;
  profile([[-.12,.303],[.073,.479],[.108,.315]],.041,1);
  radial(12,(a,c,s)=>{
    const x=c*.162,z=s*.162, tick=box(.011,.011,.036,x,.316-x*.082,z,1);
    tick.rotation.y=pi/2-a;
  });
  rod([-.039,.317,-.045],[.037,.432,-.043],.017);
  finial(t,g,.457,.11);
}

function saddle(t,g){
  const {box,profile,rod,hoop,cone}=g;
  cone(.196,.221,.067,.0335,0,10);
  for(const z of [-.108,.108]){
    profile([[-.155,.06],[-.13,.213],[-.084,.265],[.098,.265],[.144,.196],[.154,.06],[.077,.06],[.05,.168],[-.058,.168],[-.078,.06]],.041).position.z=z;
  }
  for(const side of [-1,1]){
    const panel=profile([[-.163,.241],[-.145,.372],[-.085,.343],[0,.306],[.079,.337],[.141,.381],[.161,.257],[.091,.216],[-.066,.207]],.10);
    panel.position.z=side*.055;
    const stirrup=hoop(.039,.01,.011,.173,side*.122,1);stirrup.scale.y=1.25;
    rod([.009,.27,side*.10],[.012,.212,side*.124],.009,1);
  }
  finial(t,g,.309,.113);
}

function tessera(t,g){
  const {cone,box}=g;
  cone(.198,.222,.062,.031,0,8);
  // Alternating staggered masonry courses. A fine seam separates each tile.
  for(let row=0;row<5;row++){
    const radius=[.14,.122,.098,.094,.113][row];
    for(let i=0;i<8;i++){
      const a=2*pi*i/8+row*pi/8,x=radius*Math.cos(a),z=radius*Math.sin(a);
      const tile=box(radius*.78,.057,.064,x,.093+row*.063,z,(row+i)%5===0?1:0);
      tile.rotation.y=pi/2-a;
    }
  }
  cone(.127,.13,.039,.387,1,8);finial(t,g,.402,.119);
}

function waterfall(t,g){
  const {box,profile,rod}=g;
  box(.383,.058,.282,0,.029,0);
  for(let i=0;i<4;i++){
    const x=-.139+i*.091,top=.417+Math.sin(i*1.6)*.042;
    const ribbon=profile([[x-.034,.061],[x-.031,.166],[x+.008,.244],[x-.039,.315],[x-.04,top],
      [x+.021,top+.006],[x+.03,.313],[x+.066,.245],[x+.025,.153],[x+.025,.062]],.036);
    ribbon.position.z=(i-1.5)*.037;
    rod([x+.02,.079,ribbon.position.z+.032],[x+.021,.151,ribbon.position.z+.032],.008,1);
  }
  box(.298,.037,.16,0,.423,0,1);finial(t,g,.444,.128);
}

export const atelierDesigns={
  cairn:{sculpt:cairn,white:0xe4dcca,black:0x454650,detail:0xb29672},
  loom:{sculpt:loom,white:0xe9cfab,black:0x423541,detail:0xbd8069},
  prism:{sculpt:prism,white:0xe4e9dc,black:0x254351,detail:0xb5a17c},
  tidegate:{sculpt:tidegate,white:0xe1d2b5,black:0x32474b,detail:0xab8766},
  bellows:{sculpt:bellows,white:0xe1c6a1,black:0x473332,detail:0xbb8962},
  coral:{sculpt:coral,white:0xf0dac8,black:0x344b4e,detail:0xca906c},
  sundial:{sculpt:sundial,white:0xeedeb8,black:0x30434b,detail:0xb39255},
  saddle:{sculpt:saddle,white:0xe9cca4,black:0x473532,detail:0xc09266},
  tessera:{sculpt:tessera,white:0xe4d6c3,black:0x344543,detail:0xbd9171},
  waterfall:{sculpt:waterfall,white:0xe3e1d2,black:0x304657,detail:0xa6a498}
};
