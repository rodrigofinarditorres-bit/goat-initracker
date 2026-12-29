// Regras do jogo, sem rede: tudo aqui recebe a sala e a altera.
import { randomInt, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { calcular, TIPOS, MODOS } from './public/dano.js';

const BESTIARY = new Map(JSON.parse(readFileSync(new URL('./public/monstros.json', import.meta.url), 'utf8')).map(m => [m.en, m]));

export const SAVES = ['for', 'des', 'con', 'int', 'sab', 'car'];
const ALERT_BONUS = 5; // talento Alerta
const MAX_PLAYERS = 20;
const MAX_ENEMIES = 60;

export class GameError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const int = (v, min, max, label) => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (!Number.isInteger(n) || n < min || n > max) throw new GameError(`${label}: use um número de ${min} a ${max}.`);
  return n;
};
const text = (v, label) => {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, 40) : '';
  if (!s) throw new GameError(`Preencha ${label}.`);
  return s;
};
const clone = o => JSON.parse(JSON.stringify(o));
const modOf = des => Math.floor((des - 10) / 2);

export function createRoom(code) {
  return {
    code, dmToken: randomUUID(), touched: Date.now(),
    phase: 'lobby', // lobby -> setup -> combat -> over
    players: [], enemies: [],
    turn: null, round: 0, seq: 0, undo: null, victory: false,
  };
}

function readSheet(b) {
  const saves = {};
  for (const s of SAVES) saves[s] = int(b.saves?.[s] ?? 0, -10, 30, `Resistência de ${s.toUpperCase()}`);
  const alert = b.alert === true;
  return {
    name: text(b.name, 'o nome do personagem'),
    alert,
    // O jogador informa o resultado sem o talento; aqui fica o valor final.
    init: int(b.init, -10, 60, 'Iniciativa') + (alert ? ALERT_BONUS : 0),
    dex: int(b.dex, -5, 15, 'Modificador de Destreza'),
    saves,
  };
}

function checkName(room, name, ownId) {
  if (room.players.some(p => p.id !== ownId && p.name.toLowerCase() === name.toLowerCase()))
    throw new GameError('Já existe um jogador com esse nome na sala.');
}

export function join(room, body) {
  const sheet = readSheet(body);
  if (room.players.length >= MAX_PLAYERS) throw new GameError('A sala está cheia.');
  checkName(room, sheet.name);
  const p = { id: randomUUID().slice(0, 8), token: randomUUID(), ...sheet };
  room.players.push(p);
  return p;
}

// Maior iniciativa primeiro; empate: maior Destreza, depois jogadores antes de inimigos.
export function order(room) {
  return [
    ...room.players.filter(p => p.init !== null).map(p => ({ kind: 'player', ref: p })),
    ...room.enemies.map(e => ({ kind: 'enemy', ref: e })),
  ].sort((a, b) => b.ref.init - a.ref.init || b.ref.dex - a.ref.dex || (a.kind === b.kind ? 0 : a.kind === 'player' ? -1 : 1));
}
const active = x => x.kind === 'player' || x.ref.hp > 0;

// "Veterano - 1", "Veterano - 2"... só quando o mesmo tipo aparece mais de uma vez.
export function enemyNames(room) {
  const total = {}, seen = {}, names = {};
  for (const e of room.enemies) total[e.type] = (total[e.type] || 0) + 1;
  for (const e of room.enemies) {
    seen[e.type] = (seen[e.type] || 0) + 1;
    names[e.id] = total[e.type] > 1 ? `${e.type} - ${seen[e.type]}` : e.type;
  }
  return names;
}

function advance(room) {
  const list = order(room);
  const at = list.findIndex(x => x.ref.id === room.turn);
  for (let i = 1; i <= list.length; i++) {
    const k = at + i;
    if (k % list.length === 0 && k > 0) room.round++;
    if (active(list[k % list.length])) { room.turn = list[k % list.length].ref.id; break; }
  }
  room.seq++;
}

