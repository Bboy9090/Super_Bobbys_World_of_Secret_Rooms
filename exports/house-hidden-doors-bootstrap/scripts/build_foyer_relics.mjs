// Export the exact standard-layout game meshes as centered inspection GLBs.
// No Blender dependency; no substitute models or external downloads.
import {buildFoyerMesh} from '../src/foyerEnvironment3d.mjs';
import {mkdirSync,writeFileSync} from 'node:fs';
const model=buildFoyerMesh();
const ids=['foyer-pocket-watch','foyer-wax-seal','foyer-silver-compass','foyer-velvet-glove','foyer-oil-lantern'];
const dest=new URL('../assets/models/relics/',import.meta.url);
mkdirSync(dest,{recursive:true});
for(const id of ids){
 const {start,count}=model.discoveryRanges[id];const all=[...model.indices.subarray(start,start+count)];
 const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
 for(const i of all)for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],model.positions[i*3+k]);hi[k]=Math.max(hi[k],model.positions[i*3+k]);}
 const center=lo.map((v,k)=>(v+hi[k])/2),scale=.95/Math.max(...hi.map((v,k)=>v-lo[k]));
 const groups=new Map();
 for(let i=0;i<all.length;i+=3){
  const tri=all.slice(i,i+3),color=Array.from(model.colors.subarray(tri[0]*3,tri[0]*3+3));
  const key=color.join(',');if(!groups.has(key))groups.set(key,{color,indices:[]});groups.get(key).indices.push(...tri);
 }
 const chunks=[],views=[],accessors=[],materials=[],primitives=[];let size=0;
 function accessor(array,componentType,type,min,max){
  const padding=(4-size%4)%4;if(padding){chunks.push(Buffer.alloc(padding));size+=padding;}
  const b=Buffer.from(array.buffer,array.byteOffset,array.byteLength);const view=views.length;views.push({buffer:0,byteOffset:size,byteLength:b.length});chunks.push(b);size+=b.length;
  const n=accessors.length;accessors.push({bufferView:view,componentType,count:array.length/(type==='VEC3'?3:1),type,...(min?{min,max}:{})});return n;
 }
 for(const {color,indices} of groups.values()){
  const map=new Map(),p=[],n=[],ind=[];
  for(const i of indices){
   if(!map.has(i)){map.set(i,map.size);let a=Array.from(model.positions.subarray(i*3,i*3+3)).map((v,k)=>(v-center[k])*scale),b=Array.from(model.normals.subarray(i*3,i*3+3));
    // Orient the wall-mounted lens toward the inspection camera.
    if(id==='foyer-velvet-glove'){a=[-a[2],a[1],a[0]];b=[-b[2],b[1],b[0]];}
    // Present the seal face at an oblique angle, rather than edge-on.
    if(id==='foyer-wax-seal'){
      const turn=v=>[v[0],v[1]*.5-v[2]*Math.sqrt(.75),v[1]*Math.sqrt(.75)+v[2]*.5];
      a=turn(a);b=turn(b);
    }
    p.push(...a);n.push(...b);}
   ind.push(map.get(i));
  }
  // The original room renderer does not cull back faces. The inspection
  // renderer does: make winding agree with supplied normals for each triangle.
  for(let i=0;i<ind.length;i+=3){
   const [a,b,c]=ind.slice(i,i+3).map(v=>v*3);
   const u=[0,1,2].map(k=>p[b+k]-p[a+k]),v=[0,1,2].map(k=>p[c+k]-p[a+k]);
   const cross=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
   if(cross.reduce((sum,x,k)=>sum+x*(n[a+k]+n[b+k]+n[c+k]),0)<0)[ind[i+1],ind[i+2]]=[ind[i+2],ind[i+1]];
  }
  const mn=[0,1,2].map(k=>Math.min(...p.filter((_,i)=>i%3===k))),mx=[0,1,2].map(k=>Math.max(...p.filter((_,i)=>i%3===k)));
  const position=accessor(new Float32Array(p),5126,'VEC3',mn,mx),normal=accessor(new Float32Array(n),5126,'VEC3'),index=accessor(new Uint16Array(ind),5123,'SCALAR');
  const material=materials.length;materials.push({pbrMetallicRoughness:{baseColorFactor:[...color,1],metallicFactor:0,roughnessFactor:.6}});
  primitives.push({attributes:{POSITION:position,NORMAL:normal},indices:index,material,mode:4});
 }
 const pad=(4-size%4)%4;if(pad)chunks.push(Buffer.alloc(pad));const bin=Buffer.concat(chunks);
 const doc={asset:{version:'2.0',generator:'Secret Rooms game-mesh relic export'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0,name:id}],meshes:[{name:id,primitives}],materials,buffers:[{byteLength:bin.length}],bufferViews:views,accessors};
 let json=Buffer.from(JSON.stringify(doc));json=Buffer.concat([json,Buffer.alloc((4-json.length%4)%4,32)]);
 const head=Buffer.alloc(12),jh=Buffer.alloc(8),bh=Buffer.alloc(8);
 head.writeUInt32LE(0x46546c67);head.writeUInt32LE(2,4);head.writeUInt32LE(28+json.length+bin.length,8);
 jh.writeUInt32LE(json.length);jh.writeUInt32LE(0x4e4f534a,4);bh.writeUInt32LE(bin.length);bh.writeUInt32LE(0x004e4942,4);
 const data=Buffer.concat([head,jh,json,bh,bin]);writeFileSync(new URL(id+'.glb',dest),data);
 console.log(id, data.length,'bytes', count/3,'triangles',materials.length,'materials');
}
