const carving = {
  k: {
    body:'M25 74 Q30 66 31 59 L37 40 L31 35 L27 22 L40 29 L46 17 L52 28 L64 22 L60 35 L54 40 L60 60 Q61 68 67 74 Z',
    inlay:'M37 39 Q46 43 55 39 M46 44 V68 M38 51 H54 M36 72 Q39 65 39 58 M56 72 Q53 65 53 58',
    finial:'M45 8 H49 V12 H54 V16 H49 V22 H45 V16 H40 V12 H45 Z'
  },
  q: {
    body:'M25 74 Q35 64 37 54 L40 42 Q35 40 32 35 L24 21 L38 28 L46 16 L54 28 L68 21 L60 35 Q57 40 52 42 L55 54 Q57 64 67 74 Z',
    inlay:'M33 35 Q46 41 59 35 M46 45 L52 52 L46 61 L40 52 Z M36 72 Q40 66 41 61 M56 72 Q52 66 51 61',
    finial:'M46 8 L50 13 L46 18 L42 13 Z M23 15 L27 19 L23 23 L19 19 Z M69 15 L73 19 L69 23 L65 19 Z'
  },
  b: {
    body:'M26 74 Q34 68 37 59 L40 49 Q31 46 32 38 Q32 30 45 18 Q49 20 52 24 L45 33 L49 36 L56 27 Q61 34 60 40 Q59 46 52 49 L55 59 Q58 68 66 74 Z',
    inlay:'M34 43 Q46 49 58 43 M46 51 L51 60 L46 68 L41 60 Z M34 72 L39 63 M58 72 L53 63',
    finial:'M45 10 L50 15 L45 20 L40 15 Z'
  },
  n: {
    body:'M24 74 Q32 67 31 60 Q21 49 25 37 Q29 24 43 21 L51 12 L54 22 L62 21 L60 28 Q64 31 66 40 L74 52 L69 59 L59 57 L52 49 Q45 51 50 60 Q58 67 61 74 Z',
    inlay:'M34 67 Q39 59 34 49 Q29 36 44 27 M38 68 Q46 61 40 50 Q36 41 45 33 M57 37 L61 38 M65 50 L70 52',
    finial:''
  },
  r: {
    body:'M25 74 L27 65 L34 60 L36 43 L29 37 L27 18 H35 V25 H42 V18 H50 V25 H57 V18 H65 L63 37 L56 43 L58 60 L65 65 L67 74 Z',
    inlay:'M30 36 H62 M36 45 H56 M35 56 H57 M28 66 H64 M46 45 V50 M40 56 V61 M52 56 V61',
    finial:''
  },
  p: {
    body:'M26 74 Q32 67 34 61 L31 48 L37 44 Q33 41 33 34 Q34 26 46 20 Q58 26 59 34 Q59 41 55 44 L61 48 L58 61 Q60 67 66 74 Z',
    inlay:'M35 37 L46 40 L57 37 M46 22 V34 M31 48 L46 44 L61 48 M46 51 L53 57 L46 66 L39 57 Z',
    finial:''
  }
};

const images=new Map();

export function piecePreview(type,color,set){
  const image=document.createElement('img');
  image.alt='';
  image.draggable=false;
  image.src=new URL('./sets/'+set+'-'+color+type+'.webp',import.meta.url).href;
  return image;
}

export function portrait(type,color,set='ink-classic'){
  const seal=set==='ink-seal';
  if(!seal&&set!=='ink-regalia')return piecePreview(type,color,set.replace(/^ink-/,''));
  const key=set+type+color;
  if(!images.has(key)){
    const raster=document.createElement('canvas');
    raster.width=raster.height=184;
    const ctx=raster.getContext('2d');
    ctx.scale(2,2);
    const white=color==='w';
    const fill=ctx.createLinearGradient(23,19,69,81);
    for(const [stop,tone] of (white
      ? [[0,'#fff5d7'],[.47,'#ddbf84'],[.70,'#fff0cb'],[1,'#96703f']]
      : [[0,'#7d6864'],[.36,'#352b32'],[.72,'#514047'],[1,'#181419']]))fill.addColorStop(stop,tone);
    ctx.lineJoin='round';
    ctx.lineCap='round';
    const {body,inlay,finial}=carving[type];
    function enamel(path){
      const outline=new Path2D(path);
      ctx.fillStyle=fill;
      ctx.strokeStyle=white?'#503627':'#f3d49a';
      ctx.lineWidth=white?2.4:1.8;
      ctx.fill(outline);
      ctx.stroke(outline);
    }
    if(seal){
      // Lacquer seal with a recessed rim and a contrasting stamped emblem.
      const disc=new Path2D();
      disc.arc(46,46,39,0,2*Math.PI);
      ctx.fillStyle=white?'#fff0ca':'#702a2c';
      ctx.strokeStyle=white?'#7f3731':'#f0c78b';
      ctx.lineWidth=3;
      ctx.fill(disc);ctx.stroke(disc);
      ctx.beginPath();ctx.arc(46,46,34.5,0,2*Math.PI);ctx.lineWidth=1;ctx.stroke();
      ctx.translate(46,46);ctx.scale(.68,.68);ctx.translate(-46,-46);
      ctx.fillStyle=white?'#922f32':'#ffe0a8';
      ctx.fill(new Path2D(body));
      if(finial)ctx.fill(new Path2D(finial));
      ctx.strokeStyle=white?'#ffe4b8':'#773334';
      ctx.lineWidth=2;
      ctx.stroke(new Path2D(inlay));
      ctx.fillRect(22,76,48,5);
    }else{
    enamel(body);
    ctx.strokeStyle=white?'#78512f':'#e1bb7f';
    ctx.lineWidth=1.5;
    ctx.stroke(new Path2D(inlay));
    if(finial)enamel(finial);
    enamel('M24 74 H68 L72 80 L73 84 H19 L20 80 Z');
    ctx.strokeStyle=white?'#fff4cf':'#c29a69';
    ctx.lineWidth=1.15;
    ctx.stroke(new Path2D('M24 79 H68'));
    }
    images.set(key,raster.toDataURL());
  }
  const image=document.createElement('img');
  image.alt='';
  image.draggable=false;
  image.src=images.get(key);
  return image;
}
