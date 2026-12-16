"use strict";

// Expand brush hints through nearby pixels of similar colour. Distinct seed
// colours stay distinct even when one stroke crosses a textured garment.
function refineWithBrush(ids, rgba, width, marks, target, expand, reach) {
  const result=ids.slice(), n=ids.length;
  const queue=new Int32Array(n), owner=new Int32Array(n);
  owner.fill(-1);
  let tail=0;
  for(let i=0;i<n;i++) {
    if(!marks[i]) continue;
    owner[i]=i;
    queue[tail++]=i;
  }
  for(let head=0;head<tail;head++) {
    const i=queue[head], seed=owner[i], add=marks[seed]===1;
    if(add) result[i]=target;
    else if(ids[i]===target) result[i]=0;
    if(!expand) continue;
    const x=i%width;
    for(const j of [x?i-1:-1,x<width-1?i+1:-1,i-width,i+width]) {
      if(j<0 || j>=n || owner[j]!==-1 || (!add && ids[j]!==target)) continue;
      const dx=j%width-seed%width, dy=Math.floor(j/width)-Math.floor(seed/width);
      if(dx*dx+dy*dy>reach*reach) continue;
      let fromSeed=0, edge=0;
      for(let c=0;c<3;c++) {
        fromSeed+=(rgba[4*j+c]-rgba[4*seed+c])**2;
        edge+=(rgba[4*j+c]-rgba[4*i+c])**2;
      }
      if(fromSeed>48**2 || edge>32**2) continue;
      owner[j]=seed;
      queue[tail++]=j;
    }
  }
  return result;
}

let editDatabase;
function correctionStore() {
  if(!editDatabase) editDatabase=new Promise((resolve,reject)=>{
    const request=indexedDB.open("fashion-image-corrections",1);
    request.onupgradeneeded=()=>request.result.createObjectStore("images");
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
  return editDatabase;
}
function correctionKey(item) {
  const suffix={ccp_course:"/ccp-1",ccp_linear_512:"/ccp-linear-512-1",ccp_context:"/ccp-context-1",ccp_point_mlp:"/ccp-point-1"};
  const model=item.metrics.parsing_model||"pretrained";
  return (item.fingerprint||item.id)+"/"+item.metrics.working_size.join("x")+(suffix[model.replace(/_flip$/,"")]||"")+(model.endsWith("_flip")?"-flip":"");
}
async function readCorrection(item) {
  const db=await correctionStore();
  return new Promise((resolve,reject)=>{
    const req=db.transaction("images").objectStore("images").get(correctionKey(item));
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
}
async function writeCorrection(item,value) {
  const db=await correctionStore();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("images","readwrite");
    const store=tx.objectStore("images");
    if(value) store.put(value,correctionKey(item));
    else store.delete(correctionKey(item));
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error);
  });
}

// Used for local selection when the detector cannot isolate a single wearer.
function componentAt(ids, width, start) {
  const value = ids[start], seen = new Uint8Array(ids.length);
  const queue = new Int32Array(ids.length);
  let head = 0, tail = 1;
  queue[0] = start;
  seen[start] = 1;
  while (head < tail) {
    const index = queue[head++], x = index % width;
    const y = Math.floor(index / width);
    for (let row = Math.max(0, y-1); row <= Math.min(ids.length/width-1, y+1); row++) {
      for (let col = Math.max(0, x-1); col <= Math.min(width-1, x+1); col++) {
        const i = row*width + col;
        if (!seen[i] && ids[i] === value) {
          seen[i] = 1;
          queue[tail++] = i;
        }
      }
    }
  }
  return seen;
}

function extractGarment(source, ids, width, id, region) {
  const bins = new Map();
  let left=width, right=-1, top=ids.length/width, bottom=-1, total=0, lum=0;
  for (let i=0;i<ids.length;i++) {
    if (ids[i]!==id || (region && !region[i])) continue;
    const x=i%width, y=Math.floor(i/width), j=i*4;
    left=Math.min(left,x); right=Math.max(right,x);
    top=Math.min(top,y); bottom=Math.max(bottom,y);
    const r=source[j], g=source[j+1], b=source[j+2];
    const key=(r>>5)*64+(g>>5)*8+(b>>5);
    if (!bins.has(key)) bins.set(key,[0,0,0,0]);
    const bin=bins.get(key); bin[0]++; bin[1]+=r; bin[2]+=g; bin[3]+=b;
    lum+=.2126*r+.7152*g+.0722*b;
    total++;
  }
  if (!total) return null;
  const w=right-left+1, h=bottom-top+1, pixels=new Uint8ClampedArray(w*h*4);
  for (let y=top;y<=bottom;y++) for (let x=left;x<=right;x++) {
    const i=y*width+x;
    if (ids[i]!==id || (region && !region[i])) continue;
    const dest=((y-top)*w+x-left)*4;
    pixels.set(source.subarray(i*4,i*4+3),dest);
    pixels[dest+3]=255;
  }
  const palette=Array.from(bins.values()).sort((a,b)=>b[0]-a[0]).slice(0,3).map(bin=>{
    const hex=bin.slice(1).map(sum=>Math.round(sum/bin[0]).toString(16).padStart(2,"0")).join("");
    return {hex:"#"+hex.toUpperCase(),share:bin[0]/total};
  });
  return {left,top,w,h,pixels,palette,total,meanLum:lum/total};
}

function garmentPixels(cut, tint) {
  if (!tint) return cut.pixels;
  const rgb=[1,3,5].map(i=>parseInt(tint.slice(i,i+2),16));
  const out=cut.pixels.slice();
  for (let i=0;i<out.length;i+=4) {
    if (!out[i+3]) continue;
    const difference=.2126*out[i]+.7152*out[i+1]+.0722*out[i+2]-cut.meanLum;
    for (let c=0;c<3;c++) out[i+c]=rgb[c]+difference*.9;
  }
  return out;
}
