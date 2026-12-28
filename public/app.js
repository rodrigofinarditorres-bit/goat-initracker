import { TIPOS, nomeTipo, perguntas, calcular } from './dano.js';

const app = document.getElementById('app');
const sheet = document.getElementById('sheet');
const $ = (q, el = document) => el.querySelector(q);
const esc = v => String(v).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const sign = n => (n < 0 ? `−${-n}` : `+${n}`);
const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const ALERT_BONUS = 5; // o servidor soma; aqui é só para mostrar
const SAVES = [['for', 'Força'], ['des', 'Destreza'], ['con', 'Constituição'], ['int', 'Inteligência'], ['sab', 'Sabedoria'], ['car', 'Carisma']];

const store = {
  get(k) { try { return JSON.parse(localStorage.getItem('goat.' + k)); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem('goat.' + k) : localStorage.setItem('goat.' + k, JSON.stringify(v)); } catch { /* navegação privada */ } },
};

let session = store.get('sala'); // { code, token, role }
let state = null, source = null, screen = '', editing = false;
let bestiary = [], sheets = null;
const monster = mid => bestiary.find(m => m.en === mid);

// ---------- rede ----------
async function post(url, body = {}) {
  let r;
  try { r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); }
  catch { throw new Error('Sem conexão com o servidor. Tente de novo.'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || 'Algo deu errado.'), { status: r.status });
  return data;
}
const send = (type, extra) => post(`/api/salas/${session.code}/acao`, { ...extra, type, token: session.token });

let toastTimer;
function toast(msg) {
  // Um dialog aberto cobre a página: o aviso precisa estar dentro dele.
  const t = $('#toast'); (sheet.open ? sheet : document.body).append(t);
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 3500);
}
// Trava o botão enquanto a ação corre e mostra o erro, se houver.
async function run(btn, fn) {
  if (btn?.disabled) return;
  if (btn) btn.disabled = true;
  try { await fn(); } catch (e) { toast(e.message); } finally { if (btn) btn.disabled = false; }
}

function connect() {
  source?.close(); sent.clear();
  const es = source = new EventSource(`/api/salas/${session.code}/eventos?token=${encodeURIComponent(session.token)}`);
  es.onmessage = e => { $('#offline').hidden = true; state = JSON.parse(e.data); render(); syncPictures(); };
  es.addEventListener('removed', () => leave('O mestre removeu você da sala.'));
  es.onerror = async () => {
    if (es !== source) return;
    $('#offline').hidden = false;
    if (es.readyState !== EventSource.CLOSED) return; // o navegador tenta sozinho
    try {
      const r = await fetch(`/api/salas/${session.code}/eventos?token=${encodeURIComponent(session.token)}`, { method: 'GET', headers: { accept: 'text/event-stream' } });
      const { status } = r; r.body?.cancel();
      if (status === 403 || status === 404) return leave('Esta sala não existe mais.');
    } catch { /* ainda sem rede */ }
    setTimeout(() => { if (es === source) connect(); }, 2000);
  };
}
function enter(s) { session = s; store.set('sala', s); state = null; editing = false; connect(); }
function leave(msg) {
  source?.close(); source = null; session = null; state = null; store.set('sala', null);
  $('#offline').hidden = true; sheet.close(); home(); if (msg) toast(msg);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && session) { connect(); keepAwake(); } });

// Tela acesa durante o jogo.
let lock = null;
async function keepAwake() {
  if (!session || lock) return;
  try { lock = await navigator.wakeLock?.request('screen') ?? null; lock?.addEventListener('release', () => { lock = null; }); } catch { lock = null; }
}
document.addEventListener('click', keepAwake);
// Evita que hospedagens gratuitas adormeçam com a sala aberta.
setInterval(() => { if (session) fetch('/api/ping').catch(() => {}); }, 240e3);

