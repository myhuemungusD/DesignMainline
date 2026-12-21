'use strict';
// Preview normals with hard creases. Plain vertex normals average across sharp rims and cavity edges, so large
// faces next to them get fan-shaped shading streaks (worst on phone GPUs and coarse custom templates). A vertex whose
// faces bend by more than CREASE_DEG gets one copy per smooth group. Vertices 0..n-1 keep their ids (copies are
// appended, src maps them back), so per-vertex data and picking stay valid. Preview only; exports never use this.
const CREASE_COS=Math.cos(40*Math.PI/180);
function creaseNormals(positions,indices){
 const n=positions.length/3,faces=indices.length/3,fn=new Float32Array(faces*3),fu=new Float32Array(faces*3),deg=new Uint32Array(n+1);
 for(let f=0;f<faces;f++){const a=indices[f*3]*3,b=indices[f*3+1]*3,c=indices[f*3+2]*3,ux=positions[b]-positions[a],uy=positions[b+1]-positions[a+1],uz=positions[b+2]-positions[a+2],vx=positions[c]-positions[a],vy=positions[c+1]-positions[a+1],vz=positions[c+2]-positions[a+2],x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx,l=Math.hypot(x,y,z)||1;
  fn[f*3]=x;fn[f*3+1]=y;fn[f*3+2]=z;fu[f*3]=x/l;fu[f*3+1]=y/l;fu[f*3+2]=z/l;deg[indices[f*3]+1]++;deg[indices[f*3+1]+1]++;deg[indices[f*3+2]+1]++}
 for(let v=0;v<n;v++)deg[v+1]+=deg[v];const fill=deg.slice(0,n),inc=new Uint32Array(faces*3);for(let k=0;k<faces*3;k++)inc[fill[indices[k]]++]=k;
 const normals=new Float32Array(positions.length),out=Uint32Array.from(indices),extraP=[],extraN=[],src=[];let next=n;
 for(let v=0;v<n;v++){const s=deg[v],e=deg[v+1];if(s===e)continue;let sx=0,sy=0,sz=0;for(let i=s;i<e;i++){const f=(inc[i]/3)|0;sx+=fn[f*3];sy+=fn[f*3+1];sz+=fn[f*3+2]}
  const l=Math.hypot(sx,sy,sz)||1,ax=sx/l,ay=sy/l,az=sz/l;let smooth=true;for(let i=s;i<e&&smooth;i++){const f=(inc[i]/3)|0;if(fu[f*3]*ax+fu[f*3+1]*ay+fu[f*3+2]*az<CREASE_COS)smooth=false}
  if(smooth){normals[v*3]=ax;normals[v*3+1]=ay;normals[v*3+2]=az;continue}
  // Each corner takes the faces within the crease angle of its own face; equal results share one vertex.
  const groups=[];for(let i=s;i<e;i++){const k=inc[i],f=(k/3)|0;let gx=0,gy=0,gz=0;for(let j=s;j<e;j++){const g=(inc[j]/3)|0;if(fu[f*3]*fu[g*3]+fu[f*3+1]*fu[g*3+1]+fu[f*3+2]*fu[g*3+2]>=CREASE_COS){gx+=fn[g*3];gy+=fn[g*3+1];gz+=fn[g*3+2]}}
   const gl=Math.hypot(gx,gy,gz)||1;gx/=gl;gy/=gl;gz/=gl;let id=-1;for(const q of groups)if(q[1]*gx+q[2]*gy+q[3]*gz>.9999){id=q[0];break}
   if(id<0){if(!groups.length){id=v;normals[v*3]=gx;normals[v*3+1]=gy;normals[v*3+2]=gz}else{id=next++;extraP.push(positions[v*3],positions[v*3+1],positions[v*3+2]);extraN.push(gx,gy,gz);src.push(v)}groups.push([id,gx,gy,gz])}
   out[k]=id}}
 const P=new Float32Array(next*3),N=new Float32Array(next*3);P.set(positions);P.set(extraP,positions.length);N.set(normals);N.set(extraN,positions.length);
 return{positions:P,normals:N,indices:out,source:i=>i<n?i:src[i-n],src:Uint32Array.from(src),n,count:next};
}
// The preview worker runs the crease pass off the main thread (it took up to 0.7 s per preview on a phone) and posts
// plain arrays; withSource gives them back the source lookup. Same function, so the shading does not change.
function sharpCap(indices,walls){
 const faces=indices.length/3,isWall=new Uint8Array(faces);for(const f of walls)if(f>=0&&f<faces)isWall[f]=1;
 let capCount=0;for(let f=0;f<faces;f++)if(!isWall[f])capCount++;
 const cap=new Uint32Array(capCount*3);for(let f=0,k=0;f<faces;f++)if(!isWall[f]){cap[k++]=indices[f*3];cap[k++]=indices[f*3+1];cap[k++]=indices[f*3+2]}
 return cap;
}
function previewCrease(positions,indices,walls){
 const c=creaseNormals(positions,walls?.length?sharpCap(indices,walls):indices);
 return{positions:c.positions,normals:c.normals,indices:c.indices,src:c.src,n:c.n,count:c.count,sharp:!!walls?.length};
}
function withSource(c){const n=c.n,src=c.src;return{...c,source:i=>i<n?i:src[i-n]}}
function creasedGeometry(positions,indices,crease){
 const c=crease?withSource(crease):creaseNormals(positions,indices),geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.BufferAttribute(c.positions,3));geo.setAttribute('normal',new THREE.BufferAttribute(c.normals,3));geo.setIndex(new THREE.BufferAttribute(c.indices,1));geo.userData.crease=c;return geo;
}
// Typed arrays and no per-vertex allocations: this runs on the main thread after every Sharp edges preview.
const SHARP_WALL=[.46,.30,.18],SHARP_RAISED=[1,.55,.22],SHARP_BASE=[.80,.78,.74];
function createSharpGeometry(positions,indices,walls,amplitude,crease){
 const b=crease?.built||sharpArrays(positions,indices,walls,amplitude,crease),geo=new THREE.BufferGeometry();
 geo.setAttribute('color',new THREE.BufferAttribute(b.colors,3));geo.setAttribute('position',new THREE.BufferAttribute(b.p,3));geo.setAttribute('normal',new THREE.BufferAttribute(b.n,3));geo.setIndex(new THREE.BufferAttribute(b.out,1));return geo;
}
// The arrays behind createSharpGeometry. The preview worker builds them (crease.built) so the page only wraps them;
// the page builds them itself for results that do not carry them. Same code either way, so the preview is unchanged.
function sharpArrays(positions,indices,walls,amplitude,crease){
 const c=crease?withSource(crease):creaseNormals(positions,sharpCap(indices,walls)),base=c.count;
 const p=new Float32Array((base+walls.length*3)*3),n=new Float32Array(p.length),out=new Uint32Array(c.indices.length+walls.length*3);p.set(c.positions);n.set(c.normals);out.set(c.indices);
 let cursor=base,o=c.indices.length;
 for(const f of walls){const i0=indices[f*3]*3,i1=indices[f*3+1]*3,i2=indices[f*3+2]*3,ax=positions[i0],ay=positions[i0+1],az=positions[i0+2];
  // Same arithmetic as THREE.Vector3 sub/cross/normalize, so the normals do not change.
  const ux=positions[i1]-ax,uy=positions[i1+1]-ay,uz=positions[i1+2]-az,vx=positions[i2]-ax,vy=positions[i2+1]-ay,vz=positions[i2+2]-az;
  let x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx;const s=1/(Math.sqrt(x*x+y*y+z*z)||1);x*=s;y*=s;z*=s;
  for(const id of [i0,i1,i2]){p[cursor*3]=positions[id];p[cursor*3+1]=positions[id+1];p[cursor*3+2]=positions[id+2];n[cursor*3]=x;n[cursor*3+1]=y;n[cursor*3+2]=z;out[o++]=cursor++}}
 const colors=new Float32Array(p.length),count=p.length/3,n0=c.n,src=c.src;
 // Plain writes instead of a typed-array set() per vertex (same values; ~3x faster on 400k-vertex custom models).
 for(let i=0;i<count;i++){const col=i>=base?SHARP_WALL:amplitude[i<n0?i:src[i-n0]]?SHARP_RAISED:SHARP_BASE;colors[i*3]=col[0];colors[i*3+1]=col[1];colors[i*3+2]=col[2]}
 return{p,n,out,colors};
}
