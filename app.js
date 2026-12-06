/* LovePDF Lokal v2 — fix stuck compress */
const { PDFDocument } = PDFLib;
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

const $ = id => document.getElementById(id);
const fmt = b => b > 1048576 ? (b/1048576).toFixed(2)+' MB' : (b/1024).toFixed(1)+' KB';
const log = (el,msg) => { if(el) el.textContent = msg; };

document.querySelectorAll('.tool').forEach(t => t.onclick = () => {
  document.querySelectorAll('.tool').forEach(x => x.classList.remove('active'));
  document.querySelectorAll('.panel').forEach(x => x.classList.remove('active'));
  t.classList.add('active'); $('tab-'+t.dataset.tab).classList.add('active');
});
function setProg(el, pct, txt){ el.classList.remove('hidden'); el.querySelector('.bar').style.width=pct+'%'; el.querySelector('span').textContent=txt||pct+'%'; }
function dl(bytes, el, name){
  if(el.href) URL.revokeObjectURL(el.href);
  el.href = URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
  el.download = name; el.classList.remove('hidden');
}
// drag & drop yang benar (pakai DataTransfer agar input.files valid)
function dropTo(zone, input){
  zone.addEventListener('dragover', e => { e.preventDefault(); zone.style.borderColor='#e5322d'; });
  zone.addEventListener('dragleave', () => zone.style.borderColor='');
  zone.addEventListener('drop', e => {
    e.preventDefault(); zone.style.borderColor='';
    const files = [...e.dataTransfer.files].filter(f=>f.type==='application/pdf');
    if(!files.length) return alert('Hanya file PDF');
    const dt = new DataTransfer();
    if(input.multiple) files.forEach(f=>dt.items.add(f));
    else dt.items.add(files[0]);
    input.files = dt.files;
    input.dispatchEvent(new Event('change'));
  });
}
const canvasToBlob = (cv,q) => new Promise((res,rej)=>cv.toBlob(b=>b?res(b):rej(new Error('toBlob gagal')), 'image/jpeg', q));

/* ================= COMPRESS ================= */
let fileC = null;
$('fileC').addEventListener('change', e => {
  fileC = e.target.files[0] || null;
  log($('infoC'), fileC ? `Dipilih: ${fileC.name} (${fmt(fileC.size)})` : '');
  $('dlC').classList.add('hidden');
  refreshEstimate();
});
dropTo($('dropC'), $('fileC'));

const PRESETS = { extreme:{dpi:72,q:.40,label:'Extreme'}, balanced:{dpi:110,q:.65,label:'Recommended'}, light:{dpi:150,q:.85,label:'Light'} };

// Estimasi live: render 1 halaman sampel per preset → ekstrapolasi ke semua halaman
let estToken = 0;
async function refreshEstimate(){
  const box = $('estC');
  if(!fileC){ box.classList.add('hidden'); return; }
  const my = ++estToken;
  box.classList.remove('hidden');
  box.innerHTML = '⏳ Menghitung estimasi…';
  try{
    const raw = new Uint8Array(await fileC.arrayBuffer());
    const pdf = await pdfjsLib.getDocument({ data: raw.slice(0) }).promise;
    const n = pdf.numPages;
    const sampleIdx = [...new Set([1, Math.ceil(n/2), n])].filter(p=>p>=1&&p<=n).slice(0,2);
    const rows = [];
    for(const key of ['extreme','balanced','light']){
      const { dpi, q, label } = PRESETS[key];
      let total = 0;
      for(const pnum of sampleIdx){
        const page = await pdf.getPage(pnum);
        if(my !== estToken){ try{await pdf.destroy();}catch{} return; }
        const vp = page.getViewport({ scale: dpi/72 });
        const cv = document.createElement('canvas');
        cv.width = Math.max(1,Math.floor(vp.width)); cv.height = Math.max(1,Math.floor(vp.height));
        const ctx = cv.getContext('2d',{alpha:false});
        ctx.fillStyle='#fff'; ctx.fillRect(0,0,cv.width,cv.height);
        await page.render({ canvasContext:ctx, viewport:vp }).promise;
        const blob = await canvasToBlob(cv, q);
        total += blob.size;
        cv.width = cv.height = 0;
        try{ page.cleanup(); }catch{}
      }
      const avg = total / sampleIdx.length;
      const est = Math.round(avg * n + 2048); // + overhead PDF
      const hemat = ((1 - est/fileC.size)*100);
      rows.push({ key, label, est, hemat });
    }
    try{ await pdf.destroy(); }catch{}
    if(my !== estToken) return;
    const sel = document.querySelector('input[name=q]:checked').value;
    let html = `📦 Asli <b>${fmt(fileC.size)}</b> • ${n} halaman — estimasi hasil:`;
    html += '<table>' + rows.map(r=>
      `<tr class="${r.key===sel?'sel':''}"><td>${r.key===sel?'👉 ':''}${r.label}</td><td>~${fmt(r.est)}</td><td class="pct">${r.hemat>=0?('hemat '+r.hemat.toFixed(0)+'%'):('tambah '+Math.abs(r.hemat).toFixed(0)+'%')}</td></tr>`
    ).join('') + '</table><small style="color:#6b7280">Estimasi dari ${sampleIdx.length} halaman sampel — hasil akhir bisa beda ±15%.</small>';
    box.innerHTML = html;
  }catch(err){ console.error(err); box.innerHTML = 'Estimasi gagal: ' + err.message; }
}
document.querySelectorAll('input[name=q]').forEach(r=>r.addEventListener('change', refreshEstimate));