// ---------- imagens dos inimigos ----------
// Ficam guardadas no aparelho do mestre e são reenviadas à sala sempre que o inimigo aparece.
const sent = new Set();
const album = {
  open: () => new Promise((ok, no) => { const r = indexedDB.open('goat', 1); r.onupgradeneeded = () => r.result.createObjectStore('fotos'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }),
  async run(mode, fn) { const db = await this.open(); try { return await new Promise((ok, no) => { const q = fn(db.transaction('fotos', mode).objectStore('fotos')); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); }); } finally { db.close(); } },
  get(k) { return this.run('readonly', s => s.get(k)).catch(() => null); },
  set(k, v) { return this.run('readwrite', s => (v ? s.put(v, k) : s.delete(k))).catch(() => null); },
};
async function sendPicture(type, blob) {
  let r;
  try { r = await fetch(`/api/salas/${session.code}/imagem?tipo=${encodeURIComponent(type)}`, { method: 'POST', headers: { 'x-token': session.token, 'content-type': 'image/jpeg' }, body: blob }); }
  catch { throw new Error('Sem conexão com o servidor. Tente de novo.'); }
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Não foi possível enviar a imagem.');
}
async function syncPictures() {
  if (state?.role !== 'dm') return;
  for (const e of [...state.enemies]) {
    if (e.img || sent.has(e.type)) continue;
    sent.add(e.type);
    const buf = await album.get(e.type);
    if (buf && session) await sendPicture(e.type, new Blob([buf], { type: 'image/jpeg' })).catch(() => {});
  }
}
async function shrink(file) {
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error('Não consegui abrir essa imagem. Use JPG ou PNG.'); }
  for (const [side, q] of [[1000, .85], [800, .75], [600, .65]]) {
    const k = Math.min(1, side / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', q));
    if (blob && blob.size < 380e3) return blob;
  }
  throw new Error('Essa imagem é grande demais.');
}
// Imagem do mestre, ou a do bestiário, ou o ícone quando o inimigo foi criado na hora.
const art = x => (x.img
  ? `<img class="art" src="/api/salas/${session.code}/imagem?v=${x.img}&token=${encodeURIComponent(session.token)}" alt="${esc(x.name)}">`
  : x.art ? `<img class="art" src="arte/${esc(x.art)}.webp" alt="${esc(x.name)}">`
  : `<svg class="art" role="img" aria-label="Ilustração de ${esc(x.name)}"><use href="icones.svg#${esc(x.icon)}"/></svg>`);
const pictureField = x => `<div class="row pic"><label class="btn" for="pic">${x.img || x.art ? 'Trocar imagem' : 'Colocar imagem'}<input id="pic" type="file" accept="image/*"></label>${x.img ? `<button type="button" class="quiet" id="nopic">${x.art ? 'Usar a do app' : 'Tirar'}</button>` : ''}</div>`;
function bindPicture(find) {
  const put = async blob => {
    const { type } = find(); sent.add(type);
    await sendPicture(type, blob ?? new Blob([])); await album.set(type, blob ? await blob.arrayBuffer() : null);
  };
  $('#pic').onchange = ev => { const f = ev.target.files[0]; ev.target.value = ''; if (f) run(null, async () => { await put(await shrink(f)); toast('Imagem salva. Os jogadores já podem ver.'); }); };
  if ($('#nopic')) $('#nopic').onclick = ev => run(ev.currentTarget, () => put(null));
}

// ---------- fichas ----------
const COND_TEXT = { nm: 'de armas não mágicas', 'nm-ag': 'de armas não mágicas que não sejam de prata', 'nm-ad': 'de armas não mágicas que não sejam de adamante', magia: 'vindo de magias', bom: 'de armas mágicas de criaturas bondosas' };
function damageList(rules) {
  const g = {};
  for (const r of rules || []) { const [t, c = ''] = r.split(':'); (g[c] ||= []).push(TIPOS.find(x => x[0] === t)[1].toLowerCase()); }
  return Object.entries(g).map(([c, l]) => (c === 'magia' ? 'qualquer dano ' : l.join(', ') + (c ? ' ' : '')) + (COND_TEXT[c] ?? '')).join('; ');
}
function sheetHtml(mid) {
  const m = monster(mid), f = sheets?.[mid];
  if (!m) return '<p class="dim">Inimigo criado por você, sem ficha.</p>';
  if (!f) return '<p class="dim">Carregando a ficha…</p>';
  const facts = [['Deslocamento', f.d], ['Testes de resistência', f.t?.join(', ')], ['Perícias', f.p?.join(', ')], ['Resistente a', damageList(m.r)], ['Imune a', damageList(m.i)], ['Vulnerável a', damageList(m.v)], ['Não pode ficar', f.c], ['Sentidos', f.s?.join(', ')]].filter(x => x[1]);
  return `${m.f === 'conferir' ? '<p class="warn">Ficha preenchida de memória. Confira no Manual dos Monstros.</p>' : ''}
    ${f.a ? `<ul class="attrs">${f.a.map((v, i) => `<li><small>${['FOR', 'DES', 'CON', 'INT', 'SAB', 'CAR'][i]}</small><b>${v}</b><small>${sign(Math.floor((v - 10) / 2))}</small></li>`).join('')}</ul>` : ''}
    <dl>${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
    ${[['h', 'Habilidades'], ['x', 'Ações'], ['re', 'Reações'], ['l', 'Ações lendárias']].filter(([k]) => f[k]).map(([k, t]) => `<h3>${t}</h3>${f[k].map(([n, d]) => `<p><b>${esc(n)}.</b> ${esc(d)}</p>`).join('')}`).join('')}`;
}
async function loadSheets() {
  if (sheets) return;
  try { sheets = await (await fetch('fichas.json')).json(); } catch { return toast('As fichas não carregaram. Tente de novo.'); }
  const box = $('#ficha'); if (box) box.innerHTML = sheetHtml(box.dataset.mid);
}
const sheetBox = mid => `<section class="ficha" id="ficha" data-mid="${esc(mid ?? '')}">${sheetHtml(mid)}</section>`;

