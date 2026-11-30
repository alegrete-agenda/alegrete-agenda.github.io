// Cópia de trabalho do site (repositório do GitHub Pages) dentro de /data.
// Toda mudança segue o mesmo caminho: sincroniza, altera dados/eventos.json,
// roda o gerador do próprio repositório, faz commit só dos arquivos do site e
// envia. Push recusado vira rebase e nova tentativa; o que não sair fica
// marcado como pendente e o agendador tenta de novo.

import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config } from './config.js';
import { log } from './registro.js';

const exec = promisify(execFile);

function ambienteGit() {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'true' };
  // O contêiner roda com o UID do hospedeiro; a cópia em /data é dele mesmo,
  // mas o git recusaria um dono "estranho" se o UID mudar entre execuções.
  const chaves = [['safe.directory', '*']];
  if (config.githubToken) {
    // O token entra por variável de configuração do git, nunca na URL nem na
    // linha de comando (não aparece em `ps` nem no .git/config).
    const basico = Buffer.from(`x-access-token:${config.githubToken}`).toString('base64');
    chaves.push(['http.https://github.com/.extraheader', `AUTHORIZATION: basic ${basico}`]);
  }
  env.GIT_CONFIG_COUNT = String(chaves.length);
  chaves.forEach(([k, v], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = k;
    env[`GIT_CONFIG_VALUE_${i}`] = v;
  });
  return env;
}

export async function git(args, cwd = config.dirSite) {
  const identidade = ['-c', `user.name=${config.gitNome}`, '-c', `user.email=${config.gitEmail}`, '-c', 'core.quotepath=off'];
  const { stdout } = await exec('git', [...identidade, ...args], { cwd, env: ambienteGit(), timeout: 180000, maxBuffer: 32 * 1024 * 1024 });
  return stdout.trim();
}

/** Uma operação de cada vez no repositório (pedidos simultâneos não se atropelam). */
let fila = Promise.resolve();
export function emSerie(tarefa) {
  const proxima = fila.then(tarefa, tarefa);
  fila = proxima.catch(() => {});
  return proxima;
}

export class Site {
  constructor(armazem) {
    this.armazem = armazem;
    this.dir = config.dirSite;
  }

  async preparar() {
    if (!fs.existsSync(path.join(this.dir, '.git'))) {
      fs.mkdirSync(path.dirname(this.dir), { recursive: true });
      log.info(`clonando ${config.repoUrl}`);
      await git(['clone', '--branch', config.repoRamo, config.repoUrl, this.dir], path.dirname(this.dir));
    }
    await this.sincronizar();
  }

  /** Traz o que mudou no GitHub; commits locais ainda não enviados são reaplicados por cima. */
  async sincronizar() {
    try {
      await git(['fetch', '--quiet', 'origin', config.repoRamo]);
    } catch (e) {
      log.aviso('não consegui buscar o repositório (segue com a cópia local):', e.message.split('\n')[0]);
      return false;
    }
    const locais = await git(['rev-list', '--count', `origin/${config.repoRamo}..HEAD`]);
    if (Number(locais) === 0) await git(['reset', '--hard', '--quiet', `origin/${config.repoRamo}`]);
    else await git(['rebase', '--quiet', `origin/${config.repoRamo}`]);
    return true;
  }

  caminho(...partes) {
    return path.join(this.dir, ...partes);
  }

  lerSiteJson() {
    return JSON.parse(fs.readFileSync(this.caminho('dados', 'site.json'), 'utf8'));
  }

  categorias() {
    return this.lerSiteJson().categorias.map((c) => c.id);
  }

  nomeCategoria(id) {
    const c = this.lerSiteJson().categorias.find((x) => x.id === id);
    return c ? c.nome : id;
  }

  lerEventos() {
    return JSON.parse(fs.readFileSync(this.caminho('dados', 'eventos.json'), 'utf8')).eventos;
  }

  lerPrevias() {
    const arquivo = this.caminho('dados', 'previas.json');
    return fs.existsSync(arquivo) ? JSON.parse(fs.readFileSync(arquivo, 'utf8')).previas || [] : [];
  }

