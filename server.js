import http from 'node:http';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { randomInt, randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRoom, join, act, identify, view, GameError } from './game.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const DATA = process.env.DATA_FILE || path.join(ROOT, 'data', 'salas.json');
const PORT = Number(process.env.PORT ?? 3000);
const ROOM_TTL = 24 * 3600e3;
const MAX_ROOMS = 2000;

const rooms = new Map();
const pictures = new Map(); // código -> Map(tipo do inimigo -> { v, buf }); só em memória, o mestre reenvia
const faces = new Map(); // código -> Map(id do jogador -> { v, buf }); só em memória, o jogador reenvia
const MAX_PICTURE = 400e3, MAX_FACE = 150e3, MAX_PICTURES = 80e6;
const streams = new Map(); // código -> Set({ res, token })

try {
  for (const r of JSON.parse(await readFile(DATA, 'utf8'))) rooms.set(r.code, r);
} catch (e) { if (e.code !== 'ENOENT') console.error('Não foi possível ler as salas salvas:', e.message); }

let saving = null;
function save() {
  saving ??= setTimeout(async () => {
    saving = null;
    try {
      await mkdir(path.dirname(DATA), { recursive: true });
      await writeFile(DATA + '.tmp', JSON.stringify([...rooms.values()]));
      await rename(DATA + '.tmp', DATA);
    } catch (e) { console.error('Não foi possível salvar as salas:', e.message); }
  }, 300);
}

function newCode() {
  if (rooms.size >= MAX_ROOMS) throw new GameError('O servidor está cheio. Tente mais tarde.', 503);
  let c;
  do c = String(randomInt(0, 10000)).padStart(4, '0'); while (rooms.has(c));
  return c;
}

function broadcast(room) {
  const set = streams.get(room.code);
  if (!set) return;
  const online = new Set();
  for (const s of set) { const w = identify(room, s.token); if (w?.player) online.add(w.player.id); }
  for (const s of set) {
    const who = identify(room, s.token);
    if (who) s.res.write(`data: ${JSON.stringify(view(room, who, online, pictures.get(room.code), faces.get(room.code)))}\n\n`);
    else { s.res.write('event: removed\ndata: {}\n\n'); s.res.end(); }
  }
}
function prunePictures(room) {
  for (const [all, used] of [[pictures, t => room.enemies.some(e => e.type === t)], [faces, id => room.players.some(p => p.id === id)]]) {
    const pics = all.get(room.code);
    if (!pics) continue;
    for (const k of pics.keys()) if (!used(k)) pics.delete(k);
    if (!pics.size) all.delete(room.code);
  }
}
function changed(room) { room.touched = Date.now(); save(); broadcast(room); }

async function readRaw(req, max) {
  let size = 0; const parts = [];
  for await (const c of req) {
    if ((size += c.length) > max) throw new GameError('Pedido grande demais.', 413);
    parts.push(c);
  }
  return Buffer.concat(parts);
}
async function readBody(req) {
  const raw = await readRaw(req, 8192);
  let b;
  try { b = JSON.parse(raw.toString() || '{}'); } catch { throw new GameError('Pedido inválido.'); }
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new GameError('Pedido inválido.');
  return b;
}

const json = (res, status, o) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(o));
};

// O mestre anexa imagem a um tipo de inimigo; o jogador, só ao próprio personagem. Só quem está na sala consegue abrir.
async function picture(req, res, url, room) {
  if (req.method === 'GET') {
    if (!identify(room, url.searchParams.get('token'))) throw new GameError('Você não está mais nesta sala.', 403);
    const pic = [pictures, faces].flatMap(all => [...(all.get(room.code)?.values() ?? [])]).find(p => p.v === url.searchParams.get('v'));
    if (!pic) throw new GameError('Imagem não encontrada.', 404);
    res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' });
    return res.end(pic.buf);
  }
  if (req.method !== 'POST') throw new GameError('Método não permitido.', 405);
  const who = identify(room, req.headers['x-token']);
  if (!who) throw new GameError('Você não está mais nesta sala.', 403);
  const own = who.role === 'player', all = own ? faces : pictures;
  const buf = await readRaw(req, own ? MAX_FACE : MAX_PICTURE);
  const key = own ? who.player.id : url.searchParams.get('tipo');
  if (own ? !room.players.includes(who.player) : !room.enemies.some(e => e.type === key)) throw new GameError(own ? 'Você não está mais nesta sala.' : 'Esse inimigo não está no combate.');
  if (!buf.length) all.get(room.code)?.delete(key);
  else {
    if (buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) throw new GameError('Formato de imagem não aceito.');
    let total = buf.length;
    for (const a of [pictures, faces]) for (const pics of a.values()) for (const p of pics.values()) total += p.buf.length;
    if (total > MAX_PICTURES) throw new GameError('O servidor está sem espaço para imagens. Tente mais tarde.', 503);
    if (!all.has(room.code)) all.set(room.code, new Map());
    all.get(room.code).set(key, { v: randomUUID(), buf });
  }
  room.touched = Date.now(); broadcast(room);
  json(res, 200, { ok: true });
}