// ---------- telas ----------
// Monta o esqueleto só quando a tela muda; assim uma atualização ao vivo não apaga o que está sendo digitado.
function mount(name, html, bind) {
  if (screen === name) return;
  screen = name; if (sheet.open) sheet.close();
  app.className = ''; app.innerHTML = html; scrollTo(0, 0); bind?.();
}
const top_ = title => `<header class="top"><h1>${title}</h1><button class="quiet" id="menu">Sair</button></header>`;
function bindMenu() {
  $('#menu').onclick = () => confirmSheet('Sair da sala?', session.role === 'dm'
    ? 'Os jogadores continuam na sala, mas só este aparelho pode mestrar. Depois de sair, não dá para voltar como mestre.'
    : 'Seu personagem continua na lista do mestre até ele remover.', 'Sair', () => leave());
}

function home() {
  mount('home', `<img src="logo.webp" alt="GOAT" width="722" height="800">
    <button class="main role" id="dm">DM?</button><button class="main role player" id="pl">PLAYER?</button>
    <p class="credits">Regras: SRD 5.1 (CC BY 4.0). <a href="creditos.html">Créditos das imagens</a></p>`, () => {
    app.className = 'home';
    $('#dm').onclick = e => run(e.currentTarget, async () => enter({ ...await post('/api/salas'), role: 'dm' }));
    $('#pl').onclick = () => joinForm();
  });
}

const mods = (id, val) => `<select id="${id}">${Array.from({ length: 23 }, (_, i) => i - 5).map(n => `<option value="${n}"${n === val ? ' selected' : ''}>${sign(n)}</option>`).join('')}</select>`;
function sheetFields(p) {
  return `<label for="f-name">Nome do personagem<input id="f-name" maxlength="40" autocomplete="off" required value="${esc(p.name ?? '')}"></label>
    <label for="f-dex">Modificador de Destreza${mods('f-dex', p.dex ?? 0)}</label>
    <fieldset><h2>Você tem o talento Alerta?</h2><div class="yesno"><label><input type="radio" name="alert" id="al-n" value="" required${p.alert === false ? ' checked' : ''}>Não</label><label><input type="radio" name="alert" id="al-y" value="1"${p.alert ? ' checked' : ''}>Sim, +${ALERT_BONUS}</label></div></fieldset>
    <label for="f-init">Iniciativa<small>Total do d20 com seus bônus, sem contar o Alerta.</small>
      <span class="row"><input class="grow" id="f-init" type="number" min="-10" max="60" required value="${p.init == null ? '' : p.init - (p.alert ? ALERT_BONUS : 0)}"><button type="button" id="roll">Rolar d20</button></span></label>
    <p class="total" id="total" role="status" hidden></p>
    <fieldset><h2>Testes de resistência</h2><div class="saves">${SAVES.map(([k, n]) => `<label for="s-${k}"><small>${n}</small>${mods('s-' + k, p.saves?.[k] ?? 0)}</label>`).join('')}</div></fieldset>`;
}
function bindRoll() {
  const total = () => {
    const v = $('#f-init').value, on = $('#al-y').checked && v !== '';
    $('#total').hidden = !on;
    if (on) $('#total').textContent = `Com o Alerta: ${v} + ${ALERT_BONUS} = ${Number(v) + ALERT_BONUS}`;
  };
  $('#form').addEventListener('input', total); total();
  $('#roll').onclick = () => {
    const d = 1 + Math.floor(Math.random() * 20), dex = Number($('#f-dex').value);
    $('#f-init').value = d + dex; total(); toast(`d20: ${d} ${dex < 0 ? '−' : '+'} ${Math.abs(dex)} = ${d + dex}`);
  };
}
const readFields = () => ({
  name: $('#f-name').value, init: $('#f-init').value, dex: Number($('#f-dex').value), alert: $('#al-y').checked,
  saves: Object.fromEntries(SAVES.map(([k]) => [k, Number($('#s-' + k).value)])),
});
const remember = ({ name, dex, saves, alert }) => store.set('ficha', { name, dex, saves, alert });