$('btnC').onclick = async (ev) => {
  const btn = ev.currentTarget;
  if(!fileC) return alert('Pilih PDF dulu');
  btn.disabled = true; btn.textContent = 'Memproses…';
  try{
    const mode = document.querySelector('input[name=q]:checked').value;
    const { dpi, q } = PRESETS[mode];
    log($('infoC'), 'Membaca PDF…');
    const buf = new Uint8Array(await fileC.arrayBuffer());
    const src = await pdfjsLib.getDocument({ data: buf }).promise;
    const out = await PDFDocument.create();
    for(let i=1; i<=src.numPages; i++){
      setProg($('progC'), Math.round((i-1)/src.numPages*100), `Halaman ${i}/${src.numPages}…`);
      const page = await src.getPage(i);
      const vp = page.getViewport({ scale: dpi/72 });
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.floor(vp.width));
      cv.height = Math.max(1, Math.floor(vp.height));
      const ctx = cv.getContext('2d', { alpha:false });
      ctx.fillStyle = '#fff'; ctx.fillRect(0,0,cv.width,cv.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const blob = await canvasToBlob(cv, q);
      const jpgBytes = new Uint8Array(await blob.arrayBuffer());
      const jpg = await out.embedJpg(jpgBytes);
      // skala poin PDF = piksel * 72/dpi agar ukuran fisik sama
      const w = cv.width * 72/dpi, h = cv.height * 72/dpi;
      out.addPage([w,h]).drawImage(jpg, { x:0, y:0, width:w, height:h });
      cv.width = cv.height = 0;
      try{ page.cleanup(); }catch{}
      await new Promise(r=>setTimeout(r,0));
    }
    setProg($('progC'), 100, 'Menyimpan…');
    const bytes = await out.save({ useObjectStreams:true });
    try{ await src.destroy(); }catch{}
    dl(bytes, $('dlC'), fileC.name.replace(/\.pdf$/i,'')+'-compressed.pdf');
    const hemat = ((1 - bytes.length/fileC.size)*100).toFixed(1);
    log($('infoC'), `Asli ${fmt(fileC.size)} → Hasil ${fmt(bytes.length)} (hemat ${hemat}%) • ${mode.toUpperCase()}`);
    setProg($('progC'), 100, 'Selesai ✓');
  }catch(err){
    console.error(err);
    log($('infoC'), 'GAGAL: ' + (err && err.message ? err.message : err) + ' — coba file lain / refresh halaman (butuh internet sekali untuk CDN).');
  }finally{
    btn.disabled = false; btn.textContent = 'Compress Sekarang';
  }
};

