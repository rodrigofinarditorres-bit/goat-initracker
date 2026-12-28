import test from 'node:test';
import assert from 'node:assert/strict';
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