function joinForm(code = '') {
  mount('join', `<header class="top"><h1>Entrar na aventura</h1><button class="quiet" id="back">Voltar</button></header>
    <form id="form"><label for="f-code">Código do mestre<input id="f-code" class="amount" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" required placeholder="0000" value="${esc(code)}"></label>
    ${sheetFields(store.get('ficha') || {})}<button class="main">Entrar</button></form>`, () => {
    $('#back').onclick = home; bindRoll();
    $('#form').onsubmit = e => {
      e.preventDefault();
      const f = readFields();
      run(e.submitter, async () => { const r = await post(`/api/salas/${$('#f-code').value}/entrar`, f); remember(f); enter({ ...r, role: 'player' }); });
    };
  });
}

function render() {
  if (!state) return;
  ({ lobby: state.role === 'dm' ? dmLobby : playerWait, setup: state.role === 'dm' ? dmSetup : playerWait, combat, over })[state.phase]();
  if (sheet.open) sheet.refresh?.();
}

const hex = n => `<span class="hex">${n ?? '?'}</span>`;
const playerCard = p => `<li><button class="card player" data-player="${p.id}">${hex(p.init)}
  <span><b>${esc(p.name)}</b><small>${p.init === null ? 'Falta a iniciativa' : `Destreza ${sign(p.dex)}${p.alert ? ', Alerta' : ''}`}</small></span><small>${p.online ? 'Conectado' : 'Fora do ar'}</small></button></li>`;

function dmLobby() {
  mount('dm-lobby', `${top_('Sala do mestre')}
    <section class="code"><p>Envie este código aos jogadores</p><ol>${[...state.code].map(d => `<li>${d}</li>`).join('')}</ol><button id="share">Enviar link de convite</button></section>
    <h2 id="count"></h2><ul class="list" id="players"></ul><div class="foot"><button class="main" id="open">Novo combate</button></div>`, () => {
    bindMenu();
    $('#share').onclick = async () => {
      const url = `${location.origin}/?sala=${state.code}`;
      try {
        if (navigator.share) await navigator.share({ title: 'GOAT', text: `Entre na aventura com o código ${state.code}`, url });
        else { await navigator.clipboard.writeText(url); toast('Link copiado.'); }
      } catch (e) { if (e.name !== 'AbortError') toast(`Passe o código ${state.code} aos jogadores.`); }
    };
    $('#open').onclick = e => run(e.currentTarget, () => send('open'));
    $('#players').onclick = openPlayer;
  });
  const n = state.players.length;
  $('#count').textContent = n === 1 ? '1 jogador na sala' : `${n} jogadores na sala`;
  $('#players').innerHTML = state.players.map(playerCard).join('') || '<li class="empty">Os jogadores aparecem aqui assim que se cadastrarem.</li>';
  $('#open').hidden = !n;
}

function dmSetup() {
  mount('dm-setup', `${top_('Novo combate')}
    <div class="row"><input class="grow" id="q" type="search" autocomplete="off" placeholder="Procurar inimigo" aria-label="Procurar inimigo"><button id="custom">Criar</button></div>
    <ul class="list" id="results"></ul><h2 id="count"></h2><ul class="list" id="enemies"></ul>
    <div class="foot"><button class="main" id="start">Start combat</button><button class="quiet" id="back">Voltar à sala ${state.code}</button></div>`, () => {
    bindMenu();
    const search = () => {
      const q = norm($('#q').value.trim());
      const hits = !q ? [] : [...(store.get('meus') || []).map(m => ({ ...m, f: 'meu' })), ...bestiary]
        .map(m => ({ m, a: norm(m.n), b: norm(m.en || '') })).filter(x => x.a.includes(q) || x.b.includes(q))
        .sort((x, y) => (y.a.startsWith(q) - x.a.startsWith(q)) || x.a.length - y.a.length).slice(0, 12).map(x => x.m);
      $('#results').hits = hits;
      $('#results').innerHTML = hits.map((m, i) => `<li><button class="card" data-hit="${i}"><span class="hex nd"><small>ND</small>${esc(m.nd ?? '?')}</span><span><b>${esc(m.n)}</b><small>PV ${m.pv}, CA ${m.ca}</small></span><small>Adicionar</small></button></li>`).join('')
        || (q ? '<li class="empty">Nenhum inimigo com esse nome. Toque em Criar para cadastrar.</li>' : '');
    };
    $('#q').oninput = search;
    $('#results').onclick = e => { const b = e.target.closest('[data-hit]'); if (b) enemySheet($('#results').hits[b.dataset.hit]); };
    $('#custom').onclick = () => enemySheet({ n: $('#q').value.trim(), pv: '', ca: 12, des: 10, f: 'novo' });
    $('#enemies').onclick = e => { const b = e.target.closest('[data-enemy]'); if (b) setupEnemySheet(b.dataset.enemy); };
    $('#start').onclick = e => run(e.currentTarget, () => send('start'));
    $('#back').onclick = () => state.enemies.length
      ? confirmSheet('Voltar à sala?', 'Os inimigos adicionados serão descartados.', 'Voltar', () => run(null, () => send('back')))
      : run(null, () => send('back'));
  });
  const list = [...state.enemies].sort((a, b) => b.init - a.init);
  const missing = state.players.filter(p => p.init === null).map(p => p.name);
  $('#count').textContent = missing.length ? `Falta a iniciativa de ${missing.join(', ')}` : list.length === 1 ? '1 inimigo pronto' : `${list.length} inimigos prontos`;
  $('#enemies').innerHTML = list.map(e => `<li><button class="card" data-enemy="${e.id}">${hex(e.init)}<span><b>${esc(e.name)}</b><small>Iniciativa rolada, Destreza ${sign(e.dex)}</small></span><span class="hp">${e.max}<br><small>PV</small></span></button></li>`).join('')
    || '<li class="empty">Procure um inimigo acima. A iniciativa de cada um é rolada na hora.</li>';
  $('#start').disabled = !list.length;
}

