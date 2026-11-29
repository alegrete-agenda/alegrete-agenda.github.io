// Preparação das mensagens para o Claude: tudo vira arquivo que ele consegue
// ler (texto, imagem ou PDF). Áudio e vídeo são transcritos localmente pelo
// whisper.cpp, sem serviço externo; vídeo e PDF também geram imagens
// candidatas a cartaz.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config } from './config.js';
import { log } from './registro.js';
import { baixarPublico } from './seguranca.js';

const exec = promisify(execFile);
const LIMITE_PROCESSO = 15 * 60 * 1000;

async function rodar(cmd, args, opcoes = {}) {
  return exec(cmd, args, { timeout: LIMITE_PROCESSO, maxBuffer: 64 * 1024 * 1024, killSignal: 'SIGKILL', ...opcoes });
}

async function duracao(arquivo) {
  try {
    const { stdout } = await rodar('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', arquivo]);
    return Number.parseFloat(stdout) || 0;
  } catch {
    return 0;
  }
}

/** Transcrição em português com o whisper.cpp (modelo baixado na imagem). */
export async function transcrever(arquivo, pasta) {
  if (!fs.existsSync(config.whisperBinario) || !fs.existsSync(config.whisperModelo)) {
    return { erro: 'transcrição indisponível (whisper não instalado na imagem)' };
  }
  const wav = path.join(pasta, `${path.basename(arquivo)}.wav`);
  try {
    await rodar('ffmpeg', ['-nostdin', '-y', '-loglevel', 'error', '-i', arquivo, '-vn', '-ac', '1', '-ar', '16000', '-t', '1200', wav]);
    const base = wav.replace(/\.wav$/, '');
    const fios = String(Math.max(1, Math.min(8, os.cpus().length)));
    await rodar(config.whisperBinario, ['-m', config.whisperModelo, '-f', wav, '-l', 'pt', '-nt', '-t', fios, '-otxt', '-of', base]);
    const texto = fs.readFileSync(`${base}.txt`, 'utf8').replace(/\s+/g, ' ').trim();
    return { texto };
  } catch (e) {
    log.erro('falha na transcrição', e.message);
    return { erro: 'não consegui transcrever o áudio' };
  } finally {
    fs.rmSync(wav, { force: true });
  }
}

async function quadrosDoVideo(arquivo, pasta, prefixo) {
  const total = await duracao(arquivo);
  const pontos = total > 3 ? [0.15, 0.5, 0.85].map((f) => (total * f).toFixed(2)) : ['0'];
  const quadros = [];
  for (const [i, t] of pontos.entries()) {
    const destino = path.join(pasta, `${prefixo}-quadro${i + 1}.jpg`);
    try {
      await rodar('ffmpeg', ['-nostdin', '-y', '-loglevel', 'error', '-ss', t, '-i', arquivo, '-frames:v', '1', '-vf', 'scale=1280:-2', '-q:v', '3', destino]);
      if (fs.existsSync(destino)) quadros.push(destino);
    } catch {
      // Quadro ilegível: segue com os outros.
    }
  }
  return quadros;
}

async function primeiraPaginaPdf(arquivo, pasta, prefixo) {
  const base = path.join(pasta, `${prefixo}-pagina1`);
  try {
    await rodar('pdftoppm', ['-jpeg', '-r', '110', '-f', '1', '-l', '1', '-singlefile', arquivo, base]);
    return fs.existsSync(`${base}.jpg`) ? `${base}.jpg` : null;
  } catch {
    return null;
  }
}

