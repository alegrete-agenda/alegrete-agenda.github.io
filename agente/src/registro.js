// Log com data e hora de Brasília em cada linha (o contêiner roda em UTC).

function agora() {
  return new Date(Date.now() - 3 * 3600000).toISOString().replace('T', ' ').slice(0, 19);
}

function linha(nivel, partes) {
  const texto = partes
    .map((p) => (p instanceof Error ? p.stack || p.message : typeof p === 'object' ? JSON.stringify(p) : String(p)))
    .join(' ');
  return `${agora()} ${nivel} ${texto}`;
}

export const log = {
  info: (...p) => console.log(linha('INFO ', p)),
  aviso: (...p) => console.warn(linha('AVISO', p)),
  erro: (...p) => console.error(linha('ERRO ', p)),
};