function playerWait() {
  const p = state.me;
  if (p.init === null || editing) {
    mount('player-form' + (p.init === null), `${top_(p.init === null ? 'Role a iniciativa' : 'Editar ficha')}<form id="form">${sheetFields(p)}<button class="main">Salvar</button></form>`, () => {
      bindMenu(); bindRoll();
      $('#form').onsubmit = e => { e.preventDefault(); const f = readFields(); run(e.submitter, async () => { editing = false; try { await send('sheet', f); remember(f); } catch (x) { editing = true; throw x; } render(); }); };
    });
    return;
  }
  mount('player-wait', `${top_(`Sala ${state.code}`)}<section class="turn"><p id="msg"></p><strong id="me"></strong><p id="init"></p></section>
    <h2>Grupo</h2><ul class="list" id="players"></ul><div class="foot"><button id="edit">Editar minha ficha</button></div>`, () => {
    bindMenu(); $('#edit').onclick = () => { editing = true; render(); };
  });
  $('#msg').textContent = state.phase === 'setup' ? 'O mestre está preparando o combate' : 'Tudo pronto. Aguarde o mestre';
  $('#me').textContent = p.name; $('#init').textContent = `Iniciativa ${p.init}`;
  $('#players').innerHTML = state.players.map(x => `<li class="card player">${hex(x.init)}<b>${esc(x.name)}</b><small>${x.online ? 'Conectado' : 'Fora do ar'}</small></li>`).join('');
}

