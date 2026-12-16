"use strict";
const $ = id => document.getElementById(id);
const labels = {
  "Hat":["帽子","#c788ff"],"Sunglasses":["太阳镜","#ffe057"],
  "Upper-clothes":["上衣","#16c4a3"],"Skirt":["半身裙","#f5a623"],
  "Pants":["裤装","#567dfb"],"Dress":["连衣裙","#ff5686"],
  "Belt":["腰带","#59329a"],"Left-shoe":["左鞋","#fa9288"],
  "Right-shoe":["右鞋","#81d53c"],"Bag":["包","#35c9f3"],"Scarf":["围巾","#af62ec"],
  "Helmet":["头盔","#ffbd36"]
};
fetch("/api/status").then(r=>r.json()).then(s=>{
  if ("course_head" in s) $("training-link").hidden=false;
  if (s.course_head) $("upload-hint").textContent=s.flip?"上传使用课程模型与镜像融合 · 最大 16 MB":"上传使用课程训练模型 · 最大 16 MB";
}).catch(()=>{});
const manualHelmetId=254;
// Hand-traced visible boundary in the bundled 512 × 512 flight photograph.
const flightHelmetOutline="M 278 512 C 273 485 273 465 277 443 C 282 413 295 388 314 372 C 324 358 344 349 362 347 C 381 340 399 342 415 345 C 451 352 477 374 488 404 C 494 421 496 439 497 454 L 501 455 L 502 460 L 499 463 Q 508 463 509 479 L 512 486 L 512 503 L 508 512 Z";
function hasFlightOutline(item) {
  return (item.id==="flight" || item.fingerprint==="79b9d861d077d4333ae27f632155f33a22f2f22c465b5365a99b95678f062a3c") &&
    item.metrics.working_size.join("x")==="512x512";
}
const objectNames = {person:"人物",handbag:"手袋",umbrella:"雨伞",backpack:"背包",tie:"领带",suitcase:"行李箱"};
const captions = {runway:"多人走秀 · 遮挡", uniform:"单人肖像 · 制服",flight:"颈环误报 · 复核示例",scarf:"真实围巾 · 复核示例"};
let current;
let result=null, viewVersion=0;
const correctionUpdates=typeof BroadcastChannel==="function"?new BroadcastChannel("fashion-corrections"):null;
const initialView=new URLSearchParams(location.search).get("view");
let mode=["inspect","edit"].includes(initialView)?initialView:"overlay";
let selectionVersion = 0;
function message(text, error=false) {
  $("notice").textContent=text;
  $("notice").classList.toggle("error",error);
}
function sizeFrame() {
  if (!current || ["comparison","inspect","edit"].includes(mode)) return;
  const [w,h]=current.metrics.working_size;
  const scale=Math.min($("stage").clientWidth/w,$("stage").clientHeight/h);
  $("frame").style.width=Math.round(w*scale)+"px";
  $("frame").style.height=Math.round(h*scale)+"px";
}
async function updateMode() {
  if (!result || result.item!==current) return;
  const version=++viewVersion;
  const triple=mode==="comparison";
  const file={reviewed:"reviewed.jpg",overlay:"overlay.jpg",person:"person.png",comparison:"comparison.jpg"}[mode];
  document.querySelectorAll("[data-mode]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.mode===mode)));
  const inspecting=mode==="inspect";
  const editing=mode==="edit";
  $("full-result").hidden=triple||inspecting||editing;
  $("stage").hidden=inspecting || editing;
  $("edit-panel").hidden=!editing;
  $("inspect-panel").hidden=!inspecting;
  $("download").hidden=inspecting || editing;
  document.querySelector('[data-mode="overlay"]').textContent=result.value?"修正结果":"模型预测";
  renderReport(result.metrics);
  if(editing) {
    $("hint").textContent="绿色笔迹补入选中类别，红色笔迹从该类擦除。";
    openEditor(current);
    return;
  }
  if (inspecting) {
    $("hint").textContent="选择核对对象，两侧显示同一位置。";
    showInspection(current);
    return;
  }
  $("frame").style.display=triple?"none":"block";
  $("triptych").hidden=!triple;
  const edited=result.value && mode!=="person";
  let source=current.base+file;
  if(edited) {
    $("download").hidden=true;
    (triple?$("triptych"):$("layer")).removeAttribute("src");
    try {source=await correctedImage(result,triple);}
    catch {
      if(version===viewVersion) $("hint").textContent="修正结果图加载失败，请点当前视图重试。";
      return;
    }
    if(version!==viewVersion) return;
    $("download").hidden=false;
  }
  if (triple) $("triptych").src=source;
  else {
    const reviewing = mode==="reviewed";
    $("layer").src=source;
    $("side-tag").textContent=edited?"人工修正":reviewing?"复核结果":mode==="person"?"人物轮廓":"模型预测";
    sizeFrame();
  }
  $("hint").textContent=triple?"从左到右依次为原图、人物轮廓和服饰解析":"向右拖动可看更多原图，向左拖动可看更多"+$("side-tag").textContent+"。";
  $("download").href=source;
  $("download").download=current.title+"-"+(edited?(triple?"修正后三图对照.png":"人工修正.png"):file);
}
function element(tag, text, cls) {
  const e=document.createElement(tag);
  if (text!==undefined) e.textContent=text;
  if (cls) e.className=cls;
  return e;
}
async function select(item) {
  current=item;
  item.metrics.id2label[manualHelmetId]="Helmet";
  result=null;
  viewVersion++;
  const version=++selectionVersion;
  const value=await readCorrection(item).catch(()=>null);
  if(version!==selectionVersion) return;
  setResult(item,value);
  workshop.show(item,value);
  $("sample-title").textContent=item.title;
  const model=item.metrics.parsing_model||"pretrained";
  const baseName=({ccp_course:"课程逐点模型",ccp_linear_512:"512 分辨率课程模型",ccp_context:"多尺度上下文模型",ccp_point_mlp:"逐点非线性模型"})[model.replace(/_flip$/,"")]||"预训练模型";
  document.querySelector(".report-top .eyebrow").textContent=baseName+(model.endsWith("_flip")?" · 镜像融合":"");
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
  updateSplit();
  updateMode();
}
function setResult(item,value) {
  result={item,value,metrics:value?correctedMetrics(item.metrics,value):null};
  inspection=null;
}
if(correctionUpdates) correctionUpdates.onmessage=event=>{
  if(current && event.data===correctionKey(current)) {
    editor=null;
    select(current);
  }
};
function renderReport(corrected) {
  const m=corrected||current.metrics;
  $("report-title").textContent=corrected?"修正后统计":"解析结果";
  document.querySelector(".report-top .eyebrow").textContent=corrected?"人工修正":"模型输出";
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
  $("dims").textContent="整图分析 "+m.working_size.join(" × ")+" px。黄色框标出检测目标的位置。";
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
function updateSplit() {
  const split=Number($("reveal").value);
  $("frame").style.setProperty("--split",split+"%");
  document.querySelector(".tag.left").hidden=split===0;
  $("side-tag").hidden=split===100;
  document.querySelector("#frame .divider").hidden=split===0 || split===100;
  $("full-result").textContent=split===0?"返回原图对照":"看完整结果";
}
$("reveal").addEventListener("input",updateSplit);
$("full-result").onclick=()=>{
  $("reveal").value=Number($("reveal").value)===0?50:0;
  updateSplit();
};
document.querySelectorAll("[data-mode]").forEach(b=>b.onclick=()=>{
  mode=b.dataset.mode;
  const url=new URL(location.href);
  if(["inspect","edit"].includes(mode)) url.searchParams.set("view",mode);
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
    const digest=await crypto.subtle.digest("SHA-256",await file.arrayBuffer());
    item.fingerprint=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,"0")).join("");
    item.title=file.name;
    const b=element("button",undefined,"card");b.dataset.id=item.id;
    const img=element("img");img.src=item.base+"input";img.alt="";
    const name=element("span",undefined,"label");name.append(element("strong",item.title),element("small","本次上传"));
    b.append(img,name,element("span","","tick"));
    b.onclick=()=>{select(item);message("");};
    $("cards").append(b);
    if (version===selectionVersion) {if(!["inspect","edit"].includes(mode)) mode="overlay";select(item);}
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
  for (let i=0;i<mask.length;i++) {
    const id=mask[i];
    if (!labels[metrics.id2label[id]]) continue;
    const x=i%width, y=Math.floor(i/width);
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
    key:"box-"+(entry.index??i),label:(objectNames[entry.class]||entry.class)+" · 检测框 "+((entry.index??i)+1),
    box:entry.xyxy,score:entry.score
  }));
  const scarf=garments.find(t=>metrics.id2label[t.id]==="Scarf");
  return [...(scarf?[scarf]:[]),...detections,...garments.filter(t=>t!==scarf)];
}

