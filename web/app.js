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
let mode = "overlay";
let selectionVersion = 0;
function message(text, error=false) {
  $("notice").textContent=text;
  $("notice").classList.toggle("error",error);
}
function sizeFrame() {
  if (!current || mode==="comparison") return;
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
  $("frame").style.display=triple?"none":"block";
  $("triptych").hidden=!triple;
  if (triple) $("triptych").src=current.base+file;
  else {
    const reviewing = mode==="reviewed";
    $("original").src=current.base+(reviewing?"overlay.jpg":"input");
    $("original").alt=reviewing?"原始服饰预测":"原图";
    document.querySelector(".tag.left").textContent=reviewing?"复核前":"原图";
    $("layer").src=current.base+file;
    $("side-tag").textContent=reviewing?"复核后":mode==="person"?"人物掩码":"服饰解析";
    sizeFrame();
  }
  $("hint").textContent=triple?"从左至右：原图、人物轮廓、服饰解析":mode==="person"?"白色为人物像素，拖动可与原图对照":"拖动分界线对照原图";
  if (mode==="reviewed") $("hint").textContent="拖动分界线：左边是原始预测，右边是复核结果";
  renderReport();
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
  const hasReview=Boolean(item.metrics.scarf_review);
  document.querySelector('[data-mode="reviewed"]').hidden=!hasReview;
  if (hasReview) mode="reviewed";
  else if (mode==="reviewed") mode="overlay";
  document.querySelectorAll(".card").forEach(btn=>{
    const active=btn.dataset.id===item.id;
    btn.setAttribute("aria-pressed",String(active));
    btn.querySelector(".tick").textContent=active?"✓":"";
  });
  $("reveal").value=hasReview?22:42;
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
document.querySelectorAll("[data-mode]").forEach(b=>b.onclick=()=>{mode=b.dataset.mode;updateMode();});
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
    if (version===selectionVersion) {mode="overlay";select(item);}
    message("分析完成。可切换视图或下载结果图。");
  } catch (e) {
    message(e instanceof TypeError?"无法连接本地服务，请重新启动工作台。":e.message,true);
  } finally {$("choose").disabled=false;}
};
startup().catch(e=>message(e.message,true));
