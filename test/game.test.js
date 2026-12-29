import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRoom, join, act, identify, view, order, enemyNames } from '../game.js';

const saves = { for: 1, des: 2, con: 3, int: 0, sab: -1, car: 4 };
function setup() {
  const r = createRoom('0042');
  const ana = join(r, { name: 'Ana', init: 15, dex: 2, saves });
  const beto = join(r, { name: 'Beto', init: 8, dex: 1, saves });
  const dm = { role: 'dm' };
  act(r, dm, { type: 'open' });
  act(r, dm, { type: 'add', name: 'Veterano', hp: 58, ca: 17, des: 13, qty: 2 });
  act(r, dm, { type: 'add', name: 'Goblin', hp: 7, ca: 15, des: 14, qty: 1 });
  [12, 5, 20].forEach((v, i) => (r.enemies[i].init = v));
  return { r, dm, ana: identify(r, ana.token), beto: identify(r, beto.token) };
}
const next = (r, who) => act(r, who, { type: 'next', seq: r.seq });
const turnName = r => { const x = order(r).find(o => o.ref.id === r.turn).ref; return x.name ?? enemyNames(r)[x.id]; };

test('numera só os tipos repetidos e ordena por iniciativa', () => {
  const { r, dm } = setup();
  act(r, dm, { type: 'start' });
  assert.deepEqual(view(r, dm).order.map(x => x.name), ['Goblin', 'Ana', 'Veterano - 1', 'Beto', 'Veterano - 2']);
});

test('iniciativa do monstro fica entre 1 e 20 mais o modificador', () => {
  const { r, dm } = setup();
  act(r, dm, { type: 'add', name: 'Zumbi', hp: 22, ca: 8, des: 6, qty: 20 });
  for (const e of r.enemies.filter(e => e.type === 'Zumbi')) assert.ok(e.init >= -1 && e.init <= 18);
});

test('next dá a volta, conta rodada e pula mortos', () => {
  const { r, dm } = setup();
  act(r, dm, { type: 'start' });
  act(r, dm, { type: 'hp', id: r.enemies[0].id, delta: -100 });
  const seen = [turnName(r)];
  for (let i = 0; i < 4; i++) { next(r, dm); seen.push(turnName(r)); }
  assert.deepEqual(seen, ['Goblin', 'Ana', 'Beto', 'Veterano - 2', 'Goblin']);
  assert.equal(r.round, 2);
});

test('jogador só passa a própria vez; toque duplo não pula ninguém', () => {
  const { r, dm, ana, beto } = setup();
  act(r, dm, { type: 'start' });
  assert.throws(() => next(r, ana), /sua vez/);
  const seq = r.seq;
  act(r, dm, { type: 'next', seq }); act(r, dm, { type: 'next', seq });
  assert.equal(turnName(r), 'Ana');
  assert.throws(() => next(r, beto), /sua vez/);
  next(r, ana);
  assert.equal(turnName(r), 'Veterano - 1');
  assert.throws(() => act(r, ana, { type: 'hp', id: r.enemies[0].id, delta: -5 }), /mestre/);
});

test('jogador nunca recebe PV, CA nem resistências alheias', () => {
  const { r, dm, ana } = setup();
  assert.equal(JSON.stringify(view(r, ana)).includes('Veterano'), false);
  act(r, dm, { type: 'start' });
  const v = view(r, ana);
  for (const x of v.order) for (const k of ['hp', 'max', 'ca', 'dex', 'saves']) assert.ok(!(k in x));
  assert.ok(!('enemies' in v));
  assert.equal(JSON.stringify(v).includes(r.dmToken), false);
});

test('acaba quando todos os monstros morrem, e dá para desfazer', () => {
  const { r, dm } = setup();
  act(r, dm, { type: 'start' });
  const turn = r.turn;
  for (const e of r.enemies) { assert.equal(r.phase, 'combat'); act(r, dm, { type: 'hp', id: e.id, delta: -999 }); }
  assert.equal(r.phase, 'over'); assert.equal(r.victory, true);
  act(r, dm, { type: 'undo' });
  assert.equal(r.phase, 'combat'); assert.equal(r.turn, turn);
  assert.equal(r.enemies.filter(e => e.hp > 0).length, 1);
});

test('desfazer PV no meio do combate não volta a vez', () => {
  const { r, dm } = setup();
  act(r, dm, { type: 'start' });
  act(r, dm, { type: 'hp', id: r.enemies[1].id, delta: -10 });
  next(r, dm); const turn = r.turn;
  act(r, dm, { type: 'undo' });
  assert.equal(r.turn, turn); assert.equal(r.enemies[1].hp, 58);
});

test('cura não passa do máximo', () => {
  const { r, dm } = setup();
  act(r, dm, { type: 'start' });
  act(r, dm, { type: 'hp', id: r.enemies[0].id, delta: -10 });
  act(r, dm, { type: 'hp', id: r.enemies[0].id, delta: 50 });
  assert.equal(r.enemies[0].hp, 58);
});

test('novo combate pede iniciativa outra vez', () => {
  const { r, dm, ana } = setup();
  act(r, dm, { type: 'start' }); act(r, dm, { type: 'end' }); act(r, dm, { type: 'again' });
  act(r, dm, { type: 'open' });
  act(r, dm, { type: 'add', name: 'Orc', hp: 15, ca: 13, des: 12, qty: 1 });
  assert.throws(() => act(r, dm, { type: 'start' }), /Ana, Beto/);
  act(r, ana, { type: 'sheet', name: 'Ana', init: 3, dex: 2, saves });
  act(r, dm, { type: 'setInit', id: r.players[1].id, init: 9 });
  act(r, dm, { type: 'start' });
});