let lastTurn = null;
function combat() {
  const dm = state.role === 'dm';
  editing = false;
  mount('combat', `<header class="top"><h2 id="round"></h2>${dm ? '<span><button class="quiet" id="undo">Desfazer PV</button><button class="quiet" id="end">Encerrar</button></span>' : '<button class="quiet" id="menu">Sair</button>'}</header>
    <section class="turn" aria-live="polite"><p id="whose"></p><strong id="now"></strong></section><ol class="list" id="order"></ol>
    <div class="foot"><button class="main" id="next">Next</button></div>`, () => {
    $('#next').onclick = e => run(e.currentTarget, () => send('next', { seq: state.seq }));
    if (!dm) { $('#order').onclick = e => { const b = e.target.closest('[data-enemy]'); if (b) lookSheet(b.dataset.enemy); }; return bindMenu(); }
    $('#undo').onclick = e => run(e.currentTarget, () => send('undo'));
    $('#end').onclick = () => confirmSheet('Encerrar o combate?', 'Use quando os inimigos fugirem ou se renderem.', 'Encerrar', () => run(null, () => send('end')));
    $('#order').onclick = e => { const b = e.target.closest('[data-enemy]'); b ? hpSheet(b.dataset.enemy) : openPlayer(e); };
  });
  const now = state.order.find(x => x.id === state.turn), mine = !dm && state.me.id === state.turn;
  $('#round').textContent = `Rodada ${state.round}`;
  $('#whose').textContent = mine ? 'É a sua vez' : 'Vez de';
  $('#now').textContent = now?.name ?? '';
  if (mine && !$('.turn').classList.contains('mine')) navigator.vibrate?.(200);
  $('.turn').classList.toggle('mine', mine);
  if (dm) $('#undo').hidden = !state.canUndo;
  $('#next').hidden = !dm && !mine;
  $('#order').innerHTML = state.order.map(x => {
    const cls = `card ${x.kind}${x.id === state.turn ? ' now' : ''}${x.dead ? ' dead' : ''}`;
    const cur = x.id === state.turn ? ' aria-current="true"' : '';
    if (!dm && x.kind === 'enemy') return `<li${cur}><button class="${cls}" data-enemy="${x.id}">${hex(x.init)}<b>${esc(x.name)}</b>${x.dead ? '<small>Morto</small>' : `<span class="thumb">${art(x)}</span>`}</button></li>`;
    if (!dm) return `<li class="${cls}"${cur}>${hex(x.init)}<b>${esc(x.name)}</b><small>${x.dead ? 'Morto' : x.id === state.me.id ? 'Você' : ''}</small></li>`;
    if (x.kind === 'player') return `<li${cur}><button class="${cls}" data-player="${x.id}">${hex(x.init)}<b>${esc(x.name)}</b><small>${x.online ? 'Resistências' : 'Fora do ar'}</small></button></li>`;
    return `<li${cur}><button class="${cls}" data-enemy="${x.id}">${hex(x.init)}<span><b>${esc(x.name)}</b><small>CA ${x.ca}</small></span>
      <span class="hp">${x.hp}<small> / ${x.max} PV</small><meter min="0" max="${x.max}" low="${x.max * .25}" high="${x.max * .5}" optimum="${x.max}" value="${x.hp}"></meter></span></button></li>`;
  }).join('');
  if (lastTurn !== state.seq) { lastTurn = state.seq; $('#order [aria-current]')?.scrollIntoView({ block: 'center' }); }
}

function over() {
  const dm = state.role === 'dm';
  mount('over', `<img src="logo.webp" alt="" width="722" height="800"><h1>${state.victory ? 'Vitória!' : 'Combate encerrado'}</h1>
    <p>${state.victory ? `Todos os inimigos caíram na rodada ${state.round}.` : `O combate parou na rodada ${state.round}.`}</p>
    ${dm ? '<button class="main" id="again">Voltar à sala</button><button class="quiet" id="undo">Desfazer e continuar o combate</button>' : '<p class="dim">Aguarde o mestre abrir o próximo combate.</p>'}`, () => {
    app.className = 'center';
    if (!dm) return;
    $('#again').onclick = e => run(e.currentTarget, () => send('again'));
    $('#undo').onclick = e => run(e.currentTarget, () => send('undo'));
  });
}

// ---------- caixas ----------
function openSheet(html, bind, refresh) {
  sheet.innerHTML = html; sheet.refresh = refresh; bind(); if (!sheet.open) sheet.showModal();
}
sheet.addEventListener('click', e => { if (e.target === sheet) sheet.close(); });
sheet.addEventListener('close', () => { document.body.append($('#toast')); });

function confirmSheet(title, body, ok, fn) {
  openSheet(`<div><h2>${title}</h2><p>${body}</p><div class="two"><button id="no">Cancelar</button><button class="main" id="yes">${ok}</button></div></div>`, () => {
    $('#no').onclick = () => sheet.close(); $('#yes').onclick = () => { sheet.close(); fn(); };
  });
}

// Jogador: só a imagem e o nome.
function lookSheet(id) {
  const find = () => state.order.find(x => x.id === id);
  let shown;
  const draw = () => { const e = find(); if (!e) return sheet.close(); const k = e.img + e.dead; if (k === shown) return; shown = k; $('#look').innerHTML = `${art(e)}${e.dead ? '<p class="dim">Morto</p>' : ''}`; };
  openSheet(`<div><header class="top"><h2>${esc(find().name)}</h2><button class="quiet" id="x">Fechar</button></header><div class="look" id="look"></div></div>`,
    () => { draw(); $('#x').onclick = () => sheet.close(); }, draw);
}

