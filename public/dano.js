// Regras de resistência, usadas pelo servidor (aplica) e pela tela (mostra antes).
export const TIPOS = [
  ['ac', 'Ácido', 'ácido'], ['co', 'Concussão', 'concussão'], ['ct', 'Cortante', 'dano cortante'],
  ['el', 'Elétrico', 'dano elétrico'], ['en', 'Energia', 'energia'], ['fo', 'Fogo', 'fogo'], ['fr', 'Frio', 'frio'],
  ['ne', 'Necrótico', 'dano necrótico'], ['pe', 'Perfurante', 'dano perfurante'], ['ps', 'Psíquico', 'dano psíquico'],
  ['ra', 'Radiante', 'dano radiante'], ['tr', 'Trovejante', 'dano trovejante'], ['ve', 'Veneno', 'veneno'],
];
export const nomeTipo = c => TIPOS.find(t => t[0] === c)?.[2] ?? '';
export const MODOS = ['auto', 'normal', 'metade', 'zero', 'dobro'];

// Cada regra é "tipo" ou "tipo:condição". A condição diz quando ela vale, conforme a origem do dano.
const CONDICOES = {
  nm: o => !o.magica,
  'nm-ag': o => !o.magica && !o.prata,
  'nm-ad': o => !o.magica && !o.adamante,
  magia: o => !!o.magia,
  bom: o => !!o.magica && !!o.bom,
};
const vale = (regras, tipo, origem) => (regras || []).some(r => {
  const [t, c] = r.split(':');
  return t === tipo && (!c || CONDICOES[c](origem));
});

// Perguntas que mudam o resultado para este monstro e este tipo de dano.
export function perguntas(m, tipo) {
  const c = new Set([...(m?.r || []), ...(m?.i || []), ...(m?.v || [])].filter(r => r.startsWith(tipo + ':')).map(r => r.split(':')[1]));
  const p = [];
  if (c.has('magia')) p.push(['magia', 'Veio de uma magia']);
  if (['nm', 'nm-ag', 'nm-ad', 'bom'].some(k => c.has(k))) p.push(['magica', 'Arma ou ataque mágico']);
  if (c.has('nm-ag')) p.push(['prata', 'Arma de prata']);
  if (c.has('nm-ad')) p.push(['adamante', 'Arma de adamante']);
  if (c.has('bom')) p.push(['bom', 'Quem ataca é bondoso']);
  return p;
}

export function calcular(m, valor, tipo, origem = {}, modo = 'auto') {
  if (modo === 'normal') return { total: valor, motivo: '' };
  if (modo === 'metade') return { total: Math.floor(valor / 2), motivo: 'metade' };
  if (modo === 'zero') return { total: 0, motivo: 'sem dano' };
  if (modo === 'dobro') return { total: valor * 2, motivo: 'dobro' };
  if (!tipo || !m) return { total: valor, motivo: '' };
  if (vale(m.i, tipo, origem)) return { total: 0, motivo: 'imune' };
  const r = vale(m.r, tipo, origem), v = vale(m.v, tipo, origem);
  let total = r ? Math.floor(valor / 2) : valor;
  if (v) total *= 2;
  return { total, motivo: r && v ? 'resistente e vulnerável' : r ? 'resistente' : v ? 'vulnerável' : '' };
}