async function showInspection(item) {
  if (inspection?.item===item) return;
  const state={item,value:result.value};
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
      state.value?null:inspectionImage(item.base+"labels.png",width,height)
    ]);
    if (inspection!==state || result?.item!==item) return;
    let mask=state.value?.ids;
    if(!mask) {
      const raw=maskImage.getContext("2d").getImageData(0,0,width,height).data;
      mask=new Uint8Array(width*height);
      for(let i=0;i<mask.length;i++) mask[i]=raw[i*4];
    }
    const targets=inspectionTargets(result.metrics||item.metrics,mask,width);
    Object.assign(state,{photo,mask,targets});
    for (const target of targets) select.add(new Option(target.label,target.key));
    if (!targets.length) {
      $("inspect-status").textContent="模型未输出服饰区域或检测框。";
      return;
    }
    if(state.value && targets.some(t=>t.key==="mask-4")) select.value="mask-4";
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
      if(mask[(row+y)*photo.width+x+col]!==target.id) continue;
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
  $("inspect-caption").textContent=(inspection.value?"人工修正":"模型预测")+" · "+target.label;
  updateVotes();
}

function voteKey(key) {
  const revision=inspection.value?"/"+(inspection.value.revision||"saved"):"";
  return "fashion-review/"+inspection.item.id+revision+"/"+key;
}
function voteFor(key) {
  const storageKey=voteKey(key);
  if (inspectionVotes.has(storageKey)) return inspectionVotes.get(storageKey);
  try {return sessionStorage.getItem(storageKey);} catch {return null;}
}
function updateVotes() {
  const select=$("inspect-target");
  const selected=voteFor(select.value);
  $("fix-target").hidden=selected!=="误判";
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
  const storageKey=voteKey(key);
  inspectionVotes.set(storageKey,value);
  try {
    if(value) sessionStorage.setItem(storageKey,value);
    else sessionStorage.removeItem(storageKey);
  } catch { /* The in-memory vote still applies to this page. */ }
  updateVotes();
};
let editor=null, requestedTarget=null;
const editCanvas=$("edit-canvas");
const palette=Object.fromEntries(Object.entries(labels).map(([name,[,hex]])=>
  [name,hex.slice(1).match(/../g).map(c=>parseInt(c,16))]));