  #gravarPrevias(previas) {
    const destino = this.caminho('dados', 'previas.json');
    fs.writeFileSync(`${destino}.part`, `${JSON.stringify({ versao: 1, previas }, null, 2)}\n`);
    fs.renameSync(`${destino}.part`, destino);
  }

  /** Tira a prévia da lista e apaga o cartaz dela (a página some na geração seguinte). */
  #tirarPrevia(token) {
    if (!token) return;
    const previas = this.lerPrevias();
    if (previas.some((p) => p.token === token)) this.#gravarPrevias(previas.filter((p) => p.token !== token));
    for (const ext of ['.jpg', '.webp', '-640.webp']) fs.rmSync(this.caminho('img', 'eventos', `previa-${token}${ext}`), { force: true });
  }

  async #desfazer() {
    await git(['checkout', '--', '.']);
    await git(['clean', '-fdq', '--', 'img', 'eventos', 'previa', 'dados/previas.json']);
  }

  /**
   * Grava (ou troca) a prévia não listada de um pedido em previa/<token>/ e
   * publica. `converter(origem, destinoBase)` prepara o cartaz.
   */
  publicarPrevia({ token, numero, revisao, evento, cartaz, whatsapp }, converter, mensagem) {
    return emSerie(async () => {
      await this.sincronizar();
      const ev = { ...evento };
      delete ev.imagem;
      try {
        if (cartaz && fs.existsSync(cartaz)) {
          const dim = await converter(cartaz, this.caminho('img', 'eventos', `previa-${token}`));
          Object.assign(ev, { imagem: `img/eventos/previa-${token}`, imagem_largura: dim.largura, imagem_altura: dim.altura });
        }
        const previas = this.lerPrevias().filter((p) => p.token !== token);
        this.#gravarPrevias([...previas, { token, numero, revisao, whatsapp: whatsapp || null, evento: ev }]);
        const saida = await this.gerar();
        if (saida.includes(`prévia ${token}:`)) throw new Error(`o gerador não montou a prévia: ${saida.slice(0, 300)}`);
      } catch (e) {
        await this.#desfazer();
        throw e;
      }
      return this.#commitEEnviar(mensagem);
    });
  }

  /** Remove a prévia de um pedido decidido (rejeitado) e publica. */
  descartarPrevia(token, mensagem) {
    return emSerie(async () => {
      await this.sincronizar();
      this.#tirarPrevia(token);
      try {
        await this.gerar();
      } catch (e) {
        await this.#desfazer();
        throw e;
      }
      return this.#commitEEnviar(mensagem);
    });
  }

  #gravarEventos(eventos) {
    const destino = this.caminho('dados', 'eventos.json');
    const conteudo = `${JSON.stringify({ versao: 1, eventos }, null, 2)}\n`;
    fs.writeFileSync(`${destino}.part`, conteudo);
    fs.renameSync(`${destino}.part`, destino);
  }

  async gerar(dir = this.dir) {
    try {
      // A saída de erro traz as prévias que não puderam ser montadas.
      const { stdout, stderr } = await exec('node', ['ferramentas/gerar.mjs'], { cwd: dir, timeout: 120000 });
      return `${stdout}\n${stderr}`.trim();
    } catch (e) {
      throw new Error(`o gerador do site recusou os dados: ${(e.stderr || e.message).trim().slice(0, 600)}`, { cause: e });
    }
  }

  /**
   * Aplica uma mudança nos eventos e publica. `mutacao(eventos)` devolve a
   * nova lista. Em erro de geração, tudo volta ao estado anterior.
   */
  alterarEventos(mutacao, mensagem, { tirarPrevia = null } = {}) {
    return emSerie(async () => {
      await this.sincronizar();
      const antes = this.lerEventos();
      const depois = await mutacao(structuredClone(antes));
      this.#gravarEventos(depois);
      // Pedido aprovado: a prévia sai no mesmo commit em que o evento entra.
      this.#tirarPrevia(tirarPrevia);
      try {
        await this.gerar();
      } catch (e) {
        await this.#desfazer();
        throw e;
      }
      return this.#commitEEnviar(mensagem);
    });
  }

  async #commitEEnviar(mensagem) {
    await git(['add', '-A', '--', '.']);
    const mudou = await git(['status', '--porcelain']);
    if (!mudou) return { commit: null, enviado: false };
    await git(['commit', '--quiet', '-m', mensagem]);
    const commit = await git(['rev-parse', '--short', 'HEAD']);
    const enviado = await this.enviar();
    return { commit, enviado };
  }

  /** Envia ao GitHub (só no modo real). Push recusado: rebase e nova tentativa. */
  async enviar() {
    if (config.modo !== 'real') {
      this.armazem.dados.pendentesPush = false;
      this.armazem.salvar();
      return false;
    }
    for (let tentativa = 1; tentativa <= 3; tentativa += 1) {
      try {
        await git(['push', '--quiet', 'origin', `HEAD:${config.repoRamo}`]);
        this.armazem.dados.pendentesPush = false;
        this.armazem.dados.ultimoPush = new Date().toISOString();
        this.armazem.salvar();
        return true;
      } catch (e) {
        log.aviso(`push recusado (tentativa ${tentativa}):`, e.message.split('\n')[0]);
        try {
          await git(['pull', '--rebase', '--quiet', 'origin', config.repoRamo]);
          await this.gerar();
          await git(['add', '-A', '--', '.']);
          if (await git(['status', '--porcelain'])) await git(['commit', '--quiet', '-m', 'Atualiza páginas geradas']);
        } catch (e2) {
          log.aviso('rebase falhou:', e2.message.split('\n')[0]);
        }
      }
    }
    this.armazem.dados.pendentesPush = true;
    this.armazem.salvar();
    return false;
  }

  /** Regera o site (muda "hoje", move eventos para Anteriores) e publica se algo mudou. */
  regenerar(mensagem = 'Atualização diária da agenda') {
    return emSerie(async () => {
      await this.sincronizar();
      await this.gerar();
      const r = await this.#commitEEnviar(mensagem);
      if (!r.commit && this.armazem.dados.pendentesPush) r.enviado = await this.enviar();
      this.armazem.dados.ultimaGeracao = new Date().toISOString();
      this.armazem.salvar();
      return r;
    });
  }

  /** Confere que o token consegue escrever no repositório (sem alterar nada). */
  async conferirEscrita() {
    if (!config.githubToken) return { ok: false, motivo: 'sem token do GitHub (./run_docker.sh token github)' };
    try {
      await git(['push', '--dry-run', '--quiet', 'origin', `HEAD:${config.repoRamo}`]);
      return { ok: true };
    } catch (e) {
      return { ok: false, motivo: e.message.split('\n').slice(-2).join(' ').slice(0, 300) };
    }
  }

  // ------------------------------------------------------------ modificações do site (Claude edita uma cópia)

  async novaCopia(numero) {
    const dir = path.join(config.dirModificacoes, String(numero));
    await emSerie(async () => {
      await this.sincronizar();
      fs.rmSync(dir, { recursive: true, force: true });
      try {
        await git(['worktree', 'prune']);
      } catch {
        // Nada a limpar.
      }
      fs.mkdirSync(config.dirModificacoes, { recursive: true });
      await git(['worktree', 'add', '--detach', '--quiet', dir, 'HEAD']);
    });
    return dir;
  }

  /** Gera a cópia, roda os testes do gerador e devolve o resumo das mudanças. */
  async conferirCopia(dir) {
    await git(['add', '-A', '--', '.'], dir);
    const fontes = await git(['diff', '--cached', '--stat', '--', '.', ':(exclude)index.html', ':(exclude)eventos', ':(exclude)anteriores', ':(exclude)divulgue'], dir);
    await this.gerar(dir);
    await exec('node', ['--test', 'ferramentas/testes/*.test.mjs'], { cwd: dir, timeout: 180000 }).catch((e) => {
      throw new Error(`os testes do site falharam depois da mudança: ${(e.stdout || e.message).slice(-600)}`);
    });
    await git(['add', '-A', '--', '.'], dir);
    const tudo = await git(['diff', '--cached', '--shortstat'], dir);
    const patch = await git(['diff', '--cached'], dir);
    return { fontes, tudo, patch };
  }

  aplicarCopia(dir, mensagem) {
    return emSerie(async () => {
      await git(['add', '-A', '--', '.'], dir);
      await git(['commit', '--quiet', '-m', mensagem], dir);
      const sha = await git(['rev-parse', 'HEAD'], dir);
      await this.sincronizar();
      await git(['cherry-pick', sha]);
      await this.gerar();
      const r = await this.#commitEEnviarDepoisDeCherryPick();
      await this.descartarCopia(dir);
      return r;
    });
  }

  async #commitEEnviarDepoisDeCherryPick() {
    await git(['add', '-A', '--', '.']);
    if (await git(['status', '--porcelain'])) await git(['commit', '--quiet', '-m', 'Atualiza páginas geradas']);
    const commit = await git(['rev-parse', '--short', 'HEAD']);
    return { commit, enviado: await this.enviar() };
  }

  async descartarCopia(dir) {
    try {
      await git(['worktree', 'remove', '--force', dir]);
    } catch {
      fs.rmSync(dir, { recursive: true, force: true });
      await git(['worktree', 'prune']).catch(() => {});
    }
  }
}