test('remover quem está na vez passa a vez adiante', () => {
  const { r, dm } = setup();
  act(r, dm, { type: 'start' }); next(r, dm);
  act(r, dm, { type: 'removePlayer', id: r.turn });
  assert.equal(turnName(r), 'Veterano - 1');
});

test('entradas inválidas são recusadas', () => {
  const { r, dm } = setup();
  assert.throws(() => join(r, { name: 'ana', init: 3, dex: 1, saves }), /nome/);
  assert.throws(() => join(r, { name: 'Cid', init: '', dex: 1, saves }), /Iniciativa/);
  assert.throws(() => act(r, dm, { type: 'constructor' }), /desconhecida/);
});

test('talento Alerta soma 5 uma única vez, inclusive ao editar a ficha', () => {
  const r = createRoom('0001');
  const p = join(r, { name: 'Ana', init: 12, dex: 2, saves, alert: true });
  const who = identify(r, p.token);
  assert.equal(p.init, 17);
  assert.equal(view(r, who).me.alert, true);
  act(r, who, { type: 'sheet', name: 'Ana', init: 12, dex: 2, saves, alert: true });
  assert.equal(p.init, 17);
  act(r, who, { type: 'sheet', name: 'Ana', init: 12, dex: 2, saves, alert: false });
  assert.equal(p.init, 12);
});

function lone(mid, hp = 100) {
  const r = createRoom('0002'); const dm = { role: 'dm' };
  join(r, { name: 'Ana', init: 10, dex: 0, saves });
  act(r, dm, { type: 'open' });
  act(r, dm, { type: 'add', name: 'X', mid, hp, ca: 10, des: 10, qty: 1 });
  act(r, dm, { type: 'start' });
  const e = r.enemies[0];
  return (n, tipo, origem, modo) => { e.hp = hp; act(r, dm, { type: 'hp', id: e.id, delta: -n, tipo, origem, modo }); return hp - e.hp; };
}

test('dano: metade, zero, dobro e arredondamento', () => {
  const cambion = lone('Cambion');
  assert.equal(cambion(15, 'fo'), 7);
  assert.equal(cambion(15, 'ra'), 15);
  assert.equal(cambion(15), 15);
  assert.equal(lone('Adult Red Dragon')(30, 'fo'), 0);
  assert.equal(lone('Shadow Demon')(10, 'ra'), 20);
  assert.equal(lone(null)(10, 'fo'), 10);
});

test('dano: arma mágica, prata, adamante e magia mudam o resultado', () => {
  const lobisomem = lone('Werewolf');
  assert.equal(lobisomem(10, 'ct'), 0);
  assert.equal(lobisomem(10, 'ct', { prata: true }), 10);
  assert.equal(lobisomem(10, 'ct', { magica: true }), 10);
  const golem = lone('Iron Golem');
  assert.equal(golem(10, 'co', { prata: true }), 0);
  assert.equal(golem(10, 'co', { adamante: true }), 10);
  const demilich = lone('Demilich');
  assert.equal(demilich(10, 'co'), 0);
  assert.equal(demilich(10, 'co', { magica: true }), 5);
  const rakshasa = lone('Rakshasa');
  assert.equal(rakshasa(10, 'pe', { magica: true }), 10);
  assert.equal(rakshasa(10, 'pe', { magica: true, bom: true }), 20);
  assert.equal(lone('Archmage')(10, 'fo', { magia: true }), 5);
});

test('dano: o mestre pode forçar o cálculo; tipo inválido é recusado', () => {
  const d = lone('Adult Red Dragon');
  assert.equal(d(30, 'fo', {}, 'normal'), 30);
  assert.equal(d(31, 'ct', {}, 'metade'), 15);
  assert.equal(d(30, 'ct', {}, 'dobro'), 60);
  assert.throws(() => d(30, 'xx'), /desconhecido/);
});

test('jogador recebe a ilustração, mas não a ficha do inimigo', () => {
  const { r, dm, ana } = setup();
  act(r, dm, { type: 'start' });
  const e = view(r, ana).order.find(x => x.kind === 'enemy');
  assert.ok(e.icon);
  for (const k of ['mid', 'type', 'hp', 'ca']) assert.ok(!(k in e));
});

test('todo monstro do bestiário tem imagem e os jogadores a recebem', () => {
  const dir = new URL('../public/', import.meta.url);
  const used = new Set();
  for (const m of JSON.parse(readFileSync(new URL('monstros.json', dir), 'utf8'))) { assert.ok(existsSync(new URL(`arte/${m.im}.webp`, dir)), m.n); used.add(m.im); }
  assert.equal(readdirSync(new URL('arte/', dir)).length, used.size);
  const { r, dm, ana } = setup();
  act(r, dm, { type: 'add', name: 'Troll', mid: 'Troll', hp: 84, ca: 15, des: 13, qty: 1 });
  act(r, dm, { type: 'start' });
  const see = view(r, ana).order;
  assert.equal(see.find(x => x.name === 'Troll').art, 'troll');
  assert.equal(see.find(x => x.name === 'Goblin').art, null);
});

test('foto do jogador chega a todos, sem virar imagem de inimigo', () => {
  const { r, dm, ana, beto } = setup();
  act(r, dm, { type: 'start' });
  const faces = new Map([[ana.player.id, { v: 'foto-1' }]]);
  for (const who of [dm, ana, beto]) {
    const o = view(r, who, new Set(), new Map(), faces).order;
    assert.equal(o.find(x => x.name === 'Ana').img, 'foto-1');
    assert.equal(o.filter(x => x.img).length, 1);
  }
  assert.equal(view(r, ana, new Set(), new Map(), faces).me.img, 'foto-1');
  assert.equal(view(r, beto, new Set(), new Map(), faces).me.img, null);
});
