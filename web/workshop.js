"use strict";
const workshop = (() => {
  const get=id=>document.getElementById(id);
  let active=false, ticket=0, item=null, photo=null, ids=null, cut=null, tint=null;
  const srcCanvas=get("pick-photo"), preview=get("cutout"), choices=get("garment-choice");

  function setStatus(text) {get("pick-status").textContent=text;}
  function empty() {
    cut=null; tint=null;
    get("save-cut").disabled=true;
    get("tint").disabled=true;
    get("restore-color").disabled=true;
    choices.disabled=true;
    choices.replaceChildren();
    get("swatches").replaceChildren();
    get("cut-info").textContent="";
    preview.hidden=true;
    srcCanvas.hidden=true;
  }
  async function loadImage(url) {
    const im=new Image();
    im.src=url;
    await im.decode();
    return im;
  }
  function drawCut() {
    preview.width=cut.w; preview.height=cut.h;
    preview.getContext("2d").putImageData(new ImageData(garmentPixels(cut,tint),cut.w,cut.h),0,0);
    preview.hidden=false;
    get("restore-color").disabled=!tint;
    get("tint-value").textContent=tint||"原色";
  }
  function choose(id, region=null) {
    cut=extractGarment(photo.data,ids,photo.width,id,region);
    if (!cut) return;
    const en=item.metrics.id2label[id];
    choices.querySelector('option[value="region"]')?.remove();
    if (region) {
      const local=new Option(labels[en][0]+"（点选局部）","region");
      local.disabled=true; choices.add(local);
    }
    choices.value=region?"region":String(id);
    tint=null;
    get("tint").value=cut.palette[0].hex;
    get("save-cut").disabled=false;
    get("tint").disabled=false;
    get("cut-info").textContent=labels[en][0]+" · "+(region?"点击的连通区域":"全图同类区域")+" · "+
      cut.total.toLocaleString()+" 像素 · "+cut.w+" × "+cut.h+" px";
    const swatches=get("swatches");swatches.replaceChildren();
    for (const {hex,share} of cut.palette) {
      const span=document.createElement("span");
      const chip=document.createElement("i");chip.style.backgroundColor=hex;
      span.append(chip,document.createTextNode(hex+" · "+(100*share).toFixed(1)+"%"));
      swatches.append(span);
    }
    setStatus("点图中的服饰可单独选取相连区域，也可用类别菜单选择全图同类服饰。");
    drawCut();
  }
  async function show(next) {
    item=next;
    const version=++ticket;
    empty(); photo=null; ids=null;
    if (!active || !item) return;
    get("tool-image-name").textContent=item.title;
    get("tint-value").textContent="原色";
    setStatus("正在读取原图与服饰边界…");
    try {
      const maskFile=item.metrics.scarf_review?"reviewed_labels.png":"labels.png";
      const [im,mask]=await Promise.all([loadImage(item.base+"input"),loadImage(item.base+maskFile)]);
      if (ticket!==version) return;
      const [w,h]=item.metrics.working_size;
      if (mask.naturalWidth!==w || mask.naturalHeight!==h) throw Error("mask size");
      srcCanvas.width=w; srcCanvas.height=h;
      const ctx=srcCanvas.getContext("2d",{willReadFrequently:true});
      ctx.drawImage(im,0,0,w,h); photo=ctx.getImageData(0,0,w,h);
      const map=document.createElement("canvas");map.width=w;map.height=h;
      const mc=map.getContext("2d",{willReadFrequently:true});
      mc.drawImage(mask,0,0);const raw=mc.getImageData(0,0,w,h).data;
      ids=new Uint8Array(w*h);const counts=new Uint32Array(256);
      for (let i=0;i<ids.length;i++){ids[i]=raw[i*4];counts[ids[i]]++;}
      srcCanvas.hidden=false;
      const available=Object.entries(item.metrics.id2label)
        .filter(([id,name])=>counts[id] && Object.hasOwn(labels,name)).sort((a,b)=>counts[b[0]]-counts[a[0]]);
      if (!available.length) {setStatus("这张图没有可提取的服饰区域。可以换一张照片。");return;}
      for(const [id,name] of available) choices.add(new Option(labels[name][0],id));
      choices.disabled=false;
      choose(Number(available[0][0]));
    } catch(e) {
      if (ticket===version) setStatus("无法读取抠图所需的图像，请刷新页面并确认本地工作台已更新。");
    }
  }
  choices.onchange=()=>choose(Number(choices.value));
  srcCanvas.onclick=e=>{
    if (!ids || !photo) return;
    const box=srcCanvas.getBoundingClientRect();
    const x=Math.min(photo.width-1,Math.max(0,Math.floor((e.clientX-box.left)*photo.width/box.width)));
    const y=Math.min(photo.height-1,Math.max(0,Math.floor((e.clientY-box.top)*photo.height/box.height)));
    const pos=y*photo.width+x, id=ids[pos];
    if (!Object.hasOwn(labels,item.metrics.id2label[id])) {
      setStatus(id===255?"这里是待确认区域，请点已识别的服饰。":"这里没有识别到服饰，请点衣料、帽子或围巾。");
      return;
    }
    choose(id,componentAt(ids,photo.width,pos));
  };
  get("tint").oninput=e=>{if(cut){tint=e.target.value;drawCut();}};
  get("restore-color").onclick=()=>{if(cut){tint=null;get("tint").value=cut.palette[0].hex;drawCut();}};
  get("save-cut").onclick=()=>{
    if (!cut) return;
    const filename=item.title.replace(/\.[a-z0-9]{2,5}$/i,"")+"-"+choices.selectedOptions[0].text+(tint?"-试色":"")+".png";
    preview.toBlob(blob=>{
      if (!blob) {setStatus("未能生成 PNG，请重试。");return;}
      const url=URL.createObjectURL(blob), link=document.createElement("a");
      link.download=filename;link.href=url;link.click();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
    },"image/png");
  };
  function activate(on) {
    active=on;
    get("workshop").hidden=!on;
    get("analysis-workspace").hidden=on;
    get("show-workshop").setAttribute("aria-pressed",String(on));
    get("show-analysis").setAttribute("aria-pressed",String(!on));
    show(item);
  }
  get("show-workshop").onclick=()=>activate(true);
  get("show-analysis").onclick=()=>activate(false);
  if(new URLSearchParams(location.search).get("tool")==="cutout") activate(true);
  return {show};
})();
