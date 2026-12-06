{
const MONTH = 11, YEAR = 2026; // dezembro (0-index)
const BUCKET = 'fotos';
const WD = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const WD_PT = ['Domingo','Segunda','Terça','Quarta','Quinta','Sexta','Sábado'];
const T = (h,t,l)=>({h,t,l});
const treino = T('18h','treino','life'), cam = T('19h','caminhada','');
const DAYS = {
  1:[treino,cam], 2:[treino,cam],
  3:[T('14h','ficar juntos',"Ana's House"),treino],
  4:'X', 5:[T('14h','Requeijão',"Tete's House")],
  6:[T('19h','Raffus','Raffus-RGT')], 7:[treino,cam], 8:'X',
  9:[T('15h','treino','life')], 10:[treino,cam],
  11:[T('19h30','bingo','Salão Paroquial')], 12:[T('19h30','bingo','Salão Paroquial')],
  13:'?', 14:[treino,cam], 15:'X', 16:[T('15h','treino','life')],
  17:[T('15h','treino','Panobianco')], 18:[treino],
  19:[T('15h','treino','ProForma'),T('17h','Mequi','Mequi')],
  20:[T('14h','Dia com AMOR',"Tete's House")],
  21:[treino,cam], 22:[treino,cam], 23:[treino,cam],
  29:[T('19h30','Date','A definir')], 31:'?'
};

const $ = id=>document.getElementById(id);
const esc = s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let photos = {};      // dia -> [{id, caminho, url, thumb, tipo, duracao}]

// Limites de vídeo: o plano gratuito do Supabase aceita no máximo 50 MB por arquivo
const VIDEO_MAX_MB = 50;
const VIDEO_MAX_SEG = 60;
// Capa genérica para vídeo sem miniatura
const VIDEO_PH = 'data:image/svg+xml,' + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 160 160'><rect width='160' height='160' fill='#3a2830'/><circle cx='80' cy='80' r='34' fill='#fff' opacity='.9'/><path d='M70 62v36l30-18z' fill='#3a2830'/></svg>");
const fmtDur = s => `${Math.floor(s/60)}:${String(Math.round(s%60)).padStart(2,'0')}`;
const playBadge = p => p.tipo === 'video' ? `<span class="vbadge" aria-hidden="true"><svg viewBox="0 0 24 24" width="12" height="12"><path d="M7 5v14l12-7z" fill="currentColor"/></svg>${p.duracao ? fmtDur(p.duracao) : ''}</span>` : '';
let user = null;
let openDay = null, lbList = [], lbIdx = 0;
let custom = {};                       // dia -> {tipo, eventos} salvo no Supabase
let editing = false, draft = [], draftTipo = 'eventos';

// Programação do dia: a versão editada (se houver) tem prioridade sobre a original
function dayData(n){
  const c = custom[n];
  if(!c) return DAYS[n];
  if(c.tipo === 'X' || c.tipo === '?') return c.tipo;
  return c.eventos.length ? c.eventos : undefined;
}

function setStatus(txt, cls){ $('statusTxt').textContent = txt; $('status').className = 'status ' + (cls||''); }

/* ---------- Supabase ---------- */
const cfg = window.PLANNER_CONFIG || {};
const configured = cfg.SUPABASE_URL && !cfg.SUPABASE_URL.includes('SEU-PROJETO') && cfg.SUPABASE_KEY && !cfg.SUPABASE_KEY.includes('COLE-AQUI');
const sb = (configured && window.supabase) ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_KEY) : null;

// Reduz uma imagem (File/Blob) para no máximo `max` px no lado maior.
// Sem `falha`, devolve o arquivo original se o navegador não conseguir ler a imagem.
async function shrink(file, max = 1800, qualidade = .85, falha = file){
  try{
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max/Math.max(bmp.width,bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width*k); c.height = Math.round(bmp.height*k);
    c.getContext('2d').drawImage(bmp,0,0,c.width,c.height);
    return await new Promise(r=>c.toBlob(b=>r(b||falha),'image/jpeg',qualidade));
  }catch(e){ return falha; }
}
const MINI_PX = 420;                                   // miniatura usada no calendário, timeline e galeria
const miniatura = blob => shrink(blob, MINI_PX, .72, null);
const CACHE_ANO = { cacheControl: '31536000' };       // arquivos nunca mudam: o navegador pode guardar por 1 ano

