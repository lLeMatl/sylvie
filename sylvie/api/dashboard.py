"""Owner dashboard: one static HTML shell (no external assets) + JSON data endpoints.

The HTML page asks for the API token in the browser, keeps it in localStorage and calls
the /api/v1/* JSON endpoints with it. Everything server-side is permission-checked like
any other route.
"""
from __future__ import annotations

PAGE = """<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sylvie Dashboard</title><style>
:root{--bg:#0b1020;--card:#141a2f;--ink:#e8ecf8;--dim:#8b93ab;--ok:#3ddc84;--bad:#ff6b6b;--line:#242b45}
*{box-sizing:border-box}body{background:var(--bg);color:var(--ink);font-family:Vazirmatn,Tahoma,sans-serif;margin:0;padding:16px}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;color:var(--dim);margin:18px 0 6px}
input,button{font:inherit;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--ink);padding:6px 10px}
button{cursor:pointer}button:hover{filter:brightness(1.2)}
.grid{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(210px,1fr))}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px 12px}
.card b{font-size:18px}.k{color:var(--dim);font-size:12px}
table{width:100%;border-collapse:collapse;font-size:13px}td,th{border-bottom:1px solid var(--line);padding:4px 6px;text-align:right}
.ok{color:var(--ok)}.bad{color:var(--bad)}.row{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
pre{white-space:pre-wrap;font-size:12px;background:#0e1428;border-radius:8px;padding:8px;max-height:220px;overflow:auto}
#login{position:fixed;inset:0;background:var(--bg);display:flex;flex-direction:column;gap:8px;align-items:center;justify-content:center}
#main{display:none}small{color:var(--dim)}</style></head><body>
<div id="login"><h1>🌱 Sylvie</h1><input id="tok" type="password" placeholder="API Token" size="32">
<button onclick="boot()">ورود</button></div><div id="main">
<h1>🌱 Sylvie <small id="ver"></small></h1>
<div class="grid" id="health"></div>
<h2>مدل‌ها</h2><table id="models"></table>
<h2>وظایف اخیر</h2><table id="tasks"></table>
<h2>حافظه</h2><div class="row"><input id="q" placeholder="جستجو در حافظه…" size="28">
<button onclick="memsearch()">جستجو</button></div><pre id="mem">—</pre>
<h2>گراف دانش</h2><div class="grid" id="kg"></div>
<div class="row"><input id="n" placeholder="همسایگی: عبارت" size="24"><button onclick="kgneigh()">نمایش</button></div>
<pre id="kgn">—</pre>
<h2>تناقض‌های باز</h2><table id="contra"></table>
<h2>مهارت‌ها</h2><table id="skills"></table>
<h2>ابزارها و APIهای رایگان</h2><div class="row"><button onclick="hunt()">شکار API</button><span id="huntmsg" class="k"></span></div>
<table id="tools"></table>
<h2>شماره‌ها</h2><div class="row"><input id="pl" placeholder="برچسب" size="12"><input id="pn" placeholder="+49…" size="16">
<button onclick="phoneadd()">افزودن</button></div><table id="phones"></table>
<h2>سنجش‌ها (۲۴ ساعت)</h2><table id="metrics"></table>
<p><small>زمان سرور: <span id="ts"></span> — این صفحه بدون نشتی توکن به هیچ سرور دیگری کار می‌کند.</small></p>
</div><script>
const T=localStorage.getItem('sylvie_tok')||'';
const H={'authorization':'Bearer '+T};
async function j(u,opt){const r=await fetch(u,{...opt,headers:{...H,...(opt&&opt.headers||{})}});
 if(r.status===401){localStorage.removeItem('sylvie_tok');location.reload();throw 0}
 if(!r.ok)throw(await r.json()).error||r.status;return r.json()}
const el=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[<>&]/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;'}[c]));
function card(k,v,cls=''){return `<div class="card"><div class="k">${k}</div><b class="${cls}">${v}</b></div>`}
function tbl(id,head,rows){el(id).innerHTML='<tr>'+head.map(h=>`<th>${h}</th>`).join('')+'</tr>'+
 (rows.length?rows.map(r=>'<tr>'+r.map(c=>`<td>${c}</td>`).join('')+'</tr>').join(''):'<tr><td>—</td></tr>')}
async function boot(){localStorage.setItem('sylvie_tok',el('tok').value.trim()||T);location.reload()}
async function load(){const d=await j('/api/v1/dashboard');el('login').style.display='none';el('main').style.display='block';
 el('ver').textContent='v'+d.version;el('ts').textContent=new Date(d.ts*1000).toLocaleString('fa-IR');
 const h=d.health;el('health').innerHTML=
  card('وضعیت',h.status,h.status==='ok'?'ok':'bad')+card('بار',h.load.join(' · '))+
  card('RAM آزاد',h.ram_available_mb+' MB',h.ram_available_mb<250?'bad':'ok')+
  card('دیسک آزاد',h.disk_free_gb+' GB',h.disk_free_gb<1?'bad':'ok')+
  card('Sandbox',h.sandbox)+card('وظایف ۲۴س',`${d.tasks_done} ✓ / ${d.tasks_failed} ✗`,
   d.tasks_failed>d.tasks_done?'bad':'ok')+card('مهارت‌های فعال',d.skills_enabled)+
  card('گراف دانش',`${d.kg.nodes} گره / ${d.kg.edges} یال`)+card('تناقض باز',d.kg.open_contradictions,
   d.kg.open_contradictions?'bad':'ok');
 tbl('models',['سرویس','مدل','سالم','خطا'],d.models.map(m=>[esc(m.provider),esc(m.model),
  m.healthy?'✅':'⛔',m.failures]));
 tbl('tasks',['شناسه','وضعیت','موضوع'],d.tasks.map(t=>[esc(t.id),esc(t.status),esc((t.prompt||'').slice(0,48))]));
 tbl('skills',['نام','منبع','وضعیت'],d.skills.map(s=>[esc(s.name),esc(s.source),esc(s.status)]));
 tbl('tools',['ابزار','نصب'],d.tools.map(t=>[esc(t.tool),t.installed?'✅':'➖']));
 tbl('phones',['#','برچسب','شماره','تأیید'],d.phones.map(p=>[p.id,esc(p.label),esc(p.number),
  p.verified?'✅':'➖']));
 tbl('metrics',['نام','تعداد','میانگین','مجموع'],d.metrics.map(m=>[esc(m.name),m.n,m.avg,m.total]));
 kg();contra();}
async function kg(){const d=await j('/api/v1/kg');el('kg').innerHTML=d.top.map(n=>
 card(esc(n.kind),`${esc(n.label)} ×${n.mentions}`)).join('')}
async function contra(){const d=await j('/api/v1/kg/contradictions');
 tbl('contra',['#','دلیل'],d.map(c=>[c.id,esc(c.reason)+` <button onclick="resolve(${c.id})">حل</button>`]))}
async function resolve(id){await j('/api/v1/kg/contradictions/'+id,{method:'POST',
 headers:{'content-type':'application/json'},body:'{"status":"ignored"}'});contra()}
async function memsearch(){const q=encodeURIComponent(el('q').value);const d=await j('/api/v1/memory/search?q='+q);
 el('mem').textContent=d.map(m=>`#${m.id} [${m.source}] ${m.content}`).join('\\n\\n')||'چیزی نیافتم'}
async function kgneigh(){const q=encodeURIComponent(el('n').value);const d=await j('/api/v1/kg?q='+q);
 el('kgn').textContent=d.node?`${d.node.label} (${d.node.kind})\\n`+
  d.neighbors.map(n=>`  → ${n.label} [${n.relation} ×${n.weight}]`).join('\\n'):'گره‌ای یافت نشد'}
async function hunt(){el('huntmsg').textContent='…';const d=await j('/api/v1/tools/hunt',{method:'POST'});
 el('huntmsg').textContent=`${d.filter(r=>r.reachable).length}/${d.length} زنده`;load()}
async function phoneadd(){try{await j('/api/v1/phones',{method:'POST',
 headers:{'content-type':'application/json'},body:JSON.stringify({label:el('pl').value,number:el('pn').value})})}catch(e){alert(e)}
 el('pl').value=el('pn').value='';load()}
load();setInterval(load,30000);
</script></body></html>"""
