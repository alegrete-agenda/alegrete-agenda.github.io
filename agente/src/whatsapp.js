// Conexão própria com o WhatsApp (dispositivo vinculado, biblioteca Baileys).
// O agente é auto-contido: a sessão fica em /data/whatsapp-sessao e nenhuma
// outra aplicação da máquina é usada.

import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  getContentType,
  isJidGroup,
  isJidStatusBroadcast,
  isLidUser,
  jidNormalizedUser,
  makeCacheableSignalKeyStore,
  normalizeMessageContent,
  toNumber,
  useMultiFileAuthState,
} from 'baileys';
import pino from 'pino';
import qrcodeTerminal from 'qrcode-terminal';
import { config } from './config.js';
import { log } from './registro.js';
import { digitos, formatar, mesmoNumero } from './numeros.js';

const silencioso = pino({ level: process.env.ALEGRETE_LOG_BAILEYS || 'silent' });

export const estadoWhatsapp = {
  situacao: 'iniciando', // iniciando | conectando | aguardando_pareamento | conectado | fechado | desconectado
  codigoPareamento: null,
  qr: null, // texto do QR atual (a página /whatsapp o desenha para o navegador)
  eu: null,
  conectadoEm: null,
  ultimoErro: null,
  reconexoes: 0,
};

const EXTENSOES = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif',
  'video/mp4': '.mp4', 'video/3gpp': '.3gp', 'video/quicktime': '.mov',
  'audio/ogg': '.ogg', 'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'audio/aac': '.aac', 'audio/amr': '.amr',
  'application/pdf': '.pdf', 'text/plain': '.txt', 'text/calendar': '.ics',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.oasis.opendocument.text': '.odt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
};

const TIPOS = {
  conversation: 'texto', extendedTextMessage: 'texto', imageMessage: 'imagem', videoMessage: 'video', ptvMessage: 'video',
  audioMessage: 'audio', documentMessage: 'documento', documentWithCaptionMessage: 'documento',
  locationMessage: 'localizacao', liveLocationMessage: 'localizacao', contactMessage: 'contato', eventMessage: 'evento_whatsapp',
};

export class WhatsApp extends EventEmitter {
  constructor(armazem) {
    super();
    this.armazem = armazem;
    this.sock = null;
    this.atraso = 2000;
    this.temporizador = null;
    this.envios = [];
    this.grupos = new Map();
  }

  // ------------------------------------------------------------ conexão

