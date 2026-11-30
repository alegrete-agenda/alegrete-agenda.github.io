// Ilustração por IA para evento publicado sem cartaz. Na análise, o Claude
// descreve uma cena (em inglês, para o gerador de imagens) e o texto
// alternativo nas três línguas. Aprovado o evento, o agente só deixa um pedido
// em /data/imagens-ia/<id>.json; a fila agenda-imagens do hospedeiro lê a
// pasta, gera a imagem na GPU e a publica no site. O agente nunca fala com a
// GPU nem recebe a imagem de volta.

import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { contemSegredo } from './seguranca.js';

const ID_VALIDO = /^[a-z0-9][a-z0-9-]{0,120}$/;
const LIMITE_PROMPT = 900;
const LIMITE_ALT = 300;
const LINGUAS = ['pt', 'es', 'en'];

export const ESQUEMA_ILUSTRACAO = {
  anyOf: [
    {
      type: 'object',
      additionalProperties: false,
      required: ['prompt', 'alt_pt', 'alt_es', 'alt_en'],
      properties: {
        prompt: { type: 'string', description: 'cena para o gerador de imagens, em inglês' },
        alt_pt: { type: 'string' },
        alt_es: { type: 'string' },
        alt_en: { type: 'string' },
      },
    },
    { type: 'null' },
  ],
};

export const REGRA_ILUSTRACAO = `ilustracao: só quando o tipo for "novo_evento" e cartaz for null (nenhuma imagem serve de cartaz); nos demais casos, null. O site vai mostrar uma ilustração gerada por IA no lugar do cartaz. Em prompt, descreva em inglês, em uma ou duas frases (até 600 caracteres), uma cena genérica e acolhedora que represente o tipo de evento no Pampa gaúcho: ambiente, pessoas anônimas, objetos, luz. Nunca peça texto, letras, números, placas, logotipos, marcas, bandeiras de partido nem pessoas reais ou reconhecíveis. Em alt_pt, alt_es e alt_en, a descrição da cena para leitores de tela, começando por "Ilustração gerada por IA: ", "Ilustración generada por IA: " e "AI-generated illustration: ", respectivamente.`;

function limpo(texto, limite) {
  if (typeof texto !== 'string') return null;
  const t = texto.replace(/\s+/g, ' ').replace(/—/g, ',').trim();
  return t && t.length <= limite ? t : null;
}

/** Confere a ilustração vinda da análise; devolve a versão limpa ou null. */
export function validarIlustracao(ilustracao) {
  if (!ilustracao || typeof ilustracao !== 'object') return null;
  const prompt = limpo(ilustracao.prompt, LIMITE_PROMPT);
  const alt = {};
  for (const lingua of LINGUAS) alt[lingua] = limpo(ilustracao[`alt_${lingua}`], LIMITE_ALT);
  if (!prompt || LINGUAS.some((l) => !alt[l])) return null;
  const resultado = { prompt, alt };
  return contemSegredo(resultado) ? null : resultado;
}

/**
 * Deixa o pedido de ilustração do evento para a fila do hospedeiro, com
 * gravação atômica. Não faz nada se o evento já tem imagem ou se a
 * ilustração não passou na conferência. Devolve o caminho gravado ou null.
 */
export function pedirIlustracao(evento, ilustracao, dir = config.dirImagensIa) {
  const valida = validarIlustracao(ilustracao);
  if (!valida || !evento || evento.imagem || !ID_VALIDO.test(String(evento.id || ''))) return null;
  fs.mkdirSync(dir, { recursive: true });
  const destino = path.join(dir, `${evento.id}.json`);
  const parte = `${destino}.part`;
  const pedido = { id: evento.id, titulo: evento.titulo || '', pedido_em: new Date().toISOString(), ...valida };
  fs.writeFileSync(parte, `${JSON.stringify(pedido, null, 2)}\n`);
  fs.renameSync(parte, destino);
  return destino;
}
