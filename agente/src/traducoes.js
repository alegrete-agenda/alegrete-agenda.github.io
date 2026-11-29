// Traduções dos eventos para o site trilíngue (PT, ES, EN). O evento chega em
// português; o Claude devolve, junto com a análise ou a edição, os campos de
// texto em espanhol e inglês. Nomes de locais, organizadores, contatos, datas
// e horários não são traduzidos: ficam só nos campos originais.
//
// Contrato com o gerador do site (ferramentas/):
//   "traducoes": { "es": { titulo, resumo, ... }, "en": { ... } }
// Campo ausente (ou idioma ausente) faz o site mostrar o original em português.

import { semTravessao } from './textos.js';

export const IDIOMAS = ['es', 'en'];

// Mesmos limites dos campos em português (ferramentas/lib/eventos.mjs): uma
// tradução maior que o limite é descartada (o site mostra o original), em vez
// de cortada com reticências ou de fazer o gerador recusar a publicação.
export const LIMITES_TRADUCAO = {
  titulo: 120,
  resumo: 220,
  descricao: 4000,
  preco: 160,
  observacao: 300,
  imagem_alt: 300,
  link_rotulo: 40,
};

export const CAMPOS_TRADUZIVEIS = Object.keys(LIMITES_TRADUCAO);

const NULO_TEXTO = { type: ['string', 'null'] };

/** Esquema JSON das traduções, para a saída estruturada do Claude. */
export function esquemaTraducoes() {
  const idioma = {
    type: 'object',
    additionalProperties: false,
    required: CAMPOS_TRADUZIVEIS,
    properties: Object.fromEntries(CAMPOS_TRADUZIVEIS.map((c) => [c, NULO_TEXTO])),
  };
  return {
    type: 'object',
    additionalProperties: false,
    required: IDIOMAS,
    properties: { es: idioma, en: { ...idioma } },
    description: 'os campos de texto do evento traduzidos; null onde o original em português também é null',
  };
}

export function regrasDeTraducao() {
  return `Traduções (campo "traducoes" do evento): o site é trilíngue. Traduza para "es" e "en" os campos titulo, resumo, descricao, preco, observacao, imagem_alt e link_rotulo do evento; use null onde o campo em português for null.
- "es": espanhol neutro, de tom rio-platense, claro para quem mora no Uruguai e na Argentina (público da fronteira). "en": inglês simples, para turistas.
- Mantenha nomes próprios (pessoas, artistas, locais, entidades, CTGs) como estão. Nomes de eventos tradicionais sem tradução consagrada podem ser adaptados com o original entre parênteses (ex.: "Rodeio Crioulo" vira "Rodeo Criollo" em espanhol e "Gaucho Rodeo (Rodeio Crioulo)" em inglês).
- Valores em dinheiro continuam em reais (R$), só o texto em volta é traduzido.
- A tradução diz exatamente o mesmo que o original: nada a mais, nada a menos, sem inventar informação.
- Respeite os mesmos limites de tamanho dos campos em português.
- Nas traduções, a regra de escrever em português não vale; as demais (sem travessão, sem caixa alta, sem excesso de emojis) valem.`;
}

function textoLimpo(valor) {
  if (typeof valor !== 'string') return null;
  const t = semTravessao(valor).trim();
  return t || null;
}

/** Campos válidos de um idioma: só texto, só onde o original existe, dentro do limite. */
function camposDoIdioma(bruto, evento) {
  const campos = {};
  if (!bruto || typeof bruto !== 'object') return campos;
  for (const campo of CAMPOS_TRADUZIVEIS) {
    const t = textoLimpo(bruto[campo]);
    if (t && evento[campo] && t.length <= LIMITES_TRADUCAO[campo]) campos[campo] = t;
  }
  return campos;
}

/**
 * Normaliza as traduções vindas do Claude conforme o contrato: só campos
 * conhecidos, só strings, só onde o original existe, dentro do limite. Idioma
 * sem nenhum campo some; sem nenhum idioma, devolve null.
 */
export function limparTraducoes(traducoes, evento) {
  if (!traducoes || typeof traducoes !== 'object' || !evento) return null;
  const saida = {};
  for (const idioma of IDIOMAS) {
    const campos = camposDoIdioma(traducoes[idioma], evento);
    if (Object.keys(campos).length) saida[idioma] = campos;
  }
  return Object.keys(saida).length ? saida : null;
}

/**
 * Remove as traduções dos campos cujo original mudou sem passar pelo Claude
 * (ex.: o motivo de um cancelamento vira a nova observação). O site mostra o
 * português nesses campos até a próxima edição.
 */
export function invalidarTraducoes(antes, depois) {
  if (!depois.traducoes) return depois;
  const mudaram = CAMPOS_TRADUZIVEIS.filter((c) => (antes[c] || null) !== (depois[c] || null));
  if (!mudaram.length) return depois;
  const traducoes = {};
  for (const idioma of IDIOMAS) {
    if (!depois.traducoes[idioma]) continue;
    const campos = { ...depois.traducoes[idioma] };
    for (const c of mudaram) delete campos[c];
    traducoes[idioma] = campos;
  }
  return { ...depois, traducoes: limparTraducoes(traducoes, depois) };
}

/** Evento com as traduções já conferidas (ou sem o campo, se não houver nenhuma). */
export function comTraducoes(evento) {
  const traducoes = limparTraducoes(evento.traducoes, evento);
  const saida = { ...evento };
  if (traducoes) saida.traducoes = traducoes;
  else delete saida.traducoes;
  return saida;
}