/* ---------- Links assinados reaproveitados ---------- */
// O bucket é privado, então cada arquivo precisa de um link assinado.
// Guardar o link no navegador mantém o endereço igual entre visitas,
// e assim o navegador reaproveita a imagem que já baixou em vez de baixar de novo.
const LINK_VALIDADE = 60*60*24*7;                      // 7 dias
const LINKS_KEY = 'planner-links-v1';
let links = {};
try{ links = JSON.parse(localStorage.getItem(LINKS_KEY) || '{}'); }catch(e){ links = {}; }
async function assinar(paths){
  const agora = Date.now(), margem = 12*3600*1000;    // renova quando faltar menos de 12h
  const faltam = [...new Set(paths)].filter(p=>!links[p] || links[p].exp - agora < margem);
  if(faltam.length){
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrls(faltam, LINK_VALIDADE);
    if(error) throw error;
    data.forEach(s=>{ if(s.signedUrl) links[s.path] = { url:s.signedUrl, exp: agora + LINK_VALIDADE*1000 }; });
  }
  // descarta links vencidos e salva
  for(const p in links) if(links[p].exp < agora) delete links[p];
  try{ localStorage.setItem(LINKS_KEY, JSON.stringify(links)); }catch(e){}
  const out = {}; paths.forEach(p=>{ if(links[p]) out[p] = links[p].url; });
  return out;
}

async function loadPhotos(){
  if(!sb || !user){ photos = {}; render(); return; }
  setStatus('Carregando fotos…');
  const { data, error } = await sb.from('fotos').select('id,dia,caminho,criado_em,tipo,capa,duracao,mini').order('criado_em');
  if(error){ setStatus('Não consegui carregar as fotos: ' + error.message, 'warn'); return; }
  const out = {};
  if(data.length){
    const paths = data.flatMap(r=>[r.caminho, r.capa, r.mini].filter(Boolean));
    let urlOf;
    try{ urlOf = await assinar(paths); }
    catch(e2){ setStatus('Erro ao gerar links das fotos: ' + e2.message, 'warn'); return; }
    data.forEach(r=>{
      if(!urlOf[r.caminho]) return;
      const video = r.tipo === 'video';
      (out[r.dia] ||= []).push({ id:r.id, caminho:r.caminho, capa:r.capa, mini:r.mini, tipo:video ? 'video' : 'foto', duracao:r.duracao,
        url:urlOf[r.caminho],
        // miniatura para exibir em tamanho pequeno; a foto inteira só é baixada no visualizador
        thumb: video ? (urlOf[r.capa] || VIDEO_PH) : (urlOf[r.mini] || urlOf[r.caminho]) });
    });
  }
  photos = out;
  setStatus('Fotos salvas online — aparecem em qualquer aparelho', 'ok');
  render(); if(openDay) renderGallery();
  gerarMiniaturasFaltando(data);
}

// Fotos enviadas antes das miniaturas existirem: cria a miniatura delas uma única vez
let gerandoMinis = false;
async function gerarMiniaturasFaltando(rows){
  if(gerandoMinis || !rows) return;
  const faltam = rows.filter(r=>r.tipo !== 'video' && !r.mini);
  if(!faltam.length) return;
  gerandoMinis = true;
  let feitas = 0;
  for(const r of faltam){
    try{
      setStatus(`Criando miniaturas das fotos antigas (${feitas+1} de ${faltam.length})…`);
      const urls = await assinar([r.caminho]);
      const resp = await fetch(urls[r.caminho]); if(!resp.ok) continue;
      const mini = await miniatura(await resp.blob()); if(!mini) continue;
      const miniPath = r.caminho.replace(/\.[^./]+$/, '') + '-mini.jpg';
      const up = await sb.storage.from(BUCKET).upload(miniPath, mini, { contentType:'image/jpeg', ...CACHE_ANO });
      if(up.error && !/exist/i.test(up.error.message || '')) continue;   // "já existe" = sobrou de uma tentativa anterior
      const upd = await sb.from('fotos').update({ mini: miniPath }).eq('id', r.id);
      if(upd.error){ console.warn('mini:', upd.error.message); break; }   // provavelmente falta rodar o SQL
      feitas++;
    }catch(e){ console.warn('mini:', e); }
  }
  gerandoMinis = false;
  if(feitas) loadPhotos();
  else setStatus('Fotos salvas online — aparecem em qualquer aparelho', 'ok');
}