function hpSheet(id) {
  const find = () => state.order.find(x => x.id === id);
  const e = find(), m = monster(e.mid);
  const origin = {}; let type = null, shownImg;
  const amount = () => Number($('#amt').value) || 0;
  const mark = t => ({ imune: 'imune', resistente: 'metade', 'vulnerável': 'dobro', 'resistente e vulnerável': 'normal' })[calcular(m, 10, t, origin).motivo] ?? '';
  const draw = () => {
    const x = find(); if (!x) return sheet.close();
    $('#hp-now').innerHTML = `${x.hp}<small> / ${x.max} PV</small>`;
    if (shownImg !== x.img) { shownImg = x.img; $('#art').innerHTML = art(x); $('#pics').innerHTML = pictureField(x); bindPicture(find); }
  };
  const count = () => {
    for (const b of sheet.querySelectorAll('[data-type]')) { b.setAttribute('aria-pressed', b.dataset.type === type); $('small', b).textContent = mark(b.dataset.type); }
    const r = calcular(m, amount(), type, origin, $('#mode').value);
    const why = { imune: `imune a ${nomeTipo(type)}`, resistente: `resistente a ${nomeTipo(type)}`, 'vulnerável': `vulnerável a ${nomeTipo(type)}` }[r.motivo] ?? r.motivo;
    $('#calc').textContent = !amount() ? '' : why ? `${amount()} de dano, ${why}: perde ${r.total} PV` : type || $('#mode').value !== 'auto' ? `Perde ${r.total} PV` : `Sem tipo de dano: perde ${r.total} PV`;
    return r;
  };
  const ask = () => { $('#ask').innerHTML = type ? perguntas(m, type).map(([k, t]) => `<label><input type="checkbox" data-origin="${k}"${origin[k] ? ' checked' : ''}>${t}</label>`).join('') : ''; };
  openSheet(`<form id="hp"><header class="top"><h2>${esc(e.name)}</h2><button type="button" class="quiet" id="x">Fechar</button></header>
    <div class="who"><div id="art"></div><div><p class="big" id="hp-now"></p><p class="center-t">CA ${e.ca}</p><div id="pics"></div></div></div>
    <input class="amount" id="amt" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" placeholder="0" aria-label="Quantidade de pontos de vida">
    <div class="four">${[1, 5, 10, 20].map(n => `<button type="button" data-n="${n}">+${n}</button>`).join('')}</div>
    <h3>Tipo de dano</h3>
    <div class="types">${TIPOS.map(([k, n]) => `<button type="button" data-type="${k}" aria-pressed="false">${n}<small></small></button>`).join('')}</div>
    <label for="mode">Cálculo<select id="mode"><option value="auto">Pelas resistências do monstro</option><option value="normal">Dano inteiro</option><option value="metade">Metade</option><option value="zero">Nenhum dano</option><option value="dobro">Dobro</option></select></label>
    <div class="acts"><div class="ask" id="ask"></div><p id="calc" role="status"></p><div class="two"><button class="main dmg" value="-1">Reduzir</button><button class="main heal" value="1">Somar</button></div></div>
    ${sheetBox(e.mid)}</form>`, () => {
    draw(); count(); loadSheets(); $('#x').onclick = () => sheet.close();
    $('.four', sheet).onclick = ev => { const n = ev.target.dataset.n; if (n) { $('#amt').value = Math.min(9999, amount() + Number(n)); count(); } };
    $('.types', sheet).onclick = ev => { const b = ev.target.closest('[data-type]'); if (b) { type = type === b.dataset.type ? null : b.dataset.type; ask(); count(); } };
    $('#ask').onchange = ev => { origin[ev.target.dataset.origin] = ev.target.checked; count(); };
    $('#amt').oninput = count; $('#mode').onchange = count;
    $('#hp').onsubmit = ev => {
      ev.preventDefault();
      const n = Number($('#amt').value);
      if (!Number.isInteger(n) || n < 1) return toast('Digite quantos pontos de vida.');
      const heal = ev.submitter?.value === '1', { total, motivo } = count(), name = find().name;
      run(ev.submitter, async () => {
        await send('hp', heal ? { id, delta: n } : { id, delta: -n, tipo: type, origem: origin, modo: $('#mode').value });
        sheet.close();
        if (!heal && motivo) toast(total ? `${name}: ${motivo}, perdeu ${total} PV.` : `${name}: ${motivo}, não perdeu PV.`);
      });
    };
  }, draw);
}

function openPlayer(ev) {
  const id = ev.target.closest('[data-player]')?.dataset.player;
  const p = state.players.find(x => x.id === id);
  if (!p) return;
  openSheet(`<form id="pf"><header class="top"><h2>${esc(p.name)}</h2><button type="button" class="quiet" id="x">Fechar</button></header>
    <ul class="stat">${SAVES.map(([k, n]) => `<li><b>${sign(p.saves[k])}</b><small>${n}</small></li>`).join('')}</ul>
    <label for="pi">Iniciativa${p.alert ? '<small>Valor final, já com o Alerta.</small>' : ''}<span class="row"><input class="grow" id="pi" type="number" min="-10" max="65" required value="${p.init ?? ''}"><button>Salvar</button></span></label>
    <button type="button" class="quiet bad" id="rm">Remover da sala</button></form>`, () => {
    $('#x').onclick = () => sheet.close();
    $('#pf').onsubmit = e => { e.preventDefault(); run(e.submitter, async () => { await send('setInit', { id, init: $('#pi').value }); sheet.close(); }); };
    $('#rm').onclick = () => confirmSheet(`Remover ${esc(p.name)}?`, 'Para voltar, o jogador entra de novo com o código.', 'Remover', () => run(null, () => send('removePlayer', { id })));
  });
}

