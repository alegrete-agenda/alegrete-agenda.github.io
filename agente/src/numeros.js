// Números de telefone do WhatsApp. No Brasil, contas antigas têm o JID sem
// o nono dígito (5555 9xxxx-xxxx vira 555599...); a comparação aceita as duas
// formas para um operador nunca deixar de ser reconhecido por isso.

export function digitos(valor) {
  return String(valor || '').replace(/\D/g, '');
}

/** Formas equivalentes de um número brasileiro (com e sem o nono dígito). */
export function variantes(numero) {
  const d = digitos(numero);
  const formas = new Set([d]);
  const completo = d.length === 10 || d.length === 11 ? `55${d}` : d;
  formas.add(completo);
  if (completo.startsWith('55') && completo.length === 13 && completo[4] === '9') {
    formas.add(completo.slice(0, 4) + completo.slice(5));
  }
  if (completo.startsWith('55') && completo.length === 12) {
    formas.add(`${completo.slice(0, 4)}9${completo.slice(4)}`);
  }
  return formas;
}

export function mesmoNumero(a, b) {
  if (!a || !b) return false;
  const va = variantes(a);
  for (const x of variantes(b)) if (va.has(x)) return true;
  return false;
}

/** "+55 (55) 99999-1234" para mostrar a pessoas. */
export function formatar(numero) {
  const d = digitos(numero);
  const m = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(d);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : d;
}
