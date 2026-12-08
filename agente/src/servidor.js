// HTTP interno do contêiner (publicado só em 127.0.0.1 do hospedeiro):
//   /healthz      saúde (HEALTHCHECK do Docker)
//   /status       situação em JSON, sem credenciais nem telefones
//   /grupos       grupos em que o número do agente está (para o configurar)
//   /whatsapp     página de pareamento com QR Code (aberta pelo "whatsapp parear")
//   /previa/...   prévia do site (cópia local) e /previa/mod/N/ das modificações

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { estadoWhatsapp } from './whatsapp.js';
import { qrSvg } from './qr.js';
import { formatar as formatarTelefone } from './numeros.js';

const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.ics': 'text/calendar; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8',
};

function json(res, codigo, dados) {
  res.writeHead(codigo, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(dados));
}

function servirArquivo(res, raiz, relativo) {
  const alvo = path.resolve(raiz, `.${decodeURIComponent(relativo)}`);
  if (alvo !== raiz && !alvo.startsWith(`${raiz}${path.sep}`)) return json(res, 403, { erro: 'caminho fora da prévia' });
  let arquivo = alvo;
  if (fs.existsSync(arquivo) && fs.statSync(arquivo).isDirectory()) arquivo = path.join(arquivo, 'index.html');
  if (!fs.existsSync(arquivo) || path.basename(arquivo).startsWith('.')) return json(res, 404, { erro: 'não encontrado' });
  res.writeHead(200, { 'content-type': TIPOS[path.extname(arquivo)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(arquivo).pipe(res);
  return undefined;
}

function escapar(texto) {
  return String(texto).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

/**
 * Página de pareamento, como a do WhatsApp Web: QR Code para escanear com o
 * celular do agente e, se houver, o código de 8 letras. Recarrega sozinha,
 * porque o WhatsApp troca o QR a cada 20 s.
 */
export function paginaPareamento(res) {
  const { situacao, qr, codigoPareamento } = estadoWhatsapp;
  let corpo;
  if (situacao === 'conectado') {
    corpo = '<p class="ok">WhatsApp conectado. Pode fechar esta página.</p>';
  } else if (qr) {
    corpo =
      `<div class="qr">${qrSvg(qr)}</div>` +
      '<ol><li>No celular do agente, abra o WhatsApp.</li>' +
      '<li>Vá em <b>Dispositivos conectados</b> &gt; <b>Conectar dispositivo</b>.</li>' +
      '<li>Aponte a câmera para o QR Code acima.</li></ol>' +
      (codigoPareamento
        ? `<p>Ou toque em <b>Conectar com número de telefone</b> e digite o código <b class="codigo">${escapar(codigoPareamento)}</b>.</p>`
        : '');
  } else {
    corpo = `<p>Aguardando o WhatsApp (situação: ${escapar(situacao)}). A página se atualiza sozinha.</p>`;
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(`<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Parear o WhatsApp da Agenda Alegrete</title>
<style>
body { font-family: system-ui, sans-serif; background: #fbf8f1; color: #0b2d4f; margin: 0; padding: 2rem 1rem; }
main { max-width: 32rem; margin: 0 auto; text-align: center; }
h1 { font-size: 1.5rem; }
.qr svg { width: 100%; max-width: 320px; height: auto; border: 1px solid #0b2d4f; }
ol { text-align: left; line-height: 1.6; }
.codigo { font-family: monospace; font-size: 1.4rem; letter-spacing: 0.1em; color: #a82921; }
.ok { font-size: 1.25rem; }
</style>
</head>
<body>
<main>
<h1>Parear o WhatsApp da Agenda Alegrete</h1>
<p>Número sendo pareado: <b>${config.whatsappNumero ? escapar(formatarTelefone(config.whatsappNumero)) : 'nenhum configurado (só QR Code)'}</b></p>
${corpo}
</main>
${situacao === 'conectado' ? '' : '<script>setTimeout(function () { location.reload(); }, 10000);</script>'}
</body>
</html>
`);
}

export function resumoStatus(agente) {
  const d = agente.armazem.dados;
  const contar = (estado) => d.pedidos.filter((p) => p.estado === estado).length;
  return {
    modo: config.modo,
    whatsapp: {
      situacao: estadoWhatsapp.situacao,
      codigo_pareamento: estadoWhatsapp.codigoPareamento,
      conectado_em: estadoWhatsapp.conectadoEm,
      reconexoes: estadoWhatsapp.reconexoes,
      ultimo_erro: estadoWhatsapp.ultimoErro,
    },
    grupos_monitorados: agente.setup().grupos.length,
    operadores_ativos: agente.operadores().length,
    pedidos: {
      aguardando_aprovacao: contar('aguardando_aprovacao'),
      aguardando_autor: contar('aguardando_autor'),
      publicados: contar('publicado'),
      rejeitados: contar('rejeitado'),
    },
    mensagens_em_espera: d.entrada.length,
    fila: agente.filaPedidos.tamanho,
    claude: { modelo: config.claudeModelo, credencial: Boolean(config.claudeToken) },
    github: { token: Boolean(config.githubToken), ultimo_push: d.ultimoPush, envio_pendente: d.pendentesPush },
    ultima_geracao: d.ultimaGeracao,
  };
}

export function iniciarServidor(agente) {
  const servidor = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    try {
      if (url.pathname === '/healthz') return json(res, 200, { ok: true });
      if (url.pathname === '/status') return json(res, 200, resumoStatus(agente));
      if (url.pathname === '/acoes/regenerar' && req.method === 'POST') {
        // Publicação imediata a pedido (./run_docker.sh publicar-agora): mesma
        // fila e mesmas travas da rotina diária; no modo teste não envia.
        const r = await agente.site.regenerar('Atualização da agenda (publicação manual)');
        return json(res, 200, { commit: r.commit, enviado: r.enviado, modo: config.modo });
      }
      if (url.pathname === '/whatsapp') return paginaPareamento(res);
      if (url.pathname === '/grupos') {
        if (!agente.wa.conectado()) return json(res, 503, { erro: 'WhatsApp não conectado' });
        return json(res, 200, { grupos: await agente.wa.atualizarGrupos() });
      }
      const mod = /^\/previa\/mod\/(\d+)(\/.*)?$/.exec(url.pathname);
      if (mod) {
        const m = agente.armazem.modificacao(mod[1]);
        if (!m || !m.dir) return json(res, 404, { erro: 'modificação não encontrada' });
        return servirArquivo(res, m.dir, mod[2] || '/');
      }
      if (url.pathname === '/previa' || url.pathname.startsWith('/previa/')) {
        return servirArquivo(res, config.dirSite, url.pathname.slice('/previa'.length) || '/');
      }
      return json(res, 404, { erro: 'não encontrado' });
    } catch (e) {
      return json(res, 500, { erro: e.message });
    }
  });
  servidor.listen(config.porta, '0.0.0.0');
  return servidor;
}
