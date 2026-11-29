// Escape de texto para HTML. Todo dado de evento vem de mensagens de WhatsApp
// (texto livre de qualquer pessoa do grupo), então nada entra na página sem
// passar por aqui.

const MAPA = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function esc(valor) {
  if (valor === null || valor === undefined) return '';
  return String(valor).replace(/[&<>"']/g, (c) => MAPA[c]);
}

/** Só aceita http(s) e caminhos relativos; o resto (javascript:, data:) vira vazio. */
export function urlSegura(valor) {
  const texto = String(valor || '').trim();
  if (!texto) return '';
  if (/^https?:\/\//i.test(texto)) return texto;
  if (/^(mailto:|tel:)/i.test(texto)) return texto;
  if (/^[a-z][a-z0-9+.-]*:/i.test(texto)) return '';
  return texto;
}

/** Parágrafos a partir de texto com linhas em branco; quebras simples viram <br>. */
export function paragrafos(texto) {
  const blocos = String(texto || '')
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
  return blocos.map((b) => `<p>${esc(b).replace(/\n/g, '<br>')}</p>`).join('\n');
}

/** JSON seguro para <script type="application/ld+json"> (fecha a porta para </script>). */
export function jsonEmScript(objeto) {
  return JSON.stringify(objeto).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

/** Slug ASCII para URLs: "Festival de Inverno 2026!" -> "festival-de-inverno-2026". */
export function slug(texto, limite = 60) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, limite)
    .replace(/-+$/g, '');
}