function finish(room, victory) {
  room.phase = 'over'; room.victory = victory; room.turn = null; room.seq++;
}

const SNAP = ['phase', 'enemies', 'turn', 'round', 'victory'];

const dm = {
  // Em um novo combate todos rolam de novo; no primeiro valem as iniciativas já enviadas.
  open(room) {
    if (room.phase !== 'lobby') throw new GameError('Já existe um combate aberto.');
    if (!room.players.length) throw new GameError('Nenhum jogador conectado ainda.');
    room.phase = 'setup'; room.enemies = [];
  },
  back(room) {
    if (room.phase !== 'setup') throw new GameError('Não dá para voltar agora.');
    room.phase = 'lobby'; room.enemies = [];
  },
  add(room, b) {
    if (room.phase !== 'setup') throw new GameError('Os inimigos entram antes do combate começar.');
    const type = text(b.name, 'o nome do inimigo');
    const hp = int(b.hp, 1, 9999, 'Pontos de vida');
    const ca = int(b.ca, 1, 40, 'CA');
    const des = int(b.des, 1, 30, 'Destreza');
    const qty = int(b.qty, 1, 20, 'Quantidade');
    if (room.enemies.length + qty > MAX_ENEMIES) throw new GameError(`O limite é de ${MAX_ENEMIES} inimigos.`);
    const dex = modOf(des);
    const mid = typeof b.mid === 'string' && BESTIARY.has(b.mid) ? b.mid : null;
    for (let i = 0; i < qty; i++)
      room.enemies.push({ id: randomUUID().slice(0, 8), type, mid, hp, max: hp, ca, dex, init: randomInt(1, 21) + dex });
  },
  removeEnemy(room, b) {
    if (room.phase !== 'setup') throw new GameError('No combate, reduza o PV a zero.');
    room.enemies = room.enemies.filter(e => e.id !== b.id);
  },
  reroll(room, b) {
    const e = room.enemies.find(x => x.id === b.id);
    if (room.phase !== 'setup' || !e) throw new GameError('Não dá para rolar de novo agora.');
    e.init = randomInt(1, 21) + e.dex;
  },
  setInit(room, b) {
    const p = room.players.find(x => x.id === b.id);
    if (!p) throw new GameError('Jogador não encontrado.', 404);
    p.init = int(b.init, -10, 60 + ALERT_BONUS, 'Iniciativa');
  },
  removePlayer(room, b) {
    const p = room.players.find(x => x.id === b.id);
    if (!p) return;
    if (room.phase === 'combat' && room.turn === p.id) advance(room);
    room.players = room.players.filter(x => x !== p);
    return p;
  },
  start(room) {
    if (room.phase !== 'setup') throw new GameError('Abra um novo combate primeiro.');
    if (!room.enemies.length) throw new GameError('Adicione pelo menos um inimigo.');
    const missing = room.players.filter(p => p.init === null).map(p => p.name);
    if (missing.length) throw new GameError(`Falta a iniciativa de: ${missing.join(', ')}.`);
    room.phase = 'combat'; room.round = 1; room.undo = null; room.victory = false;
    room.turn = order(room)[0].ref.id; room.seq++;
  },
  hp(room, b) {
    const e = room.enemies.find(x => x.id === b.id);
    if (room.phase !== 'combat' || !e) throw new GameError('Esse inimigo não está em combate.');
    let delta = int(b.delta, -9999, 9999, 'Valor');
    if (delta < 0) {
      const tipo = b.tipo ?? null, modo = b.modo ?? 'auto';
      if (tipo !== null && !TIPOS.some(t => t[0] === tipo)) throw new GameError('Tipo de dano desconhecido.');
      if (!MODOS.includes(modo)) throw new GameError('Cálculo de dano desconhecido.');
      const origem = b.origem && typeof b.origem === 'object' ? b.origem : {};
      delta = -calcular(BESTIARY.get(e.mid), -delta, tipo, origem, modo).total;
    }
    if (!delta) return;
    room.undo = clone(Object.fromEntries(SNAP.map(k => [k, room[k]])));
    e.hp = Math.max(0, Math.min(e.max, e.hp + delta));
    if (room.enemies.every(x => x.hp === 0)) finish(room, true);
  },
  undo(room) {
    if (!room.undo || !['combat', 'over'].includes(room.phase)) throw new GameError('Nada para desfazer.');
    // Fora do fim de combate, desfazer mexe só no PV: a vez atual não volta.
    if (room.phase === 'over') Object.assign(room, room.undo);
    else room.enemies = room.undo.enemies;
    if (!order(room).some(x => x.ref.id === room.turn)) room.turn = order(room)[0]?.ref.id ?? null;
    room.undo = null; room.seq++;
  },
  end(room) {
    if (room.phase !== 'combat') throw new GameError('Não há combate em andamento.');
    room.undo = clone(Object.fromEntries(SNAP.map(k => [k, room[k]])));
    finish(room, false);
  },
  again(room) {
    if (room.phase !== 'over') throw new GameError('O combate ainda não acabou.');
    Object.assign(room, { phase: 'lobby', enemies: [], undo: null, round: 0 });
    for (const p of room.players) p.init = null;
  },
};