async function api(req, res, url) {
  if (url.pathname === '/api/ping') return json(res, 200, { ok: true });
  if (url.pathname === '/api/salas' && req.method === 'POST') {
    await readBody(req);
    const room = createRoom(newCode());
    rooms.set(room.code, room); save();
    return json(res, 201, { code: room.code, token: room.dmToken });
  }
  const m = url.pathname.match(/^\/api\/salas\/(\d{4})\/(entrar|acao|eventos|imagem)$/);
  if (!m) throw new GameError('Não encontrado.', 404);
  const room = rooms.get(m[1]);
  if (!room) throw new GameError('Sala não encontrada. Confira o código.', 404);

  if (m[2] === 'eventos' && req.method === 'GET') {
    const token = url.searchParams.get('token');
    if (!identify(room, token)) throw new GameError('Você não está mais nesta sala.', 403);
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
    res.write('retry: 1500\n\n');
    const s = { res, token };
    if (!streams.has(room.code)) streams.set(room.code, new Set());
    streams.get(room.code).add(s);
    res.on('close', () => {
      const set = streams.get(room.code);
      set?.delete(s);
      if (set && !set.size) streams.delete(room.code); else broadcast(room);
    });
    return broadcast(room);
  }
  if (m[2] === 'imagem') return picture(req, res, url, room);
  if (req.method !== 'POST') throw new GameError('Método não permitido.', 405);
  const body = await readBody(req);
  if (m[2] === 'entrar') {
    const p = join(room, body);
    changed(room);
    return json(res, 201, { code: room.code, token: p.token });
  }
  const who = identify(room, body.token);
  if (!who) throw new GameError('Você não está mais nesta sala.', 403);
  act(room, who, body);
  prunePictures(room);
  changed(room);
  json(res, 200, { ok: true });
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.webmanifest': 'application/manifest+json' };

async function file(req, res, url) {
  if (!['GET', 'HEAD'].includes(req.method)) throw new GameError('Método não permitido.', 405);
  const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  const type = TYPES[path.extname(name)];
  if (!type || !/^(arte\/)?[\w.-]+$/.test(name)) throw new GameError('Não encontrado.', 404);
  let data;
  try { data = await readFile(path.join(PUBLIC, name)); } catch { throw new GameError('Não encontrado.', 404); }
  res.writeHead(200, {
    'content-type': type,
    'cache-control': /woff2|webp|png|mp3/.test(name) ? 'public, max-age=604800' : /svg|fichas/.test(name) ? 'public, max-age=3600' : 'no-cache',
    'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
  });
  res.end(req.method === 'HEAD' ? undefined : data);
}

export const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://local');
    await (url.pathname.startsWith('/api/') ? api : file)(req, res, url);
  } catch (e) {
    if (!(e instanceof GameError)) console.error(e);
    if (res.headersSent) return res.end();
    json(res, e.status || 500, { error: e instanceof GameError ? e.message : 'Erro no servidor.' });
  }
});

setInterval(() => { for (const set of streams.values()) for (const s of set) s.res.write(': vivo\n\n'); }, 20e3).unref();
setInterval(() => {
  for (const [c, r] of rooms) if (Date.now() - r.touched > ROOM_TTL && !streams.has(c)) { rooms.delete(c); pictures.delete(c); faces.delete(c); save(); }
}, 600e3).unref();

server.listen(PORT, () => console.log(`GOAT no ar: http://localhost:${server.address().port}`));