function editorTarget() {
  const [type,index]=$("edit-target").value.split("-");
  return {type,index:Number(index)};
}
function editorOptions(preferred) {
  const menu=$("edit-target"), old=preferred||menu.value;
  menu.replaceChildren();
  for(const [id,name] of Object.entries(editor.item.metrics.id2label)) {
    if(labels[name]) menu.add(new Option(labels[name][0]+(Number(id)===manualHelmetId?" · 人工标注":" · 像素"),"mask-"+id));
  }
  for(const box of editor.value.boxes)
    menu.add(new Option((objectNames[box.class]||box.class)+" · 框 "+(box.index+1),"box-"+box.index));
  menu.value=old;
  if(menu.selectedIndex<0) menu.value="mask-4";
  menu.disabled=false;
  configureEditTarget();
}
function configureEditTarget() {
  const {type,index}=editorTarget(), brush=type==="mask";
  $("brush-controls").hidden=!brush;
  $("remove-box").hidden=brush;
  $("apply-helmet").hidden=!hasFlightOutline(editor.item);
  const menu=$("replace-class");
  menu.replaceChildren(new Option("移除服饰标记","0"));
  for(const [id,name] of Object.entries(editor.item.metrics.id2label))
    if(labels[name] && Number(id)!==index) menu.add(new Option("改为"+labels[name][0],id));
  clearBrush();
  drawEditor();
  $("edit-status").textContent=brush?"在衣物内部涂绿色提示，在误选处涂红色提示，再选择重新分割或仅应用手涂。":"右图统计中的这个检测目标可单独移除。";
}
async function openEditor(item) {
  if(editor?.item===item && editor.ready) {
    if(requestedTarget) editorOptions(requestedTarget);
    requestedTarget=null;
    reportEdits();
    return;
  }
  if(editor?.item===item) return;
  const state={item,history:[],busy:false};
  editor=state;
  const preferred=requestedTarget;requestedTarget=null;
  editCanvas.hidden=true;
  $("edit-diff").hidden=true;
  $("edit-target").disabled=true;
  $("edit-target").replaceChildren();
  $("edit-controls").hidden=true;
  $("edit-status").textContent="正在载入原图和可编辑的像素…";
  const [w,h]=item.metrics.working_size;
  try {
    const [photo,mask,saved]=await Promise.all([
      inspectionImage(item.base+"input",w,h),inspectionImage(item.base+"labels.png",w,h),result.value
    ]);
    if(editor!==state) return;
    const raw=mask.getContext("2d").getImageData(0,0,w,h).data;
    const ids=new Uint8Array(w*h);
    for(let i=0;i<ids.length;i++) ids[i]=raw[4*i];
    const original={ids,boxes:item.metrics.boxes.map((b,index)=>({...b,index}))};
    Object.assign(state,{photo:photo.getContext("2d").getImageData(0,0,w,h),original,
      value:saved||original,marks:new Uint8Array(w*h),ready:true,saved:!!saved});
    editCanvas.width=w;editCanvas.height=h;editCanvas.hidden=false;
    $("edit-controls").hidden=false;
    $("edit-controls").inert=false;
    editorOptions(preferred || (item.metrics.garment_categories.Scarf?"mask-17":"mask-4"));
    reportEdits();
  } catch {
    if(editor!==state) return;
    editor=null;
    $("edit-status").textContent="无法读取图像或本地修正记录，请允许浏览器本地存储后重试。";
  }
}
function drawEditor(highlight=true) {
  renderEditOverlay(editCanvas,editor.value,editor,highlight?editorTarget():null);
  $("undo-edit").disabled=!editor.history.length;
  $("reset-edit").disabled=!editor.saved;
}
function renderEditOverlay(canvas,value,{photo,item},target=null) {
  const ctx=canvas.getContext("2d");
  const pixels=new Uint8ClampedArray(photo.data);
  const colors=Object.fromEntries(Object.entries(item.metrics.id2label).map(([id,name])=>[id,palette[name]]));
  for(let i=0;i<value.ids.length;i++) {
    const color=colors[value.ids[i]];
    if(color) for(let k=0;k<3;k++) pixels[4*i+k]=(pixels[4*i+k]+color[k])/2;
  }
  ctx.putImageData(new ImageData(pixels,photo.width,photo.height),0,0);
  drawResultBoxes(ctx,value.boxes,target);
}
function drawResultBoxes(ctx,boxes,target=null) {
  for(const box of boxes) {
    const [x,y,r,b]=box.xyxy;
    const active=target?.type==="box" && target.index===box.index;
    ctx.lineWidth=active?5:2;ctx.strokeStyle=active?"#fc6748":"#ffe957";
    ctx.strokeRect(x,y,r-x,b-y);
    const fontSize=Math.max(12,Math.round(ctx.canvas.width/55));
    ctx.font="bold "+fontSize+"px sans-serif";
    const text=(objectNames[box.class]||box.class)+" "+(box.index+1);
    const baseline=Math.max(fontSize+4,y-3),height=fontSize+4;
    ctx.fillStyle="#173729";ctx.fillRect(x,baseline-height,ctx.measureText(text).width+7,height+2);
    ctx.fillStyle="white";ctx.fillText(text,x+3,baseline);
  }
}
async function correctedImage(state,triple) {
  const {item,value}=state, [w,h]=item.metrics.working_size;
  if(!state.images) {
    state.images=inspectionImage(item.base+"input",w,h).then(original=>{
      const overlay=document.createElement("canvas");overlay.width=w;overlay.height=h;
      const photo=original.getContext("2d").getImageData(0,0,w,h);
      renderEditOverlay(overlay,value,{photo,item});
      return {original,overlay,url:overlay.toDataURL("image/png")};
    }).catch(err=>{delete state.images;throw err;});
  }
  const {original,overlay,url}=await state.images;
  if(!triple) return url;
  if(state.comparison) return state.comparison;
  const person=await inspectionImage(item.base+"person.png",w,h);
  drawResultBoxes(person.getContext("2d"),value.boxes);
  const sheet=document.createElement("canvas"), scale=Math.min(1,720/h);
  const width=Math.max(1,Math.round(w*scale)),height=Math.max(1,Math.round(h*scale));
  const panel=Math.max(180,width);
  sheet.width=panel*3;sheet.height=height+36;
  const ctx=sheet.getContext("2d");
  ctx.fillStyle="#f6f5ef";ctx.fillRect(0,0,sheet.width,sheet.height);
  ctx.fillStyle="#16382e";ctx.font="16px sans-serif";
  [original,person,overlay].forEach((image,i)=>{
    ctx.fillText(["原图","人物轮廓与检测框","修正后服饰解析"][i],i*panel+8,24);
    ctx.drawImage(image,i*panel+(panel-width)/2,36,width,height);
  });
  state.comparison=sheet.toDataURL("image/png");
  return state.comparison;
}
function showEditDifference() {
  const {original,value,item,photo}=editor;
  const {width,height}=photo;
  let left=width,top=height,right=0,bottom=0;
  const changes=new Map();
  const name=id=>labels[item.metrics.id2label[id]]?.[0]||"未标为服饰";
  if(original.ids!==value.ids) for(let i=0;i<value.ids.length;i++) {
    const from=original.ids[i],to=value.ids[i];
    if(from===to) continue;
    const key=from*256+to;
    changes.set(key,(changes.get(key)||0)+1);
    const x=i%width,y=Math.floor(i/width);
    left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x+1);bottom=Math.max(bottom,y+1);
  }
  const present=new Set(value.boxes.map(b=>b.index));
  for(const b of original.boxes) if(!present.has(b.index)) {
    const key="已移除"+(objectNames[b.class]||b.class)+"检测框";
    changes.set(key,(changes.get(key)||0)+1);
    const [x,y,r,d]=b.xyxy;
    left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,r);bottom=Math.max(bottom,d);
  }
  $("edit-diff").hidden=!changes.size;
  if(!changes.size) return;
  $("edit-changes").textContent=Array.from(changes,([key,count])=>typeof key==="string"?
    key+" "+count+" 个":name(key>>8)+" → "+name(key&255)+"，"+count.toLocaleString("zh-CN")+" 个像素").join("；");
  const pad=Math.max(12,Math.ceil(Math.max(right-left,bottom-top)*0.16));
  const x=Math.max(0,left-pad),y=Math.max(0,top-pad);
  const w=Math.min(width,right+pad)-x,h=Math.min(height,bottom+pad)-y;
  const overlay=document.createElement("canvas");overlay.width=width;overlay.height=height;
  for(const [id,snapshot] of [["diff-before",original],["diff-after",value]]) {
    renderEditOverlay(overlay,snapshot,editor);
    const canvas=$(id);canvas.width=w;canvas.height=h;
    canvas.getContext("2d").drawImage(overlay,x,y,w,h,0,0,w,h);
  }
}
function correctedMetrics(m,value) {
  const counts=new Uint32Array(256);
  for(const id of value.ids) counts[id]++;
  const garments={};
  let total=0;
  for(const [id,name] of Object.entries(m.id2label)) if(labels[name] && counts[id]) {
    garments[name]=counts[id];total+=counts[id];
  }
  return {...m,scarf_review:null,scarf_review_error:null,boxes:value.boxes,
    garment_categories:garments,garment_pixels:total};
}
function reportEdits() {
  if(mode!=="edit" || editor.item!==current) return;
  renderReport(result?.metrics || correctedMetrics(current.metrics,editor.value));
  showEditDifference();
}
function clearBrush() {
  editor.marks.fill(0); editor.pointer=null; editor.dirty=false;
  $("grow").disabled=$("paint").disabled=$("clear-strokes").disabled=true;
}
function brushPoint(e) {
  const rect=editCanvas.getBoundingClientRect();
  return [Math.round((e.clientX-rect.left)*editCanvas.width/rect.width),
    Math.round((e.clientY-rect.top)*editCanvas.height/rect.height)];
}
function brushLine(from,to) {
  const radius=Number($("brush-width").value)/2, kind=Number($("brush-kind").value);
  const [w,h]=editor.item.metrics.working_size;
  const steps=Math.max(1,Math.ceil(Math.hypot(to[0]-from[0],to[1]-from[1])/Math.max(1,radius/2)));
  const ctx=editCanvas.getContext("2d");
  ctx.fillStyle=kind===1?"#60ef89":"#ff625e";
  for(let step=1;step<=steps;step++) {
    const x=from[0]+(to[0]-from[0])*step/steps, y=from[1]+(to[1]-from[1])*step/steps;
    for(let row=Math.max(0,Math.floor(y-radius));row<=Math.min(h-1,y+radius);row++)
      for(let col=Math.max(0,Math.floor(x-radius));col<=Math.min(w-1,x+radius);col++)
        if((col-x)**2+(row-y)**2<=radius**2) editor.marks[row*w+col]=kind;
    ctx.beginPath();ctx.arc(x,y,radius,0,Math.PI*2);ctx.fill();
  }
  editor.dirty=true;
  $("grow").disabled=$("paint").disabled=$("clear-strokes").disabled=false;
}
editCanvas.onpointerdown=e=>{
  if(editor.busy || e.button!==0 || editorTarget().type!=="mask" || editor.pointer) return;
  const point=brushPoint(e);
  editor.pointer={id:e.pointerId,point};
  editCanvas.setPointerCapture(e.pointerId);
  brushLine(point,point);
};
editCanvas.onpointermove=e=>{
  if(editor?.pointer?.id!==e.pointerId) return;
  const point=brushPoint(e);brushLine(editor.pointer.point,point);editor.pointer.point=point;
};
editCanvas.onlostpointercapture=()=>{if(editor) editor.pointer=null;};
$("clear-strokes").onclick=()=>{clearBrush();drawEditor();};
$("edit-target").onchange=configureEditTarget;
$("fix-target").onclick=()=>{
  requestedTarget=$("inspect-target").value;
  document.querySelector('[data-mode="edit"]').click();
};
async function commitEdit(value,note,action="apply") {
  const state=editor;
  if(state.busy) return;
  state.busy=true;
  $("edit-controls").inert=true;
  $("edit-status").textContent="正在保存修正…";
  $("edit-target").disabled=true;
  const saved=value!==state.original;
  try {
    if(saved && (!value.revision || action==="apply")) value={...value,revision:crypto.randomUUID()};
    await writeCorrection(state.item,saved?value:null);
    correctionUpdates?.postMessage(correctionKey(state.item));
    if(action==="undo") state.history.pop();
    else {state.history.push(state.value);if(state.history.length>5) state.history.shift();}
    state.value=value;state.saved=saved;
    if(current && correctionKey(current)===correctionKey(state.item)) {
      setResult(current,saved?value:null);
      workshop.show(current,saved?value:null);
      if(mode!=="edit") updateMode();
    }
    if(editor!==state || current!==state.item) return;
    editorOptions();reportEdits();
    document.querySelector('[data-mode="overlay"]').textContent=saved?"修正结果":"模型预测";
    $("edit-status").textContent=note+"。已保存到本机浏览器。";
    if(mode==="edit" && !$("edit-diff").hidden) $("edit-diff").scrollIntoView({block:"nearest"});
  } catch {
    if(editor===state) $("edit-status").textContent="保存失败，当前修改尚未应用，请重试。";
  } finally {
    state.busy=false;
    if(editor===state){$("edit-controls").inert=false;$("edit-target").disabled=false;}
  }
}
function commitPixels(ids,verb) {
  let changed=0;
  for(let i=0;i<ids.length;i++) if(ids[i]!==editor.value.ids[i]) changed++;
  if(!changed) {
    $("edit-status").textContent="没有像素发生变化，请在缺失或误选的位置下笔，或换一个类别。";
    return;
  }
  commitEdit({...editor.value,ids},verb+" "+changed.toLocaleString()+" 个像素");
}
function applyBrush(expand) {
  const ids=refineWithBrush(editor.value.ids,editor.photo.data,editCanvas.width,
    editor.marks,editorTarget().index,expand,Math.max(18,Number($("brush-width").value)*3));
  commitPixels(ids,expand?"已根据笔迹和附近颜色重新分割，改变":"已按手涂改变");
}
$("grow").onclick=()=>applyBrush(true);
$("apply-helmet").onclick=()=>{
  if(editor.dirty) {
    $("edit-status").textContent="请先应用或清除当前笔迹，再补标头盔。";
    return;
  }
  const mask=document.createElement("canvas");
  mask.width=editCanvas.width;mask.height=editCanvas.height;
  const ctx=mask.getContext("2d");
  ctx.fill(new Path2D(flightHelmetOutline));
  const alpha=ctx.getImageData(0,0,mask.width,mask.height).data;
  const ids=editor.value.ids.slice();
  for(let i=0;i<ids.length;i++) if(alpha[i*4+3]>=128) ids[i]=manualHelmetId;
  $("edit-target").value="mask-"+manualHelmetId;
  configureEditTarget();
  commitPixels(ids,"已按人工轮廓补标头盔，改变");
};
$("paint").onclick=()=>applyBrush(false);
$("replace-mask").onclick=()=>{
  const from=editorTarget().index,to=Number($("replace-class").value);
  if(!editor.value.ids.includes(from)) {
    const name=labels[editor.item.metrics.id2label[from]][0];
    $("edit-status").textContent="当前图中「"+name+"」为 0 像素。"+($("edit-diff").hidden?"":"上方「你的修改」显示已保存的效果。");
    return;
  }
  commitPixels(editor.value.ids.map(id=>id===from?to:id),"已整类修改");
};
$("remove-box").onclick=()=>{
  const index=editorTarget().index;
  commitEdit({...editor.value,boxes:editor.value.boxes.filter(b=>b.index!==index)},"已移除检测框 "+(index+1));
};
$("undo-edit").onclick=()=>commitEdit(editor.history.at(-1),"已撤销上一步","undo");
$("reset-edit").onclick=()=>commitEdit(editor.original,"已恢复初始模型预测");
$("export-edit").onclick=()=>{
  if(editor.dirty) {
    $("edit-status").textContent="请先应用或清除当前笔迹，再下载修正结果。";
    return;
  }
  drawEditor(false);
  const link=document.createElement("a");link.download=editor.item.title+"-人工修正.png";
  link.href=editCanvas.toDataURL("image/png");link.click();drawEditor();
};
startup().catch(e=>message(e.message,true));