async function addPhoto(dia, file){
  const blob = await shrink(file);
  const ext = blob.type === 'image/jpeg' ? 'jpg' : (file.name.split('.').pop() || 'jpg').toLowerCase();
  const caminho = `dia-${dia}/${Date.now()}-${Math.random().toString(36).slice(2,8)}.${ext}`;
  const up = await sb.storage.from(BUCKET).upload(caminho, blob, { contentType: blob.type || 'image/jpeg', ...CACHE_ANO });
  if(up.error) throw up.error;
  let miniPath = null;
  const mini = await miniatura(blob);
  if(mini){
    miniPath = caminho.replace(/\.[^./]+$/, '') + '-mini.jpg';
    const upm = await sb.storage.from(BUCKET).upload(miniPath, mini, { contentType:'image/jpeg', ...CACHE_ANO });
    if(upm.error) miniPath = null;
  }
  const ins = await sb.from('fotos').insert({ dia, caminho, mini: miniPath });
  if(ins.error){ await sb.storage.from(BUCKET).remove([caminho, miniPath].filter(Boolean)); throw ins.error; }
}

/* ---------- Vídeos ---------- */
// Lê a duração e tira uma foto de um quadro do vídeo para usar como capa
function lerVideo(file){
  return new Promise(resolve=>{
    const v = document.createElement('video');
    const src = URL.createObjectURL(file);
    let fim = false;
    const sair = (dur, capa)=>{ if(fim) return; fim = true; URL.revokeObjectURL(src); resolve({dur, capa}); };
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = src;
    v.onloadedmetadata = ()=>{ v.currentTime = Math.min(0.5, (v.duration || 1) / 2); };
    v.onseeked = ()=>{
      try{
        const max = 640, k = Math.min(1, max / Math.max(v.videoWidth, v.videoHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        c.toBlob(b=>sair(v.duration, b), 'image/jpeg', .8);
      }catch(e){ sair(v.duration, null); }
    };
    v.onerror = ()=>sair(NaN, null);
    setTimeout(()=>sair(v.duration || NaN, null), 15000);
  });
}

async function addVideo(dia, file){
  if(file.size > VIDEO_MAX_MB * 1024 * 1024)
    throw new Error(`o vídeo tem ${(file.size/1048576).toFixed(0)} MB, e o limite é ${VIDEO_MAX_MB} MB`);
  const { dur, capa } = await lerVideo(file);
  if(dur > VIDEO_MAX_SEG + 0.5)
    throw new Error(`o vídeo tem ${fmtDur(dur)}, e o limite é ${fmtDur(VIDEO_MAX_SEG)}`);
  const base = `dia-${dia}/${Date.now()}-${Math.random().toString(36).slice(2,8)}`;
  const ext = (file.name.split('.').pop() || 'mp4').toLowerCase();
  const caminho = `${base}.${ext}`;
  const tipoMime = file.type || (ext === 'mov' ? 'video/quicktime' : 'video/mp4');
  const up = await sb.storage.from(BUCKET).upload(caminho, file, { contentType: tipoMime, ...CACHE_ANO });
  if(up.error) throw up.error;
  let capaPath = null;
  if(capa){
    capaPath = `${base}-capa.jpg`;
    const upc = await sb.storage.from(BUCKET).upload(capaPath, capa, { contentType:'image/jpeg', ...CACHE_ANO });
    if(upc.error) capaPath = null;
  }
  const ins = await sb.from('fotos').insert({ dia, caminho, tipo:'video', capa:capaPath, duracao: isFinite(dur) ? Math.round(dur*10)/10 : null });
  if(ins.error){ await sb.storage.from(BUCKET).remove([caminho, capaPath].filter(Boolean)); throw ins.error; }
}

async function removePhoto(p){
  const st = await sb.storage.from(BUCKET).remove([p.caminho, p.capa, p.mini].filter(Boolean));
  if(st.error) throw st.error;
  const del = await sb.from('fotos').delete().eq('id', p.id);
  if(del.error) throw del.error;
}

/* ---------- Login ---------- */
function showAuth(){
  $('loginForm').hidden = !!user || !sb;
  $('userBar').hidden = !user;
  if(user) $('userTxt').textContent = 'Conectado como ' + user.email;
}

$('loginForm').addEventListener('submit', async e=>{
  e.preventDefault();
  $('entrar').disabled = true; $('loginMsg').textContent = 'Entrando…';
  const { error } = await sb.auth.signInWithPassword({ email: $('email').value.trim(), password: $('senha').value });
  $('entrar').disabled = false;
  $('loginMsg').textContent = error ? 'Não deu certo: confira o e-mail e a senha.' : 'Entre para ver e adicionar as fotos de cada dia.';
});
$('sair').onclick = ()=>sb.auth.signOut();

/* ---------- Leque de fotos ---------- */
// "3 fotos", "1 vídeo" ou "4 itens" quando mistura fotos e vídeos
function rotulo(ph){
  const v = ph.filter(p=>p.tipo==='video').length, f = ph.length - v;
  if(!v) return `${f} foto${f>1?'s':''}`;
  if(!f) return `${v} vídeo${v>1?'s':''}`;
  return `${ph.length} itens`;
}

// 1 foto: centralizada com respiro. 2+ fotos: até 4 cartas abertas em leque sobre o rosa do planner.
function fan(ph){
  if(ph.length === 1) return `<span class="fan single"><img src="${esc(ph[0].thumb)}" alt="" loading="lazy">${ph[0].tipo==='video'?'<span class="vplay"></span>':''}</span>`;
  const shown = ph.slice(-4);                 // as 4 mais recentes
  const n = shown.length, abertura = {2:16, 3:26, 4:34}[n];
  const cards = shown.map((p,i)=>{
    const r = -abertura/2 + i*abertura/(n-1);
    return `<img class="card" src="${esc(p.thumb)}" alt="" loading="lazy" style="--r:${r.toFixed(1)}deg;--i:${i}">`;
  }).join('');
  return `<span class="fan multi">${cards}</span>`;
}

/* ---------- Calendário ---------- */
function render(){
  const first = new Date(YEAR,MONTH,1).getDay();
  const total = new Date(YEAR,MONTH+1,0).getDate();
  const now = new Date(); const todayN = (now.getFullYear()===YEAR && now.getMonth()===MONTH) ? now.getDate() : 0;
  let h = WD.map(w=>`<div class="wd">${w}</div>`).join('');
  const cells = Math.ceil((first+total)/7)*7;
  for(let i=0;i<cells;i++){
    const n = i-first+1;
    if(n<1||n>total){ h += `<div class="day blank" aria-hidden="true"></div>`; continue; }
    const d = dayData(n), ph = photos[n]||[];
    let inner = '';
    if(ph.length){
      // Dia com fotos: as fotos ocupam o quadro e a programação vira uma legenda curta
      const cap = Array.isArray(d) ? d.map(e=>`${esc(e.h)} ${esc(e.t)}`).join(' · ') : '';
      inner = fan(ph) + (cap ? `<span class="cap">${cap}</span>` : '') + `<span class="count">${rotulo(ph)}</span>`;
    }
    else if(d==='X'||d==='?') inner = `<span class="mark">${d}</span>`;
    else if(d) inner = d.map(e=>`<span class="ev">${esc(e.h)} – ${esc(e.t)}${e.l?`<small>Local: ${esc(e.l)}</small>`:''}</span>`).join('');
    const wd = new Date(YEAR,MONTH,n).getDay();
    h += `<button class="day${n===todayN?' today':''}${ph.length?' has-ph':''}" data-d="${n}" aria-label="${n} de dezembro, ${WD_PT[wd]}${ph.length?`, ${ph.length} foto${ph.length>1?'s':''}`:''}">
      <span class="num">${n}</span><span class="dname">${WD_PT[wd].slice(0,3)}</span>${inner}
      <svg class="add" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="6" width="18" height="14" rx="3"/><circle cx="12" cy="13" r="3.5"/><path d="M8.5 6l1.5-2h4l1.5 2"/></svg></button>`;
  }
  $('cal').innerHTML = h;
  renderTimeline();
}

/* ---------- Linha do tempo ---------- */
// Cores dos selos, na ordem em que se repetem: [fundo, texto]
const TL_CORES = [['#f6a623','#2a1a00'],['#ee7a5a','#2a0f05'],['#d9566b','#fff'],['#b5c34a','#1f2400'],['#3fa3d9','#04202f'],['#47a7b8','#03252b'],['#8b5cf6','#fff']];
const MES_ABR = 'dez';

function legendaDia(n){
  const d = dayData(n);
  if(Array.isArray(d)) return d.map(e=>`${esc(e.h)} ${esc(e.t)}${e.l?` <small>· ${esc(e.l)}</small>`:''}`).join('<br>');
  if(d==='X') return 'Dia livre';
  if(d==='?') return 'A definir';
  return '';
}

function renderTimeline(){
  const tl = $('tl'); if(!tl) return;
  const total = new Date(YEAR,MONTH+1,0).getDate();
  const todos = $('tlAll').checked;
  const dias = [];
  for(let n=1;n<=total;n++){
    if((photos[n]||[]).length || (todos && dayData(n))) dias.push(n);
  }
  if(!dias.length){
    tl.innerHTML = `<p class="tl-empty">${!user ? 'Entre com sua conta para ver a linha do tempo com as fotos.' : 'Ainda não há fotos neste mês. Adicione fotos aos dias no calendário e elas aparecem aqui.'}</p>`;
    return;
  }
  tl.innerHTML = dias.map((n,i)=>{
    const [bg,fg] = TL_CORES[i % TL_CORES.length];
    const ph = photos[n]||[], wd = WD_PT[new Date(YEAR,MONTH,n).getDay()];
    const circulo = `<span class="tl-circle">${ph.length
      ? `<img src="${esc(ph[ph.length-1].thumb)}" alt="" loading="lazy">${ph[ph.length-1].tipo==='video'?'<span class="vplay"></span>':''}${ph.length>1?`<span class="tl-more">+${ph.length-1}</span>`:''}`
      : `<svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="6" width="18" height="14" rx="3"/><circle cx="12" cy="13" r="3.5"/><path d="M8.5 6l1.5-2h4l1.5 2"/></svg>`}</span>`;
    const selo = `<span class="tl-pill">${String(n).padStart(2,'0')} ${MES_ABR}</span>`;
    const texto = `<span class="tl-txt"><b>${wd}</b>${legendaDia(n) ? `<span>${legendaDia(n)}</span>` : ''}</span>`;
    const cima = i % 2 === 0;   // alterna: texto+selo em cima / foto em cima
    return `<button class="tl-item ${cima?'a':'b'}" data-d="${n}" style="--c:${bg};--fg:${fg};--i:${i}"
        aria-label="${n} de dezembro, ${wd}${ph.length?`, ${ph.length} foto${ph.length>1?'s':''}`:''}">
      <span class="zone top">${cima ? texto + selo + '<i class="stem s"></i>' : circulo + '<i class="stem l"></i>'}</span>
      <span class="knot"></span>
      <span class="zone bot">${cima ? '<i class="stem l"></i>' + circulo : '<i class="stem s"></i>' + selo + texto}</span>
    </button>`;
  }).join('');
}

/* ---------- Abas (calendário / linha do tempo) ---------- */
function mostrarAba(view){
  const tl = view === 'timeline';
  $('viewCal').hidden = tl; $('viewTl').hidden = !tl;
  $('tabCal').setAttribute('aria-selected', String(!tl));
  $('tabTl').setAttribute('aria-selected', String(tl));
  if(tl){ renderTimeline(); $('tlWrap').scrollLeft = 0; }
}
document.querySelectorAll('.tabs [data-view]').forEach(b=>b.onclick = ()=>{
  const v = b.dataset.view;
  history.replaceState(null, '', v === 'timeline' ? '#timeline' : '#calendario');
  mostrarAba(v);
});
window.addEventListener('hashchange', ()=>mostrarAba(location.hash === '#timeline' ? 'timeline' : 'calendario'));
$('tlAll').onchange = renderTimeline;
$('tl').addEventListener('click', e=>{ const b = e.target.closest('.tl-item[data-d]'); if(b) openModal(+b.dataset.d); });

/* ---------- Modal do dia ---------- */
function openModal(n){
  openDay = n; editing = false;
  $('confirmBox').innerHTML = '';
  renderAgenda();
  renderGallery();
  $('dlg').showModal();
}

/* ---------- Programação do dia (ver e editar) ---------- */
function renderAgenda(){
  const n = openDay, wd = new Date(YEAR,MONTH,n).getDay(), d = dayData(n);
  $('dTitle').textContent = `${n} de dezembro`;
  $('dSub').textContent = WD_PT[wd] + (d==='X' ? ' · dia livre' : d==='?' ? ' · a definir' : '');
  if(editing) return renderEditor();
  const lista = Array.isArray(d) && d.length
    ? `<ul class="agenda">${d.map(e=>`<li><b>${esc(e.h)}</b><span>${esc(e.t)}${e.l?`<small>Local: ${esc(e.l)}</small>`:''}</span></li>`).join('')}</ul>`
    : `<p class="empty" style="text-align:left;padding:0 0 10px">${d==='X'?'Dia livre.':d==='?'?'Programação a definir.':'Nada programado.'}</p>`;
  $('agendaBox').innerHTML = lista + (user && sb ? `<button class="btn ghost small" type="button" id="editBtn">Editar programação</button>` : '');
  if($('editBtn')) $('editBtn').onclick = ()=>{ editing = true; draft = Array.isArray(d) ? d.map(e=>({...e})) : []; draftTipo = (d==='X'||d==='?') ? d : 'eventos'; renderAgenda(); };
}

function renderEditor(){
  const n = openDay;
  const linhas = draft.map((e,i)=>`
    <div class="erow">
      <input aria-label="Horário" placeholder="18h" maxlength="10" value="${esc(e.h)}" data-i="${i}" data-k="h">
      <input aria-label="Atividade" placeholder="Atividade" maxlength="60" value="${esc(e.t)}" data-i="${i}" data-k="t">
      <input aria-label="Local" placeholder="Local (opcional)" maxlength="60" value="${esc(e.l)}" data-i="${i}" data-k="l">
      <button type="button" class="x" data-rm="${i}" aria-label="Remover horário">×</button>
    </div>`).join('');
  $('agendaBox').innerHTML = `
    <div class="editor">
      <label class="tipo">Este dia é
        <select id="tipoSel">
          <option value="eventos"${draftTipo==='eventos'?' selected':''}>Com programação</option>
          <option value="X"${draftTipo==='X'?' selected':''}>Dia livre (X)</option>
          <option value="?"${draftTipo==='?'?' selected':''}>A definir (?)</option>
        </select>
      </label>
      <div id="linhas"${draftTipo!=='eventos'?' hidden':''}>${linhas}
        <button type="button" class="btn ghost small" id="addLinha">+ Adicionar horário</button>
      </div>
      <div class="eact">
        <button type="button" class="btn" id="salvar">Salvar</button>
        <button type="button" class="btn ghost" id="cancelar">Cancelar</button>
        ${custom[n] ? `<button type="button" class="btn ghost" id="restaurar">Voltar ao original</button>` : ''}
      </div>
      <p class="msg" id="editMsg"></p>
    </div>`;
  $('agendaBox').querySelectorAll('input[data-i]').forEach(inp=>inp.oninput = ()=>{ draft[+inp.dataset.i][inp.dataset.k] = inp.value; });
  $('agendaBox').querySelectorAll('[data-rm]').forEach(b=>b.onclick = ()=>{ draft.splice(+b.dataset.rm,1); renderEditor(); });
  $('addLinha').onclick = ()=>{ draft.push({h:'',t:'',l:''}); renderEditor(); const ins = $('agendaBox').querySelectorAll('input[data-k="h"]'); ins[ins.length-1].focus(); };
  $('tipoSel').onchange = e=>{ draftTipo = e.target.value; $('linhas').hidden = draftTipo!=='eventos'; };
  $('cancelar').onclick = ()=>{ editing = false; renderAgenda(); };
  $('salvar').onclick = salvarDia;
  if($('restaurar')) $('restaurar').onclick = async ()=>{
    const { error } = await sb.from('programacao').delete().eq('dia', n);
    if(error) return $('editMsg').textContent = 'Não consegui restaurar: ' + error.message;
    delete custom[n]; editing = false; renderAgenda(); render();
  };
}

async function salvarDia(){
  const n = openDay;
  const eventos = draftTipo==='eventos'
    ? draft.map(e=>({h:(e.h||'').trim(), t:(e.t||'').trim(), l:(e.l||'').trim()})).filter(e=>e.h||e.t)
    : [];
  $('salvar').disabled = true; $('editMsg').textContent = 'Salvando…';
  const { error } = await sb.from('programacao').upsert({ dia:n, tipo:draftTipo, eventos, atualizado_em:new Date().toISOString() });
  if($('salvar')) $('salvar').disabled = false;
  if(error){ $('editMsg').textContent = 'Não consegui salvar: ' + error.message; return; }
  custom[n] = { tipo:draftTipo, eventos };
  editing = false; renderAgenda(); render();
}

async function loadProgramacao(){
  if(!sb) return;
  const { data, error } = await sb.from('programacao').select('dia,tipo,eventos');
  if(error){ console.warn('programacao:', error.message); return; }
  custom = {};
  data.forEach(r=>{ custom[r.dia] = { tipo:r.tipo, eventos:Array.isArray(r.eventos) ? r.eventos : [] }; });
  render(); if(openDay && !editing) renderAgenda();
}

function renderGallery(){
  const list = photos[openDay]||[];
  $('drop').style.display = user ? '' : 'none';
  if(!user){ $('gal').innerHTML = `<p class="empty" style="grid-column:1/-1">Entre com sua conta para ver e adicionar fotos.</p>`; return; }
  $('gal').innerHTML = list.length
    ? list.map((p,i)=>`<div class="ph"><img src="${esc(p.thumb)}" alt="${p.tipo==='video'?'Vídeo':'Foto'} ${i+1} do dia ${openDay}" data-i="${i}">${playBadge(p)}<button data-del="${i}" aria-label="Apagar item ${i+1}">×</button></div>`).join('')
    : `<p class="empty" style="grid-column:1/-1">Nenhuma foto ou vídeo neste dia ainda.</p>`;
}

async function addFiles(files){
  const ehVideo = f => f.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(f.name);
  const imgs = [...files].filter(f=>ehVideo(f) || f.type.startsWith('image/') || /\.(heic|heif|jpe?g|png|webp|gif)$/i.test(f.name));
  if(!user) return;
  if(!imgs.length){ $('dropHint').textContent = 'Formato não reconhecido. Envie imagens (JPG, PNG, HEIC) ou vídeos (MP4, MOV).'; return; }
  const b = $('pick'), dia = openDay; b.disabled = true;
  let ok = 0; const erros = [];
  for(const f of imgs){
    $('dropHint').textContent = `Enviando ${ok+erros.length+1} de ${imgs.length}${ehVideo(f) ? ' (vídeo, pode demorar)' : ''}…`;
    try{ ehVideo(f) ? await addVideo(dia, f) : await addPhoto(dia, f); ok++; }
    catch(e){ console.warn(e); erros.push(`${f.name}: ${e.message || 'não foi possível salvar'}`); }
  }
  b.disabled = false;
  $('dropHint').textContent = erros.length ? `${ok} enviado(s). Não enviado: ${erros.join(' · ')}` : DROP_HINT;
  await loadPhotos();
}

function askDelete(i){
  const p = (photos[openDay]||[])[i]; if(!p) return;
  $('confirmBox').innerHTML = `<div class="confirm"><span>Apagar ${p.tipo==='video'?'este vídeo':'esta foto'} para sempre?</span><button class="btn" id="yesDel">Apagar</button><button class="btn ghost" id="noDel">Cancelar</button></div>`;
  $('yesDel').onclick = async ()=>{ $('confirmBox').innerHTML=''; try{ await removePhoto(p); }catch(e){ setStatus('Não foi possível apagar: ' + e.message,'warn'); } await loadPhotos(); };
  $('noDel').onclick = ()=>{ $('confirmBox').innerHTML=''; };
}

const DROP_HINT = `ou arraste para cá · vídeos até ${VIDEO_MAX_SEG}s e ${VIDEO_MAX_MB} MB`;
function mostrarItemLb(){
  const p = lbList[lbIdx], v = $('lbVid'), im = $('lbImg');
  v.pause();
  if(p.tipo === 'video'){
    im.hidden = true; im.removeAttribute('src');
    v.hidden = false; v.poster = p.thumb !== VIDEO_PH ? p.thumb : ''; v.src = p.url;
  }else{
    v.hidden = true; v.removeAttribute('src'); v.load();
    im.hidden = false; im.src = p.url;
  }
}
function showLb(i){ lbList = photos[openDay]||[]; lbIdx = i; mostrarItemLb(); if(!$('lb').open) $('lb').showModal(); }
function stepLb(k){ if(!lbList.length) return; lbIdx = (lbIdx+k+lbList.length)%lbList.length; mostrarItemLb(); }

/* ---------- Eventos ---------- */
$('cal').addEventListener('click', e=>{ const b = e.target.closest('.day[data-d]'); if(b) openModal(+b.dataset.d); });
$('close').onclick = ()=>$('dlg').close();
$('dlg').addEventListener('close', ()=>{ openDay = null; });
$('dlg').addEventListener('click', e=>{ if(e.target===$('dlg')) $('dlg').close(); });
$('pick').onclick = ()=>$('file').click();
$('file').onchange = e=>{ addFiles(e.target.files); e.target.value=''; };
const drop = $('drop');
['dragenter','dragover'].forEach(t=>drop.addEventListener(t,e=>{e.preventDefault();drop.classList.add('over');}));
['dragleave','drop'].forEach(t=>drop.addEventListener(t,e=>{e.preventDefault();drop.classList.remove('over');}));
drop.addEventListener('drop', e=>addFiles(e.dataTransfer.files));
$('gal').addEventListener('click', e=>{
  const del = e.target.closest('[data-del]'); if(del) return askDelete(+del.dataset.del);
  const im = e.target.closest('img[data-i]'); if(im) showLb(+im.dataset.i);
});
$('lbClose').onclick = ()=>$('lb').close();
$('lb').addEventListener('close', ()=>$('lbVid').pause());
$('dropHint').textContent = DROP_HINT;
$('lbPrev').onclick = ()=>stepLb(-1);
$('lbNext').onclick = ()=>stepLb(1);
$('lb').addEventListener('keydown', e=>{ if(e.key==='ArrowLeft') stepLb(-1); if(e.key==='ArrowRight') stepLb(1); });
// Ao voltar para a aba, busca fotos novas enviadas de outro aparelho
document.addEventListener('visibilitychange', ()=>{ if(document.hidden) return; loadProgramacao(); if(user) loadPhotos(); });

/* ---------- Início ---------- */
render();
mostrarAba(location.hash === '#timeline' ? 'timeline' : 'calendario');
if(!sb){
  setStatus(configured ? 'Não consegui carregar a biblioteca do Supabase.' : 'Falta configurar o Supabase no arquivo config.js.', 'warn');
}else{
  loadProgramacao();
  sb.auth.onAuthStateChange((_ev, session)=>{
    const novo = session ? session.user : null;
    const mudou = (novo && novo.id) !== (user && user.id);
    user = novo; showAuth(); renderTimeline(); if(openDay && !editing) renderAgenda();
    if(!user){ photos = {}; render(); setStatus('Entre para ver as fotos.'); }
    else if(mudou) setTimeout(loadPhotos, 0);
  });
}
}
