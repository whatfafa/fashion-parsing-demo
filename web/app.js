"use strict";
const $ = id => document.getElementById(id);
const labels = {
  "Hat":["帽子","#c788ff"],"Sunglasses":["太阳镜","#ffe057"],
  "Upper-clothes":["上衣","#16c4a3"],"Skirt":["半身裙","#f5a623"],
  "Pants":["裤装","#567dfb"],"Dress":["连衣裙","#ff5686"],
  "Belt":["腰带","#59329a"],"Left-shoe":["左鞋","#fa9288"],
  "Right-shoe":["右鞋","#81d53c"],"Bag":["包","#35c9f3"],"Scarf":["围巾","#af62ec"]
};
const objectNames = {person:"人物",handbag:"手袋",umbrella:"雨伞",backpack:"背包",tie:"领带",suitcase:"行李箱"};
const captions = {runway:"多人走秀 · 遮挡", uniform:"单人肖像 · 制服",flight:"颈环误报 · 复核示例",scarf:"真实围巾 · 复核示例"};
let current;
let mode = new URLSearchParams(location.search).get("view")==="inspect"?"inspect":"overlay";
let selectionVersion = 0;
function message(text, error=false) {
  $("notice").textContent=text;
  $("notice").classList.toggle("error",error);
}
function sizeFrame() {
  if (!current || mode==="comparison" || mode==="inspect") return;
  const [w,h]=current.metrics.working_size;
  const scale=Math.min($("stage").clientWidth/w,$("stage").clientHeight/h);
  $("frame").style.width=Math.round(w*scale)+"px";
  $("frame").style.height=Math.round(h*scale)+"px";
}
function updateMode() {
  if (!current) return;
  const triple=mode==="comparison";
  const file={reviewed:"reviewed.jpg",overlay:"overlay.jpg",person:"person.png",comparison:"comparison.jpg"}[mode];
  document.querySelectorAll("[data-mode]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.mode===mode)));
  const inspecting=mode==="inspect";
  $("stage").hidden=inspecting;
  $("inspect-panel").hidden=!inspecting;
  $("download").hidden=inspecting;
  renderReport();
  if (inspecting) {
    $("hint").textContent="选择核对对象，两侧显示同一位置。";
    showInspection(current);
    return;
  }
  $("frame").style.display=triple?"none":"block";
  $("triptych").hidden=!triple;
  if (triple) $("triptych").src=current.base+file;
  else {
    const reviewing = mode==="reviewed";
    $("layer").src=current.base+file;
    $("side-tag").textContent=reviewing?"复核结果":mode==="person"?"人物轮廓":"模型预测";
    sizeFrame();
  }
  $("hint").textContent=triple?"从左到右依次为原图、人物轮廓和服饰解析":"向右拖动可看更多原图，向左拖动可看更多"+$("side-tag").textContent+"。";
  $("download").href=current.base+file;
  $("download").download=current.title+"-"+file;
}
function element(tag, text, cls) {
  const e=document.createElement(tag);
  if (text!==undefined) e.textContent=text;
  if (cls) e.className=cls;
  return e;
}
function select(item) {
  current=item;
  workshop.show(item);
  selectionVersion++;
  $("sample-title").textContent=item.title;
  $("original").src=item.base+"input";
  $("view-original").href=item.base+"input";
  const url=new URL(location.href);
  url.hash=Object.hasOwn(captions,item.id)?item.id:"";
  history.replaceState(null,"",url);
  const hasReview=Boolean(item.metrics.scarf_review);
  document.querySelector('[data-mode="reviewed"]').hidden=!hasReview;
  if (!hasReview && mode==="reviewed") mode="overlay";
  document.querySelectorAll(".card").forEach(btn=>{
    const active=btn.dataset.id===item.id;
    btn.setAttribute("aria-pressed",String(active));
    btn.querySelector(".tick").textContent=active?"✓":"";
  });
  $("reveal").value=50;
  $("frame").style.setProperty("--split",$("reveal").value+"%");
  updateMode();
}
function renderReport() {
  const m=current.metrics;
  const r=m.scarf_review;
  const reviewing=mode==="reviewed" && r;
  const countsByClass={...m.garment_categories};
  const total=m.garment_pixels-(reviewing?r.unresolved_pixels:0);
  const note=$("review-note");
  note.hidden=!r && !m.scarf_review_error;
  if (r) {
    const number=n=>n.toLocaleString("zh-CN");
    note.replaceChildren(element("strong",reviewing?"围巾复核结果":"当前显示原始模型输出"));
    let summary="原判围巾 "+number(r.proposed_pixels)+" 像素，复核保留 "+number(r.retained_pixels)+" 像素。";
    if (r.unresolved_pixels) {
      const ring=r.regions.some(v=>v.best_match==="helmet_ring" && v.status==="needs_review");
      summary+=ring?"局部外观更接近硬质颈环。":"部分区域缺少足够的围巾特征。";
      summary+=reviewing?"黄色斜线标记待确认区域，该部分已从服饰统计中扣除。":"点击「围巾复核」查看待确认区域。";
    } else summary+="两次模型判断均支持围巾。";
    note.append(element("p",summary));
    if (reviewing) {
      if (r.retained_pixels) countsByClass.Scarf=r.retained_pixels;
      else delete countsByClass.Scarf;
    }
  } else note.textContent=m.scarf_review_error||"";
  $("box-count").textContent=m.boxes.length;
  $("coverage").textContent=(100*total/m.total_pixels).toFixed(2)+"%";
  $("threshold").textContent=m.threshold.toFixed(2);
  $("dims").textContent="工作图 "+m.working_size.join(" × ")+" px";
  const list=$("classes");list.replaceChildren();
  const entries=Object.entries(countsByClass).sort((a,b)=>b[1]-a[1]);
  for (const [key,count] of entries) {
    const [title,color]=labels[key]||[key,"#9aa"];
    const percent=100*count/total;
    const row=element("div",undefined,"category");
    row.title=title+" · "+count.toLocaleString()+" 像素";
    const label=element("span",undefined,"cat-label");
    const dot=element("i");dot.style.background=color;
    label.append(dot,document.createTextNode(title));
    const track=element("b"),fill=element("i");fill.style.width=percent+"%";track.append(fill);
    row.append(label,track,element("output",percent<.1?"<0.1%":percent.toFixed(1)+"%"));
    list.append(row);
  }
  if (!entries.length) list.append(element("p","未检出服饰像素。","empty"));
  const counts={};
  for (const b of m.boxes) counts[b.class]=(counts[b.class]||0)+1;
  $("objects").replaceChildren(...Object.entries(counts).map(([k,n])=>element("span",(objectNames[k]||k)+" × "+n)));
  if (!m.boxes.length) $("objects").append(element("span","无达阈值的目标"));
}
async function startup() {
  const response=await fetch("/api/examples");
  if (!response.ok) throw Error("无法载入示例。请刷新页面重试。");
  const samples=await response.json();
  for (const s of samples) {
    const b=element("button",undefined,"card");b.dataset.id=s.id;
    const img=element("img");img.src=s.base+"input";img.alt="";
    const name=element("span",undefined,"label");name.append(element("strong",s.title),element("small",captions[s.id]));
    b.append(img,name,element("span","","tick"));b.onclick=()=>{select(s);if (!$("choose").disabled) message("");};
    $("cards").append(b);
  }
  select(samples.find(s=>"#"+s.id===location.hash)||samples.find(s=>s.id==="scarf")||samples[0]);
}
$("reveal").addEventListener("input",event=>$("frame").style.setProperty("--split",event.target.value+"%"));
document.querySelectorAll("[data-mode]").forEach(b=>b.onclick=()=>{
  mode=b.dataset.mode;
  const url=new URL(location.href);
  if(mode==="inspect") url.searchParams.set("view",mode);
  else url.searchParams.delete("view");
  history.replaceState(null,"",url);
  updateMode();
});
new ResizeObserver(sizeFrame).observe($("stage"));
$("choose").onclick=()=>$("file").click();
$("file").onchange=async event=>{
  const file=event.target.files[0];event.target.value="";
  if (!file) return;
  if (file.size>16*1024*1024 || !file.size) return message("请选择 16 MB 以内的非空图片。",true);
  const version=selectionVersion;
  $("choose").disabled=true;
  message("正在本机分析「"+file.name+"」… 首次运行需要加载模型。");
  try {
    const res=await fetch("/api/analyze",{method:"POST",headers:{"Content-Type":"application/octet-stream"},body:file});
    const item=await res.json();if (!res.ok) throw Error(item.error||"分析失败。");
    item.title=file.name;
    const b=element("button",undefined,"card");b.dataset.id=item.id;
    const img=element("img");img.src=item.base+"input";img.alt="";
    const name=element("span",undefined,"label");name.append(element("strong",item.title),element("small","本次上传"));
    b.append(img,name,element("span","","tick"));
    b.onclick=()=>{select(item);message("");};
    $("cards").append(b);
    if (version===selectionVersion) {if(mode!=="inspect") mode="overlay";select(item);}
    message("分析完成。可切换视图或下载结果图。");
  } catch (e) {
    message(e instanceof TypeError?"无法连接本地服务，请重新启动工作台。":e.message,true);
  } finally {$("choose").disabled=false;}
};
let inspection=null;
const inspectionVotes=new Map();

async function inspectionImage(url,width,height) {
  const image=new Image();
  image.src=url;
  await image.decode();
  const canvas=document.createElement("canvas");
  canvas.width=width;
  canvas.height=height;
  canvas.getContext("2d").drawImage(image,0,0,width,height);
  return canvas;
}

function inspectionTargets(metrics,mask,width) {
  const bounds=new Map();
  for (let i=0;i<mask.length;i+=4) {
    const id=mask[i];
    if (!labels[metrics.id2label[id]]) continue;
    const index=i/4, x=index%width, y=Math.floor(index/width);
    if (!bounds.has(id)) bounds.set(id,[x,y,x+1,y+1]);
    const box=bounds.get(id);
    box[0]=Math.min(box[0],x); box[1]=Math.min(box[1],y);
    box[2]=Math.max(box[2],x+1); box[3]=Math.max(box[3],y+1);
  }
  const garments=Array.from(bounds,([id,box])=>{
    const [name,color]=labels[metrics.id2label[id]];
    return {key:"mask-"+id,label:name+" · 分割区域",box,id,color};
  });
  const detections=metrics.boxes.map((entry,i)=>({
    key:"box-"+i,label:(objectNames[entry.class]||entry.class)+" · 检测框 "+(i+1),
    box:entry.xyxy,score:entry.score
  }));
  const scarf=garments.find(t=>metrics.id2label[t.id]==="Scarf");
  return [...(scarf?[scarf]:[]),...detections,...garments.filter(t=>t!==scarf)];
}

async function showInspection(item) {
  if (inspection?.item===item) return;
  const state={item};
  inspection=state;
  const select=$("inspect-target");
  select.disabled=true;
  select.replaceChildren();
  $("inspect-evidence").hidden=true;
  $("inspect-status").textContent="正在读取原图和预测区域…";
  const [width,height]=item.metrics.working_size;
  try {
    const [photo,maskImage]=await Promise.all([
      inspectionImage(item.base+"input",width,height),
      inspectionImage(item.base+"labels.png",width,height)
    ]);
    if (inspection!==state) return;
    const mask=maskImage.getContext("2d").getImageData(0,0,width,height).data;
    const targets=inspectionTargets(item.metrics,mask,width);
    Object.assign(state,{photo,mask,targets});
    for (const target of targets) select.add(new Option(target.label,target.key));
    if (!targets.length) {
      $("inspect-status").textContent="模型未输出服饰区域或检测框。";
      return;
    }
    select.disabled=false;
    $("inspect-evidence").hidden=false;
    drawInspection();
  } catch {
    if (inspection!==state) return;
    inspection=null;
    $("inspect-status").textContent="未能读取预测区域，请重新点「局部核对」重试。";
  }
}

function drawInspection() {
  const {photo,mask,targets}=inspection;
  const target=targets[$("inspect-target").selectedIndex];
  const [left,top,right,bottom]=target.box;
  const pad=Math.max(14,Math.ceil(Math.max(right-left,bottom-top)*0.18));
  const x=Math.max(0,left-pad), y=Math.max(0,top-pad);
  const w=Math.min(photo.width,right+pad)-x, h=Math.min(photo.height,bottom+pad)-y;
  for (const canvas of [$("inspect-source"),$("inspect-prediction")]) {
    canvas.width=w; canvas.height=h;
    canvas.getContext("2d").drawImage(photo,x,y,w,h,0,0,w,h);
  }
  const ctx=$("inspect-prediction").getContext("2d");
  if (target.id!==undefined) {
    const region=ctx.getImageData(0,0,w,h);
    const rgb=target.color.slice(1).match(/../g).map(hex=>parseInt(hex,16));
    for(let row=0;row<h;row++) for(let col=0;col<w;col++) {
      if(mask[((row+y)*photo.width+x+col)*4]!==target.id) continue;
      const p=(row*w+col)*4;
      for(let c=0;c<3;c++) region.data[p+c]=region.data[p+c]*0.4+rgb[c]*0.6;
    }
    ctx.putImageData(region,0,0);
    $("inspect-status").textContent="对照左图，查看右侧色块是否覆盖了所选衣物。";
  } else {
    ctx.strokeStyle="#ffe65b"; ctx.lineWidth=Math.max(2,Math.max(w,h)/110);
    ctx.strokeRect(left-x,top-y,right-left,bottom-top);
    $("inspect-status").textContent="模型置信度 "+(100*target.score).toFixed(1)+"%。请对照左图，判断框内是否有该物品。";
  }
  $("inspect-caption").textContent="模型预测 · "+target.label;
  updateVotes();
}

function voteFor(key) {
  const storageKey="fashion-review/"+inspection.item.id+"/"+key;
  if (inspectionVotes.has(storageKey)) return inspectionVotes.get(storageKey);
  try {return sessionStorage.getItem(storageKey);} catch {return null;}
}
function updateVotes() {
  const select=$("inspect-target");
  const selected=voteFor(select.value);
  for(const button of document.querySelectorAll("[data-vote]"))
    button.setAttribute("aria-pressed",String(button.dataset.vote===selected));
  let reviewed=0;
  for(const [i,target] of inspection.targets.entries()) {
    const vote=voteFor(target.key);
    select.options[i].textContent=target.label+(vote?"（"+vote+"）":"");
    if(vote) reviewed++;
  }
  $("inspect-summary").textContent="本图已核对 "+reviewed+" / "+inspection.targets.length+" 项。再次点选同一判断可撤销。";
}
$("inspect-target").onchange=drawInspection;
for(const button of document.querySelectorAll("[data-vote]")) button.onclick=()=>{
  const key=$("inspect-target").value;
  const value=voteFor(key)===button.dataset.vote?null:button.dataset.vote;
  const storageKey="fashion-review/"+inspection.item.id+"/"+key;
  inspectionVotes.set(storageKey,value);
  try {
    if(value) sessionStorage.setItem(storageKey,value);
    else sessionStorage.removeItem(storageKey);
  } catch { /* The in-memory vote still applies to this page. */ }
  updateVotes();
};
startup().catch(e=>message(e.message,true));