export function act(room, who, body) {
  if (body.type === 'next') {
    if (room.phase !== 'combat') throw new GameError('Não há combate em andamento.');
    // Dois toques ao mesmo tempo (mestre e jogador) não podem pular alguém.
    if (body.seq !== room.seq) return;
    if (who.role === 'player' && room.turn !== who.player.id) throw new GameError('Ainda não é a sua vez.', 403);
    return advance(room);
  }
  if (who.role === 'player') {
    if (body.type === 'sheet') {
      const sheet = readSheet(body);
      checkName(room, sheet.name, who.player.id);
      if (room.phase === 'combat') throw new GameError('O combate já começou.');
      return void Object.assign(who.player, sheet);
    }
    throw new GameError('Só o mestre pode fazer isso.', 403);
  }
  if (!Object.hasOwn(dm, body.type)) throw new GameError('Ação desconhecida.');
  return dm[body.type](room, body);
}

export function identify(room, token) {
  if (typeof token !== 'string') return null;
  if (token === room.dmToken) return { role: 'dm' };
  const player = room.players.find(p => p.token === token);
  return player ? { role: 'player', player } : null;
}

// O que cada um enxerga. PV, CA e resistências só saem do servidor para o mestre.
export function view(room, who, online = new Set(), pictures = new Map(), faces = new Map()) {
  const isDm = who.role === 'dm';
  const names = enemyNames(room);
  const showOrder = room.phase === 'combat' || room.phase === 'over';
  const v = { code: room.code, role: who.role, phase: room.phase, round: room.round, turn: room.turn, seq: room.seq, victory: room.victory };
  const enemy = e => ({ id: e.id, kind: 'enemy', name: names[e.id], init: e.init, dead: e.hp === 0,
    icon: BESTIARY.get(e.mid)?.ic ?? 'beast-eye', art: BESTIARY.get(e.mid)?.im ?? null, img: pictures.get(e.type)?.v ?? null,
    ...(isDm && { type: e.type, mid: e.mid ?? null, hp: e.hp, max: e.max, ca: e.ca, dex: e.dex }) });
  const player = p => ({ id: p.id, kind: 'player', name: p.name, init: p.init, online: online.has(p.id), img: faces.get(p.id)?.v ?? null,
    ...(isDm && { dex: p.dex, saves: p.saves, alert: !!p.alert }) });
  v.players = room.players.map(player);
  v.order = showOrder ? order(room).map(x => (x.kind === 'enemy' ? enemy : player)(x.ref)) : [];
  if (isDm) { v.enemies = room.enemies.map(enemy); v.canUndo = !!room.undo; }
  else { const { id, name, init, dex, saves, alert } = who.player; v.me = { id, name, init, dex, saves, alert: !!alert, img: faces.get(id)?.v ?? null }; }
  return v;
}