/** Texto de documentos do Office e OpenDocument (são ZIPs com XML dentro). */
async function textoDeOffice(arquivo) {
  const ext = path.extname(arquivo).toLowerCase();
  const partes = { '.docx': ['word/document.xml'], '.odt': ['content.xml'], '.pptx': ['ppt/slides/*.xml'], '.xlsx': ['xl/sharedStrings.xml'] }[ext];
  if (!partes) return null;
  try {
    const { stdout } = await rodar('unzip', ['-p', arquivo, ...partes]);
    return stdout
      .replace(/<\/(w:p|text:p|a:p|si)>/g, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .slice(0, 30000);
  } catch {
    return null;
  }
}

/**
 * Copia os anexos de um pacote de mensagens para a pasta de trabalho do Claude
 * e devolve a descrição de cada um (o que o Claude deve ler) e as imagens
 * candidatas a cartaz, na ordem em que aparecem.
 */
export async function prepararAnexos(mensagens, pasta) {
  fs.mkdirSync(pasta, { recursive: true });
  const itens = [];
  const candidatas = [];
  let n = 0;
  for (const msg of mensagens) {
    if (!msg.anexo) continue;
    n += 1;
    const item = await prepararUm(msg, pasta, `anexo${n}`, candidatas);
    itens.push(item);
  }
  const links = [...new Set(mensagens.flatMap((m) => String(m.texto || '').match(/https?:\/\/[^\s<>"')\]]+/gi) || []))].slice(0, MAX_LINKS);
  for (const [i, link] of links.entries()) itens.push(await prepararLink(link, pasta, `link${i + 1}`, candidatas));
  return { itens, candidatas };
}

// ------------------------------------------------------------------ links

const MAX_LINKS = 3;

function decodificar(texto) {
  return texto
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

function meta(html, nome) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${nome}["'][^>]*content=["']([^"']*)["']`, 'i');
  const m = re.exec(html) || new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${nome}["']`, 'i').exec(html);
  return m ? decodificar(m[1]).trim() : '';
}

/** Texto legível de uma página: título, descrição e corpo sem scripts nem estilos. */
export function textoDeHtml(html) {
  const titulo = meta(html, 'og:title') || decodificar((/<title[^>]*>([^<]*)<\/title>/i.exec(html) || [])[1] || '').trim();
  const descricao = meta(html, 'og:description') || meta(html, 'description');
  const corpo = decodificar(
    html
      .replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<\/(p|div|h[1-6]|li|br|tr|section|article)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim()
    .slice(0, 20000);
  return { titulo, descricao, corpo, imagem: meta(html, 'og:image') };
}

/**
 * Baixa um link (só endereços públicos) e o transforma em arquivo para o
 * Claude ler: texto da página, PDF ou imagem. O Claude não tem acesso à rede.
 */
async function prepararLink(link, pasta, prefixo, candidatas) {
  const rotulo = `${prefixo} (${link.slice(0, 120)})`;
  try {
    const r = await baixarPublico(link);
    if (r.tipo === 'application/pdf') {
      fs.writeFileSync(path.join(pasta, `${prefixo}.pdf`), r.corpo);
      return { rotulo, linhas: [`PDF do link: leia o arquivo ${prefixo}.pdf`] };
    }
    if (/^image\/(jpeg|png|webp)$/.test(r.tipo)) {
      const arquivo = path.join(pasta, `${prefixo}.${r.tipo.split('/')[1].replace('jpeg', 'jpg')}`);
      fs.writeFileSync(arquivo, r.corpo);
      candidatas.push({ arquivo, origem: path.basename(arquivo) });
      return { rotulo, linhas: [`imagem do link: leia o arquivo ${path.basename(arquivo)}`] };
    }
    if (!/html|text\/plain/.test(r.tipo)) return { rotulo, linhas: [`o link devolveu um formato não suportado (${r.tipo || 'desconhecido'})`] };
    const t = textoDeHtml(r.corpo.toString('utf8'));
    fs.writeFileSync(path.join(pasta, `${prefixo}.txt`), `Endereço: ${r.url}\nTítulo: ${t.titulo}\nDescrição: ${t.descricao}\n\n${t.corpo}\n`);
    const linhas = [`página do link convertida em texto: leia o arquivo ${prefixo}.txt`];
    if (t.imagem) {
      const capa = await baixarCapa(new URL(t.imagem, r.url).toString(), pasta, prefixo);
      if (capa) {
        candidatas.push({ arquivo: capa, origem: path.basename(capa) });
        linhas.push(`imagem de capa da página: ${path.basename(capa)}`);
      }
    }
    return { rotulo, linhas };
  } catch (e) {
    return { rotulo, linhas: [`não consegui abrir o link (${e.message}); considere só o endereço`] };
  }
}

async function baixarCapa(endereco, pasta, prefixo) {
  try {
    const r = await baixarPublico(endereco);
    if (!/^image\/(jpeg|png|webp)$/.test(r.tipo)) return null;
    const arquivo = path.join(pasta, `${prefixo}-capa.${r.tipo.split('/')[1].replace('jpeg', 'jpg')}`);
    fs.writeFileSync(arquivo, r.corpo);
    return arquivo;
  } catch {
    return null;
  }
}

async function prepararUm(msg, pasta, prefixo, candidatas) {
  const a = msg.anexo;
  const rotulo = `${prefixo} (${msg.tipo}${a.nome ? `: ${a.nome}` : ''})`;
  if (a.erro || !a.arquivo || !fs.existsSync(a.arquivo)) return { rotulo, linhas: [`não disponível: ${a.erro || 'arquivo ausente'}`] };
  const ext = path.extname(a.arquivo).toLowerCase();
  const local = path.join(pasta, `${prefixo}${ext}`);
  fs.copyFileSync(a.arquivo, local);
  const rel = path.basename(local);
  if (msg.tipo === 'imagem') {
    candidatas.push({ arquivo: local, origem: rel });
    return { rotulo, linhas: [`imagem: leia o arquivo ${rel}`] };
  }
  if (msg.tipo === 'audio') {
    const t = await transcrever(local, pasta);
    return { rotulo, linhas: [t.texto ? `transcrição do áudio: "${t.texto}"` : t.erro] };
  }
  if (msg.tipo === 'video') {
    const t = await transcrever(local, pasta);
    const quadros = await quadrosDoVideo(local, pasta, prefixo);
    for (const q of quadros) candidatas.push({ arquivo: q, origem: path.basename(q) });
    return {
      rotulo,
      linhas: [t.texto ? `transcrição do áudio do vídeo: "${t.texto}"` : t.erro, `quadros do vídeo (imagens): ${quadros.map((q) => path.basename(q)).join(', ') || 'nenhum'}`],
    };
  }
  return prepararDocumento(local, rel, ext, rotulo, pasta, prefixo, candidatas);
}

async function prepararDocumento(local, rel, ext, rotulo, pasta, prefixo, candidatas) {
  if (ext === '.pdf') {
    const pagina = await primeiraPaginaPdf(local, pasta, prefixo);
    if (pagina) candidatas.push({ arquivo: pagina, origem: path.basename(pagina) });
    return { rotulo, linhas: [`PDF: leia o arquivo ${rel}${pagina ? ` (a primeira página também está em ${path.basename(pagina)})` : ''}`] };
  }
  if (['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) {
    candidatas.push({ arquivo: local, origem: rel });
    return { rotulo, linhas: [`imagem enviada como documento: leia o arquivo ${rel}`] };
  }
  if (['.txt', '.ics', '.csv', '.md', '.html'].includes(ext)) return { rotulo, linhas: [`texto: leia o arquivo ${rel}`] };
  const texto = await textoDeOffice(local);
  if (texto) {
    const txt = path.join(pasta, `${prefixo}.txt`);
    fs.writeFileSync(txt, texto);
    return { rotulo, linhas: [`documento convertido em texto: leia o arquivo ${path.basename(txt)}`] };
  }
  return { rotulo, linhas: [`formato ${ext || 'desconhecido'} não suportado; considere só o nome do arquivo`] };
}

// ------------------------------------------------------------------ cartaz

async function dimensoes(arquivo) {
  const { stdout } = await rodar('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', arquivo]);
  const [largura, altura] = stdout.trim().split('x').map(Number);
  return { largura, altura };
}

/**
 * Converte a imagem escolhida para o site: JPEG (navegadores antigos) e WebP
 * em 1200 px e 640 px no maior lado. Grava como .part e renomeia no fim.
 */
export async function converterCartaz(origem, destinoBase) {
  fs.mkdirSync(path.dirname(destinoBase), { recursive: true });
  const escala = (lado) => `scale='if(gt(iw,ih),min(${lado},iw),-2)':'if(gt(iw,ih),-2,min(${lado},ih))'`;
  const saidas = [
    [`${destinoBase}.jpg`, ['-vf', escala(1200), '-q:v', '4'], 'mjpeg'],
    [`${destinoBase}.webp`, ['-vf', escala(1200), '-quality', '80'], 'webp'],
    [`${destinoBase}-640.webp`, ['-vf', escala(640), '-quality', '78'], 'webp'],
  ];
  for (const [destino, filtros, formato] of saidas) {
    const parcial = `${destino}.part`;
    await rodar('ffmpeg', ['-nostdin', '-y', '-loglevel', 'error', '-i', origem, '-frames:v', '1', ...filtros, '-f', formato, parcial]);
    fs.renameSync(parcial, destino);
  }
  return dimensoes(`${destinoBase}.jpg`);
}
