// Regenerate the initial, self-contained GLBs with: node scripts/generate-piece-glbs.mjs
import * as T from '../dist/three.module.js';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import vm from 'node:vm';
import {expandedIds,createExpandedSet} from './models/expanded.mjs';

const models={
  classic:'dist/sets/classic.js',spires:'dist/sets/spires.js',guard:'dist/sets/guard.js',
  regalia:'dist/sets/regalia.js',emerald:'dist/pieces.js',lotus:'scripts/models/lotus.js'
};
const root=new URL('../',import.meta.url);
const aligned=n=>(n+3)&~3;

// The browser factories resolve "three" through an import map. Supply that same
// checked-in Three.js module in Node, without a second package dependency.
async function originalFactory(path){
  const source=await readFile(new URL(path,root),'utf8');
  const script=source.replace(/^import \* as T from 'three';$/m,'').replace('export function createPieces','function createPieces');
  return vm.runInNewContext(script+'\ncreatePieces();',{T},{filename:path});
}

function encodeSet(build){
  const doc={asset:{version:'2.0',generator:'Monarch static piece exporter'},scene:0,scenes:[{nodes:[]}],
    nodes:[],meshes:[],materials:[],accessors:[],bufferViews:[],buffers:[{byteLength:0}]};
  const chunks=[],attributes=new Map(),materials=new Map(),meshes=new Map();
  let byteLength=0;
  function accessor(input,dimension,type,target,withBounds=false){
    const data=Buffer.from(input.buffer,input.byteOffset,input.byteLength);
    const hash=[dimension,type,target,createHash('sha256').update(data).digest('hex')].join('/');
    if(attributes.has(hash))return attributes.get(hash);
    const index=doc.accessors.length;
    const view=doc.bufferViews.push({buffer:0,byteOffset:byteLength,byteLength:data.length,target})-1;
    const item={bufferView:view,componentType:type,count:input.length/dimension,type:dimension===1?'SCALAR':'VEC'+dimension};
    if(withBounds){
      item.min=Array(dimension).fill(Infinity);item.max=Array(dimension).fill(-Infinity);
      for(let i=0;i<input.length;i++){
        const axis=i%dimension;item.min[axis]=Math.min(item.min[axis],input[i]);item.max[axis]=Math.max(item.max[axis],input[i]);
      }
    }
    chunks.push(data);
    const padding=aligned(data.length)-data.length;
    if(padding)chunks.push(Buffer.alloc(padding));
    byteLength+=data.length+padding;
    doc.accessors.push(item);attributes.set(hash,index);
    return index;
  }
  function material(mat){
    if(materials.has(mat))return materials.get(mat);
    const index=doc.materials.length;
    doc.materials.push({pbrMetallicRoughness:{baseColorFactor:[mat.color.r,mat.color.g,mat.color.b,1],
      metallicFactor:mat.metalness,roughnessFactor:mat.roughness},doubleSided:mat.side===T.DoubleSide});
    materials.set(mat,index);
    return index;
  }
  function mesh(part){
    const g=part.geometry;
    const primitive={attributes:{POSITION:accessor(g.attributes.position.array,3,5126,34962,true),
      NORMAL:accessor(g.attributes.normal.array,3,5126,34962)},material:material(part.material)};
    if(g.index){
      const indices=g.index.array;
      primitive.indices=accessor(indices,1,indices.BYTES_PER_ELEMENT===4?5125:5123,34963);
    }
    const key=JSON.stringify(primitive);
    if(!meshes.has(key))meshes.set(key,doc.meshes.push({primitives:[primitive]})-1);
    return meshes.get(key);
  }
  function node(object,name){
    const record={};
    const index=doc.nodes.push(record)-1;
    if(name)record.name=name;
    object.updateMatrix();
    if(!object.matrix.equals(new T.Matrix4()))record.matrix=object.matrix.toArray();
    if(object.isMesh)record.mesh=mesh(object);
    if(object.children.length)record.children=object.children.map(child=>node(child));
    return index;
  }
  for(const color of ['w','b'])for(const type of ['p','n','b','r','q','k']){
    doc.scenes[0].nodes.push(node(build(type,color),color+type));
  }
  doc.buffers[0].byteLength=byteLength;
  const json=Buffer.from(JSON.stringify(doc)), jsonSize=aligned(json.length);
  const header=Buffer.alloc(20);
  header.write('glTF');header.writeUInt32LE(2,4);header.writeUInt32LE(28+jsonSize+byteLength,8);
  header.writeUInt32LE(jsonSize,12);header.write('JSON',16);
  const binaryHeader=Buffer.alloc(8);
  binaryHeader.writeUInt32LE(byteLength);binaryHeader.write('BIN',4);
  return Buffer.concat([header,json,Buffer.alloc(jsonSize-json.length,0x20),binaryHeader,...chunks]);
}

const selected=process.argv.slice(2);
const available=[...Object.keys(models),...expandedIds];
for(const id of selected.length?selected:available){
  if(!available.includes(id))throw new Error('Unknown piece set: '+id);
  const build=expandedIds.includes(id)?createExpandedSet(id):await originalFactory(models[id]);
  const data=encodeSet(build);
  const destination=new URL('assets/pieces3d/'+id+'/v1/',root);
  await mkdir(destination,{recursive:true});
  await writeFile(new URL('model.glb',destination),data);
  console.log(id,data.length);
}