const SOURCES = { srd: 'Dados do SRD 5.1.', mm: 'Dados do Manual dos Monstros.', conferir: 'Confira estes números no Manual dos Monstros.', meu: 'Criado por você.', novo: 'Fica salvo neste aparelho para os próximos combates.' };
function enemySheet(m) {
  let qty = 1;
  openSheet(`<form id="ef"><header class="top"><h2>${m.f === 'novo' ? 'Criar inimigo' : esc(m.n)}</h2><button type="button" class="quiet" id="x">Fechar</button></header>
    ${m.f === 'novo' ? `<label for="en">Nome<input id="en" maxlength="40" required autocomplete="off" value="${esc(m.n)}"></label>` : ''}
    <div class="saves">${[['ehp', 'PV', m.pv, 9999], ['eca', 'CA', m.ca, 40], ['edes', 'Destreza', m.des, 30]].map(([id, l, v, max]) => `<label for="${id}">${l}<input id="${id}" type="number" inputmode="numeric" min="1" max="${max}" required value="${v}"></label>`).join('')}</div>
    <small>${SOURCES[m.f]}</small>
    <div class="row"><b class="grow">Quantidade</b><button type="button" id="less" aria-label="Menos um">−</button><output class="big" id="qty">1</output><button type="button" id="more" aria-label="Mais um">+</button></div>
    <button class="main">Adicionar e rolar</button></form>`, () => {
    const step = d => { qty = Math.max(1, Math.min(20, qty + d)); $('#qty').textContent = qty; };
    $('#x').onclick = () => sheet.close(); $('#less').onclick = () => step(-1); $('#more').onclick = () => step(1);
    $('#ef').onsubmit = e => {
      e.preventDefault();
      const b = { name: m.f === 'novo' ? $('#en').value.trim() : m.n, mid: m.en ?? null, hp: Number($('#ehp').value), ca: Number($('#eca').value), des: Number($('#edes').value), qty };
      run(e.submitter, async () => {
        await send('add', b);
        if (m.f === 'novo') store.set('meus', [...(store.get('meus') || []).filter(x => norm(x.n) !== norm(b.name)), { n: b.name, pv: b.hp, ca: b.ca, des: b.des }]);
        sheet.close(); $('#q').value = ''; $('#results').innerHTML = '';
      });
    };
  });
}
function setupEnemySheet(id) {
  const find = () => state.enemies.find(x => x.id === id);
  const e = find(); if (!e) return;
  let shownImg;
  const draw = () => { const x = find(); if (!x) return sheet.close(); if (shownImg !== x.img) { shownImg = x.img; $('#art').innerHTML = art(x); $('#pics').innerHTML = pictureField(x); bindPicture(find); } };
  openSheet(`<div><header class="top"><h2>${esc(e.name)}</h2><button class="quiet" id="x">Fechar</button></header>
    <div class="who"><div id="art"></div><p>Iniciativa ${e.init}<br>PV ${e.max}<br>CA ${e.ca}</p></div><div id="pics"></div>
    <div class="two"><button id="re">Rolar de novo</button><button class="bad" id="rm">Remover</button></div>${sheetBox(e.mid)}</div>`, () => {
    draw(); loadSheets(); $('#x').onclick = () => sheet.close();
    $('#re').onclick = ev => run(ev.currentTarget, async () => { await send('reroll', { id }); sheet.close(); });
    $('#rm').onclick = ev => run(ev.currentTarget, async () => { await send('removeEnemy', { id }); sheet.close(); });
  }, draw);
}

// ---------- início ----------
fetch('monstros.json').then(r => r.json()).then(d => { bestiary = d; }).catch(() => toast('O bestiário não carregou. Recarregue a página.'));
const invited = new URLSearchParams(location.search).get('sala');
if (invited) history.replaceState(null, '', '/');
if (/^\d{4}$/.test(invited || '') && session?.code !== invited) { session = null; joinForm(invited); }
else if (session) connect();
else home();
setTimeout(() => { const s = $('#splash'); s.classList.add('gone'); setTimeout(() => s.remove(), 1000); }, 1000);
