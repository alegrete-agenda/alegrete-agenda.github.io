// HTTP interno do contêiner (publicado só em 127.0.0.1 do hospedeiro):
//   /healthz      saúde (HEALTHCHECK do Docker)
//   /status       situação em JSON, sem credenciais nem telefones
//   /grupos       grupos em que o número do agente está (para o configurar)
//   /previa/...   prévia do site (cópia local) e /previa/mod/N/ das modificações

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { estadoWhatsapp } from './whatsapp.js';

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