  async #versao() {
    for (const buscar of [fetchLatestWaWebVersion, fetchLatestBaileysVersion]) {
      try {
        const r = await buscar();
        if (r && r.version) return r.version;
      } catch {
        // Tenta a próxima fonte; sem nenhuma, o Baileys usa a versão embutida.
      }
    }
    return undefined;
  }

  async iniciar() {
    clearTimeout(this.temporizador);
    fs.mkdirSync(config.dirWhatsapp, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(config.dirWhatsapp);
    estadoWhatsapp.situacao = 'conectando';
    const sock = makeWASocket({
      version: await this.#versao(),
      auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, silencioso) },
      logger: silencioso,
      browser: Browsers.macOS('Chrome'),
      syncFullHistory: false,
      markOnlineOnConnect: false,
    });
    this.sock = sock;
    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('connection.update', (u) => this.#conexao(sock, u));
    sock.ev.on('messages.upsert', ({ messages, type }) => {
      if (type !== 'notify') return;
      for (const m of messages) this.#receber(m).catch((e) => log.erro('falha ao receber mensagem', e));
    });
    sock.ev.on('lid-mapping.update', (m) => this.#aprender(m.lid, m.pn));
    sock.ev.on('groups.update', (gs) => gs.forEach((g) => g.subject && this.grupos.set(g.id, g.subject)));
  }

  #pedirCodigo(sock) {
    if (!config.whatsappNumero || sock.authState.creds.registered || this.codigoPedido) return;
    this.codigoPedido = true;
    sock
      .requestPairingCode(config.whatsappNumero)
      .then((codigo) => {
        estadoWhatsapp.codigoPareamento = codigo;
        log.info(`CÓDIGO DE PAREAMENTO: ${codigo} para o número ${formatar(config.whatsappNumero)}  (no celular do agente: WhatsApp > Dispositivos conectados > Conectar dispositivo > Conectar com número de telefone)`);
      })
      .catch((e) => log.erro('não consegui pedir o código de pareamento:', e.message));
  }

  #conexao(sock, u) {
    if (sock !== this.sock) return;
    const { connection, lastDisconnect, qr } = u;
    if (qr) {
      estadoWhatsapp.situacao = 'aguardando_pareamento';
      estadoWhatsapp.qr = qr;
      if (config.whatsappNumero) this.#pedirCodigo(sock);
      else {
        log.info('Escaneie o QR no celular do agente (WhatsApp > Dispositivos conectados > Conectar dispositivo):');
        qrcodeTerminal.generate(qr, { small: true }, (saida) => process.stdout.write(`${saida}\n`));
      }
    }
    if (connection === 'open') {
      this.codigoPedido = false;
      this.atraso = 2000;
      Object.assign(estadoWhatsapp, {
        situacao: 'conectado',
        codigoPareamento: null,
        qr: null,
        ultimoErro: null,
        conectadoEm: new Date().toISOString(),
        eu: digitos(jidNormalizedUser(sock.user && sock.user.id)),
      });
      if (sock.user && sock.user.lid) this.#aprender(sock.user.lid, sock.user.id);
      log.info(`WhatsApp conectado como ${formatar(estadoWhatsapp.eu)}`);
      if (config.whatsappNumero && estadoWhatsapp.eu && !mesmoNumero(estadoWhatsapp.eu, config.whatsappNumero)) {
        // Sessão antiga de outro chip: o agente seguiria falando pelo número velho.
        log.aviso(
          `A sessão conectada é do número ${formatar(estadoWhatsapp.eu)}, mas o .env diz ${formatar(config.whatsappNumero)}. ` +
            'Se o número mudou, desvincule o aparelho antigo no celular e rode ./run_docker.sh whatsapp parear',
        );
      }
      this.atualizarGrupos().catch(() => {});
      this.emit('conectado');
    }
    if (connection === 'close') this.#fechou(lastDisconnect);
  }

  #fechou(lastDisconnect) {
    const codigo = lastDisconnect && lastDisconnect.error && lastDisconnect.error.output ? lastDisconnect.error.output.statusCode : null;
    estadoWhatsapp.ultimoErro = (lastDisconnect && lastDisconnect.error && lastDisconnect.error.message) || null;
    estadoWhatsapp.reconexoes += 1;
    this.codigoPedido = false;
    Object.assign(estadoWhatsapp, { codigoPareamento: null, qr: null });
    if (codigo === DisconnectReason.loggedOut) {
      // Desvinculado no celular: apaga a sessão e volta a pedir pareamento.
      estadoWhatsapp.situacao = 'desconectado';
      log.aviso('Sessão do WhatsApp desvinculada no celular. Será preciso parear de novo: ./run_docker.sh whatsapp parear');
      fs.rmSync(config.dirWhatsapp, { recursive: true, force: true });
      this.temporizador = setTimeout(() => this.iniciar(), 10000);
      this.emit('desvinculado');
      return;
    }
    estadoWhatsapp.situacao = 'fechado';
    const espera = codigo === DisconnectReason.restartRequired ? 0 : this.atraso;
    this.atraso = Math.min(this.atraso * 2, 120000);
    log.aviso(`WhatsApp fechou (código ${codigo}); reconectando em ${Math.round(espera / 1000)} s`);
    this.temporizador = setTimeout(() => this.iniciar().catch((e) => log.erro('reconexão falhou', e)), espera);
  }

  conectado() {
    return estadoWhatsapp.situacao === 'conectado' && this.sock;
  }

  async atualizarGrupos() {
    if (!this.conectado()) return [];
    const todos = await this.sock.groupFetchAllParticipating();
    this.grupos = new Map(Object.values(todos).map((g) => [g.id, g.subject]));
    return [...this.grupos.entries()].map(([jid, nome]) => ({ jid, nome }));
  }

  // ------------------------------------------------------------ identificadores

  #aprender(lid, pn) {
    if (!lid || !pn) return;
    const l = jidNormalizedUser(lid);
    const p = jidNormalizedUser(pn);
    if (isLidUser(l) && !isLidUser(p)) this.armazem.aprenderLid(l, digitos(p));
  }

  /** Número de telefone de um JID (resolve @lid pelo mapa aprendido). */
  numeroDe(jid) {
    if (!jid) return null;
    const n = jidNormalizedUser(jid);
    if (isLidUser(n)) {
      const conhecido = this.armazem.numeroDoLid(n);
      if (conhecido) return conhecido;
      const repo = this.sock && this.sock.signalRepository && this.sock.signalRepository.lidMapping;
      if (repo && repo.getPNForLID) {
        repo
          .getPNForLID(n)
          .then((pn) => pn && this.#aprender(n, pn))
          .catch(() => {});
      }
      return n;
    }
    return digitos(n);
  }

  // ------------------------------------------------------------ recebimento

  async #receber(m) {
    const key = m.key || {};
    if (!key.remoteJid || key.fromMe || isJidStatusBroadcast(key.remoteJid)) return;
    if (key.remoteJidAlt) this.#aprender(key.remoteJid, key.remoteJidAlt);
    if (key.participant && key.participantAlt) this.#aprender(key.participant, key.participantAlt);
    const conteudo = normalizeMessageContent(m.message);
    if (!conteudo) return;
    const tipoBruto = getContentType(conteudo);
    const tipo = TIPOS[tipoBruto];
    if (!tipo) return;
    const grupo = isJidGroup(key.remoteJid);
    const corpo = conteudo[tipoBruto] || {};
    const msg = {
      id: key.id,
      chat: grupo ? key.remoteJid : jidNormalizedUser(key.remoteJid),
      grupo,
      autor: this.numeroDe(grupo ? key.participant || m.participant : key.remoteJid),
      autorNome: m.pushName || null,
      ts: toNumber(m.messageTimestamp) || Math.floor(Date.now() / 1000),
      tipo,
      texto: textoDe(tipoBruto, conteudo, corpo),
      citado: (corpo.contextInfo && corpo.contextInfo.stanzaId) || null,
      citadoTexto: textoCitado(corpo.contextInfo),
      anexo: null,
      chave: { remoteJid: key.remoteJid, id: key.id, participant: key.participant || undefined },
    };
    if (['imagem', 'video', 'audio', 'documento'].includes(tipo)) msg.anexo = await this.#baixar(m, corpo, msg);
    this.emit('mensagem', msg);
  }

  async #baixar(m, corpo, msg) {
    const mime = String(corpo.mimetype || '').split(';')[0];
    const tamanho = Number(corpo.fileLength || 0);
    const nome = corpo.fileName || null;
    if (tamanho > config.maxMidiaMb * 1024 * 1024) {
      return { erro: `arquivo grande demais (${Math.round(tamanho / 1048576)} MB; limite ${config.maxMidiaMb} MB)`, mime, nome };
    }
    try {
      const buffer = await downloadMediaMessage(m, 'buffer', {}, { logger: silencioso, reuploadRequest: this.sock.updateMediaMessage });
      const pasta = path.join(config.dirMidia, new Date().toISOString().slice(0, 10));
      fs.mkdirSync(pasta, { recursive: true });
      const ext = EXTENSOES[mime] || (nome && path.extname(nome).toLowerCase().slice(0, 6)) || '.bin';
      const arquivo = path.join(pasta, `${msg.id.replace(/[^A-Za-z0-9]/g, '')}${ext}`);
      fs.writeFileSync(`${arquivo}.part`, buffer);
      fs.renameSync(`${arquivo}.part`, arquivo);
      return { arquivo, mime, nome, bytes: buffer.length };
    } catch (e) {
      log.erro('falha ao baixar mídia', e.message);
      return { erro: `não consegui baixar o arquivo (${e.message})`, mime, nome };
    }
  }

  // ------------------------------------------------------------ envio

  /** Limite de envios por minuto (o WhatsApp bloqueia contas que enviam demais). */
  async #vez() {
    const agora = Date.now();
    this.envios = this.envios.filter((t) => agora - t < 60000);
    if (this.envios.length >= config.limitePorMinuto) {
      await new Promise((r) => setTimeout(r, 60000 - (agora - this.envios[0]) + 200));
      return this.#vez();
    }
    this.envios.push(Date.now());
    return undefined;
  }

  async jidDe(destino) {
    if (destino.includes('@')) return destino;
    const [r] = (await this.sock.onWhatsApp(digitos(destino))) || [];
    if (!r || !r.exists) throw new Error(`o número ${destino} não tem WhatsApp`);
    return r.jid;
  }

  async enviarTexto(destino, texto, opcoes = {}) {
    if (!this.conectado()) throw new Error('WhatsApp desconectado');
    await this.#vez();
    const jid = await this.jidDe(destino);
    // Citação reconstruída a partir da chave e do texto guardados (o objeto
    // original da mensagem não sobrevive a um reinício do contêiner).
    const extra = opcoes.citar ? { quoted: { key: opcoes.citar.chave, message: { conversation: opcoes.citar.texto || '[mídia]' } } } : {};
    await this.sock.sendMessage(jid, { text: texto }, extra);
  }

  async enviarImagem(destino, arquivo, legenda) {
    if (!this.conectado()) throw new Error('WhatsApp desconectado');
    await this.#vez();
    const jid = await this.jidDe(destino);
    await this.sock.sendMessage(jid, { image: fs.readFileSync(arquivo), caption: legenda });
  }
}

function textoCitado(ctx) {
  if (!ctx || !ctx.quotedMessage) return null;
  const q = ctx.quotedMessage;
  return q.conversation || (q.extendedTextMessage && q.extendedTextMessage.text) || (q.imageMessage && q.imageMessage.caption) || null;
}

function textoDe(tipoBruto, conteudo, corpo) {
  switch (tipoBruto) {
    case 'conversation':
      return conteudo.conversation || '';
    case 'extendedTextMessage':
      return corpo.text || '';
    case 'locationMessage':
    case 'liveLocationMessage':
      return `[localização] ${corpo.name || ''} ${corpo.address || ''} https://maps.google.com/?q=${corpo.degreesLatitude},${corpo.degreesLongitude}`.replace(/\s+/g, ' ').trim();
    case 'contactMessage':
      return `[contato] ${corpo.displayName || ''} ${corpo.vcard || ''}`.trim();
    case 'eventMessage':
      return `[evento do WhatsApp] ${corpo.name || ''}\n${corpo.description || ''}\n${corpo.location ? corpo.location.name || '' : ''}\n${corpo.startTime ? new Date(toNumber(corpo.startTime) * 1000).toISOString() : ''}`.trim();
    default:
      return corpo.caption || '';
  }
}