/* ================= MERGE ================= */
let filesM = [];
$('fileM').addEventListener('change', e => { filesM=[...e.target.files]; renderM(); });
function renderM(){
  const ul=$('listM'); ul.innerHTML='';
  filesM.forEach((f,i)=>{
    const li=document.createElement('li');
    const nm=document.createElement('span'); nm.textContent=`${i+1}. ${f.name} (${fmt(f.size)})`;
    const s=document.createElement('span');
    [['↑',()=>{ if(i>0){ [filesM[i-1],filesM[i]]=[filesM[i],filesM[i-1]]; renderM(); } }],
     ['↓',()=>{ if(i<filesM.length-1){ [filesM[i+1],filesM[i]]=[filesM[i],filesM[i+1]]; renderM(); } }],
     ['✕',()=>{ filesM.splice(i,1); renderM(); }]].forEach(([t,fn])=>{ const b=document.createElement('button'); b.type='button'; b.textContent=t; b.onclick=fn; s.append(b); });
    li.append(nm,s); ul.append(li);
  });
}
$('btnM').onclick = async (ev) => {
  const btn=ev.currentTarget;
  if(filesM.length<2) return alert('Pilih minimal 2 PDF');
  btn.disabled=true; btn.textContent='Menggabung…';
  try{
    const out=await PDFDocument.create();
    for(const f of filesM){
      const d=await PDFDocument.load(new Uint8Array(await f.arrayBuffer()));
      (await out.copyPages(d, d.getPageIndices())).forEach(p=>out.addPage(p));
    }
    dl(await out.save({useObjectStreams:true}), $('dlM'), 'merged.pdf');
  }catch(err){ console.error(err); alert('Merge gagal: '+err.message); }
  finally{ btn.disabled=false; btn.textContent='Gabungkan Sekarang'; }
};

/* ================= SPLIT ================= */
let fileS=null, splitTotal=0;
$('fileS').addEventListener('change', async e => {
  fileS=e.target.files[0] || null; if(!fileS) return;
  try{
    const raw = await fileS.arrayBuffer();
    const d=await PDFDocument.load(new Uint8Array(raw.slice(0)));
    splitTotal=d.getPageCount();
    log($('infoS'), `${fileS.name} — ${splitTotal} halaman`);
    const pdf=await pdfjsLib.getDocument({ data: new Uint8Array(raw) }).promise;
    const pg=await pdf.getPage(1); const vp=pg.getViewport({ scale:.4 });
    const cv=document.createElement('canvas'); cv.width=vp.width; cv.height=vp.height;
    await pg.render({ canvasContext:cv.getContext('2d'), viewport:vp }).promise;
    $('prevS').innerHTML=''; $('prevS').append(cv);
    try{ await pdf.destroy(); }catch{}
  }catch(err){ console.error(err); log($('infoS'),'Gagal membaca PDF: '+err.message); }
});
function parseRanges(str,max){
  const set=new Set();
  for(const part of String(str||'').split(',')){
    const p=part.trim(); if(!p) continue;
    if(p.includes('-')){
      let [a,b]=p.split('-').map(Number);
      if(isNaN(a)||isNaN(b)) throw new Error('format salah');
      for(let i=Math.min(a,b); i<=Math.max(a,b); i++) if(i>=1&&i<=max) set.add(i-1);
    } else {
      const n=Number(p);
      if(isNaN(n)||n<1||n>max) throw new Error(`halaman ${p} di luar 1–${max}`);
      set.add(n-1);
    }
  }
  return [...set].sort((a,b)=>a-b);
}
$('btnS').onclick = async (ev) => {
  const btn=ev.currentTarget;
  if(!fileS) return alert('Pilih PDF dulu');
  btn.disabled=true; btn.textContent='Memisah…';
  const box=$('outS'); box.innerHTML='';
  try{
    const src=await PDFDocument.load(new Uint8Array(await fileS.arrayBuffer()));
    const mode=document.querySelector('input[name=sm]:checked').value;
    const mk=async(idx,name)=>{
      const d=await PDFDocument.create();
      (await d.copyPages(src,idx)).forEach(p=>d.addPage(p));
      const blob=new Blob([await d.save({useObjectStreams:true})],{type:'application/pdf'});
      const a=document.createElement('a'); a.className='btn success big';
      a.href=URL.createObjectURL(blob); a.download=name; a.textContent='⬇ '+name; box.append(a);
    };
    if(mode==='all'){
      const zip=new JSZip();
      for(let i=0;i<src.getPageCount();i++){
        const d=await PDFDocument.create();
        const [p]=await d.copyPages(src,[i]); d.addPage(p);
        zip.file(`halaman-${i+1}.pdf`, await d.save());
      }
      const blob=await zip.generateAsync({type:'blob'});
      const a=document.createElement('a'); a.className='btn success big';
      a.href=URL.createObjectURL(blob); a.download='split.zip'; a.textContent='⬇ Download split.zip';
      box.append(a);
    } else {
      const idx=parseRanges($('ranges').value, src.getPageCount());
      if(!idx.length) throw new Error('Isi range dulu, contoh: 1-3, 5');
      await mk(idx,'split.pdf');
    }
  }catch(err){ console.error(err); alert('Split gagal: '+err.message); }
  finally{ btn.disabled=false; btn.textContent='Split Sekarang'; }
};
