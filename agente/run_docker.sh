#!/usr/bin/env bash
#
# run_docker.sh: sobe e administra o agente da Agenda Alegrete usando apenas
# `docker` (sem docker compose). Sem comando, só mostra a ajuda.
#
# O agente é auto-contido: WhatsApp próprio (Baileys), Claude Code e
# transcrição (whisper.cpp) dentro do mesmo container, sem depender de outro
# serviço ou agente desta máquina. A imagem é construída com a raiz do
# repositório como contexto (o agente usa ferramentas/ do próprio site).
#
# Baseado no modelo da skill run-docker-padrao (~/.claude/skills/run-docker-padrao).
#
set -euo pipefail

# Diretório de onde o script foi chamado: um --env-file relativo é resolvido a
# partir dele, antes de o script mudar para a pasta do agente.
DIR_CHAMADA="$(pwd)"
# Trabalha sempre a partir da pasta do agente (onde este script está).
cd "$(dirname "$0")"

# --- Configuração (tudo sobrescrevível por variável de ambiente) -------------
NOME_APP="Agenda Alegrete: agente de WhatsApp"
IMAGE="${IMAGE:-agenda-alegrete-agente:latest}"
CONTAINER="${CONTAINER:-agenda-alegrete-agente}"
PORT="${PORT:-8098}"
PORTA_APP="8080"                      # porta em que a app escuta dentro do container
# A app não tem login: por padrão só aceita conexões desta máquina.
BIND_ADDR="${BIND_ADDR:-127.0.0.1}"
ENV_FILE="${ENV_FILE:-./.env}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-90}"   # segundos aguardando a app responder
MIN_HOST_FREE_GB="${MIN_HOST_FREE_GB:-10}"
MIN_VM_FREE_GB="${MIN_VM_FREE_GB:-5}"
LOG_LINHAS="${LOG_LINHAS:-200}"
ROTA_SAUDE="/healthz"                 # vida (usada também pelo HEALTHCHECK da imagem)
ROTA_STATUS="/status"                 # estado em JSON, sem credenciais nem telefones
# Variáveis obrigatórias do .env e valores de exemplo que não podem ficar.
VARS_OBRIGATORIAS=(ALEGRETE_WHATSAPP_NUMERO ALEGRETE_REPO_URL)
VALORES_EXEMPLO=(5555999999999)
# Comandos dentro da imagem/container.
CMD_TESTES=(node --test "testes/*.test.js")
CMD_AUTOTESTE=(node src/autoteste.js)
# Execução completa disparada pelo "simular" logo após subir: regera o site na
# cópia local (no modo teste nada vai ao GitHub) para conferir na prévia.
CMD_EXECUTAR_AGORA=(sh -c 'cd /data/site && node ferramentas/gerar.mjs')
# Variável do .env com o modo: "teste" (nada sai: nem push ao GitHub, nem
# mensagens a quem não é operador) ou "real". "simular" grava teste e
# "producao" grava real; "up" e "rebuild" usam o que estiver gravado.
VAR_MODO="${VAR_MODO:-ALEGRETE_MODO}"
MODO_TESTE="teste"
MODO_REAL="real"
# Itens avulsos do .env (configurar VARIÁVEL): VARIÁVEL|tipo|descrição.
# Os passos do "configurar" (WhatsApp, grupos, operadores, Claude, GitHub,
# modo) perguntam o essencial; estes ficam para ajustes finos.
CONFIG_ITENS=(
  "ALEGRETE_WHATSAPP_NUMERO|telefone|número do WhatsApp do agente, com 55 e DDD (ex.: 5555999991234)"
  "ALEGRETE_REPO_URL|url|repositório do site no GitHub (https://github.com/...git)"
  "ALEGRETE_REPO_RAMO|texto|ramo publicado pelo GitHub Pages (padrão main)"
  "ALEGRETE_SITE_URL|url|endereço público do site"
  "ALEGRETE_GIT_NOME|texto|nome que assina os commits de publicação"
  "ALEGRETE_GIT_EMAIL|email|e-mail que assina os commits de publicação"
  "ALEGRETE_CLAUDE_MODELO|texto|modelo do Claude (padrão claude-opus-5-5)"
  "ALEGRETE_CLAUDE_ESFORCO|texto|esforço do Claude: low, medium, high (padrão medium)"
  "ALEGRETE_JANELA_SEGUNDOS|numero|segundos de espera para juntar mensagens seguidas da mesma pessoa (padrão 90)"
  "ALEGRETE_LEMBRETE_HORAS|numero|horas até lembrar os operadores de um pedido parado (padrão 12)"
  "ALEGRETE_PRAZO_AUTOR_HORAS|numero|horas que quem enviou tem para completar um pedido (padrão 24)"
  "ALEGRETE_ACEITAR_PRIVADO|texto|aceitar pedidos em conversa direta de qualquer pessoa: sim ou nao (padrão nao)"
  # Setup (config/setup.json): grupos e operadores, com assistente próprio
  # nos passos "configurar grupos" e "configurar operadores".
  "@setup|setup|grupos de WhatsApp e operadores (config/setup.json)"
)
# O container roda com o usuário do host: os arquivos em data/ ficam dele.
USUARIO_HOST="$(id -u):$(id -g)"

# --- Segredos (arquivos em secrets/, montados só leitura) ----------------------
# Nome|arquivo|destino no container|variável que aponta para ele|como obter.
SEGREDOS=(
  "claude|secrets/claude_token|/run/secrets/claude_token|ALEGRETE_CLAUDE_TOKEN_ARQUIVO|o mais simples é '$0 claude-local' (usa o login do Claude Code desta máquina); ou rode 'claude setup-token' ou crie uma chave em console.anthropic.com (sk-ant-api...)"
  "github|secrets/github_token|/run/secrets/github_token|ALEGRETE_GITHUB_TOKEN_ARQUIVO|crie um token fine-grained em github.com/settings/personal-access-tokens com Contents: Read and write só no repositório do site"
)
# Sem agentes externos: o projeto é auto-contido (WhatsApp próprio, Claude e
# transcrição no mesmo container). Lista vazia declarada de propósito.
# shellcheck disable=SC2034
AGENTES=()

usage() {
  cat <<EOF
${NOME_APP}

Uso: $0 [opções] <comando>

Sem comando, o script só mostra esta ajuda e não faz nada.

Comandos:
  up            verifica o ambiente, constrói a imagem, roda os testes, sobe o
                container em segundo plano (reinício automático) e espera a app
                responder (mantém o modo gravado no .env; sem ele, teste)
  rebuild       como o "up", mas reconstrói do zero (--pull --no-cache)
  down          para e remove o container (os dados em data/ são mantidos)
  restart       recria o container com a imagem atual e o .env atual, sem build
  start         apelido de "restart" (liga sem build, sempre recriando)
  stop          apelido de "down"
  logs [N]      acompanha os logs a partir das N últimas linhas (padrão ${LOG_LINHAS});
                Ctrl+C sai sem parar a app
  status        estado do container, saúde, porta e a situação da app
  check         testa a rota ${ROTA_SAUDE}
  ambiente      só verifica Docker, espaço em disco e o .env (não constrói nada)
  testes        reconstrói a imagem e roda a suíte de testes dentro dela
  autoteste     diagnóstico de dentro do container, sem efeitos colaterais
  testar-tudo   testa tudo, com placar OK/FALHA/PULO no fim
  publicar-agora
                regera o site e envia ao GitHub já (sem esperar a rotina diária)
  rodar-agora   executa já a tarefa completa (a mesma do publicar-agora), no modo
                do .env, subindo o agente antes se estiver parado (apelidos: agora, run-now)
  previa        mostra o endereço da prévia local do site
  whatsapp parear
                sobe o agente e segue o log com o código de pareamento
                (WhatsApp > Dispositivos conectados > Conectar dispositivo)
  whatsapp estado
                mostra a situação da conexão com o WhatsApp
  pessoas       lista os operadores, numerados, com a situação de cada um
  ativar QUEM   reativa um operador (QUEM: número da lista, parte do nome ou telefone)
  inativar QUEM inativa um operador sem apagar o cadastro
  claude-local  usa o login do Claude Code desta máquina, sem token novo: copia o
                token de acesso, testa e instala a renovação no cron
  claude-local estado
                mostra se está ligado e por quanto tempo o token atual vale
  claude-local sincronizar
                renova e copia já (é o que o cron roda a cada 2 min)
  claude-local desligar
                tira a renovação do cron (para voltar a um token próprio)
  token claude  grava uma credencial própria do Claude em secrets/ (lida sem eco e testada)
  token github  grava o token do GitHub em secrets/ (lido sem eco e conferido)

Configuração:
  configurar    passo a passo (também "config"): Claude, GitHub, WhatsApp,
                grupos, operadores e modo, nessa ordem
  configurar whatsapp    número do agente e pareamento
  configurar grupos      escolhe, pelo número, o grupo de publicação da Agenda
  configurar operadores  inclui, ativa, inativa e remove operadores
  configurar claude      credencial do Claude: o login desta máquina (claude-local) ou um token
  configurar github      repositório, token e conferência da permissão de envio
  configurar modo        teste ou real
  configurar mostrar     mostra toda a configuração, sem segredos
  configurar VARIÁVEL    ajusta um item avulso do .env:
$(for _it in "${CONFIG_ITENS[@]}"; do [ "${_it#@}" = "${_it}" ] && printf '                           %s\n' "${_it%%|*}"; done)

Modos:
  testar        o mesmo que "testar-tudo"
  simular       grava ${VAR_MODO}=${MODO_TESTE}, sobe e regera a prévia: nada vai ao GitHub e
                as mensagens para o grupo vão só aos operadores, marcadas como teste
  producao      grava ${VAR_MODO}=${MODO_REAL}, confere a permissão no GitHub e sobe
                publicando de verdade; pede que se digite "producao"

Opções:
  -p, --port PORTA      porta publicada no host (padrão ${PORT}; também PORT)
      --bind ENDERECO   endereço publicado (padrão 127.0.0.1; também BIND_ADDR)
      --env-file ARQ    arquivo de configuração (padrão ./.env)
  -f, --primeiro-plano  no "up"/"rebuild"/"restart": segue os logs e para o
                        container com Ctrl+C
      --skip-tests      no "up"/"rebuild": pula a suíte de testes (não recomendado)
      --prune-cache     no "up", "rebuild" e "testes": limpa o cache de build antes
  -h, --help            mostra esta ajuda

Variáveis: PORT, BIND_ADDR (0.0.0.0 expõe na rede, e a app NÃO tem login!),
CONTAINER (padrão ${CONTAINER}), IMAGE, ENV_FILE, HEALTH_TIMEOUT (padrão 90 s),
MIN_HOST_FREE_GB (padrão 10) e MIN_VM_FREE_GB (padrão 5).
EOF
}

info() { echo ">> $*"; }
aviso() { echo "Aviso: $*" >&2; }
erro() { echo "Erro: $*" >&2; exit 1; }

# Campos de uma linha de SEGREDOS (separados por "|").
segredo_campos() { IFS='|' read -r SG_NOME SG_ARQ SG_DESTINO SG_VAR SG_COMO <<<"$1"; }

# --- Parse de argumentos ----------------------------------------------------
CMD=""
ARG_CMD=""
PRIMEIRO_PLANO=""
SKIP_TESTS=""
PRUNE_CACHE=""

definir_cmd() {
  [ -z "${CMD}" ] || erro "informe um único comando (recebi '${CMD}' e '$1')."
  CMD="$1"
}

while [ $# -gt 0 ]; do
  case "$1" in
    up|rebuild|down|restart|status|check|ambiente|testes|autoteste|testar-tudo|publicar-agora|previa|pessoas)
      definir_cmd "$1" ;;
    logs)
      definir_cmd "$1"
      if [[ "${2:-}" =~ ^[0-9]+$ ]]; then LOG_LINHAS="$2"; shift; fi ;;
    testar) definir_cmd testar-tudo ;;
    rodar-agora|agora|run-now) definir_cmd rodar-agora ;;
    # start/stop são apelidos: o restart recria o container (nunca
    # "docker start", que religaria com a configuração antiga) e o down remove.
    start) definir_cmd restart ;;
    stop) definir_cmd down ;;
    simular|producao) definir_cmd "$1" ;;
    configurar|config)
      definir_cmd configurar
      case "${2:-}" in
        mostrar|whatsapp|grupos|operadores|pessoas|claude|github|modo|[A-Z]*) ARG_CMD="$2"; shift ;;
        ""|-*) ;;
        *) echo "Passo desconhecido para $1: $2 (use whatsapp, grupos, operadores, claude, github, modo, mostrar ou o nome de uma variável; veja $0 --help)." >&2; exit 2 ;;
      esac ;;
    whatsapp)
      definir_cmd whatsapp
      case "${2:-}" in
        parear|estado) ARG_CMD="$2"; shift ;;
        *) echo "Use: $0 whatsapp parear | $0 whatsapp estado (veja $0 --help)." >&2; exit 2 ;;
      esac ;;
    ativar|inativar)
      definir_cmd "$1"
      [ $# -ge 2 ] || erro "$1 exige QUEM (número da lista, parte do nome ou telefone; veja $0 pessoas)."
      ARG_CMD="$2"; shift ;;
    claude-local)
      definir_cmd claude-local
      case "${2:-}" in
        sincronizar|estado|desligar) ARG_CMD="$2"; shift ;;
        ""|-*) ;;
        *) echo "Use: $0 claude-local [estado|sincronizar|desligar] (veja $0 --help)." >&2; exit 2 ;;
      esac ;;
    token)
      definir_cmd "$1"
      [ $# -ge 2 ] || erro "token exige o nome: claude ou github."
      ARG_CMD="$2"; shift ;;
    -p|--port)
      [ $# -ge 2 ] || erro "$1 exige um número de porta."
      PORT="$2"; shift ;;
    --bind)
      [ $# -ge 2 ] || erro "$1 exige um endereço."
      BIND_ADDR="$2"; shift ;;
    --env-file)
      [ $# -ge 2 ] || erro "$1 exige o caminho do arquivo."
      case "$2" in
        /*) ENV_FILE="$2" ;;
        *) ENV_FILE="${DIR_CHAMADA}/$2" ;;
      esac
      shift ;;
    -f|--primeiro-plano) PRIMEIRO_PLANO=1 ;;
    --skip-tests) SKIP_TESTS=1 ;;
    --prune-cache) PRUNE_CACHE=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Argumento desconhecido: $1 (veja $0 --help)" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

if [ -z "${CMD}" ]; then
  usage
  exit 0
fi

[[ "${PORT}" =~ ^[0-9]+$ ]] || erro "porta inválida: '${PORT}'."
URL="http://localhost:${PORT}"

# --- Docker, Colima e disco -------------------------------------------------
# Espaço livre, em GB inteiros, do sistema de arquivos que contém $1.
# `df -k` é POSIX; a 4ª coluna é o disponível em KB (macOS e Linux).
livre_gb() {
  df -Pk "$1" 2>/dev/null | awk 'NR==2 {print int($4 / 1048576)}'
}

# Perfil do Colima por trás do contexto docker ativo ("colima" ou
# "colima-<perfil>"); vazio se o daemon não for do Colima (Docker nativo).
perfil_colima() {
  local ctx
  ctx="$(docker context show 2>/dev/null || true)"
  case "${ctx}" in
    colima) echo "default" ;;
    colima-*) echo "${ctx#colima-}" ;;
    *) echo "" ;;
  esac
}

# Orientação quando o Docker falha com erro de disco. Recebe o texto do erro.
explica_erro_disco() {
  local msg="$1"
  if grep -qiE 'no space left on device' <<<"${msg}"; then
    echo "Causa provável: disco cheio (no host ou dentro da VM do Docker)." >&2
  elif grep -qiE 'input/output error' <<<"${msg}"; then
    echo "Causa provável: 'input/output error' no armazenamento do Docker." >&2
    echo "No Colima isso quase sempre significa que o disco do host encheu e a VM" >&2
    echo "não conseguiu gravar; algum blob pode ter ficado corrompido." >&2
  else
    return 0
  fi
  cat >&2 <<DICA

Como resolver, nesta ordem:
  1. Libere espaço no host (mínimo de ${MIN_HOST_FREE_GB} GB livres; veja 'df -h ~').
  2. Com Colima: colima restart
  3. docker system prune -a      # remove imagens e cache não usados
  4. Rode este script de novo.
Se o passo 3 ainda der 'input/output error', o armazenamento da VM está
danificado: 'colima delete && colima start' recria a VM (APAGA todas as
imagens, containers e volumes do Colima).
DICA
}

# Pré-requisitos e daemon Docker acessível (inicia o Colima se necessário).
garantir_docker() {
  command -v docker >/dev/null 2>&1 || erro "'docker' não encontrado no PATH."
  command -v curl >/dev/null 2>&1 || erro "'curl' não encontrado no PATH (usado no health check)."
  docker info >/dev/null 2>&1 && return 0
  if command -v colima >/dev/null 2>&1; then
    if ! colima status >/dev/null 2>&1; then
      info "Daemon Docker parado; iniciando o Colima..."
      colima start
    fi
    # O Colima pode estar de pé com outro contexto ativo no cliente docker.
    if ! docker info >/dev/null 2>&1 && docker context inspect colima >/dev/null 2>&1; then
      info "Ativando o contexto docker 'colima'..."
      docker context use colima >/dev/null
    fi
  fi
  docker info >/dev/null 2>&1 \
    || erro "o daemon Docker não está acessível (inicie o Docker, o Colima ou o Docker Desktop)."
}

# Espaço em disco (host e VM do Colima) e integridade do armazenamento.
# No Colima, o disco da VM é um arquivo esparso em ~/.colima que cresce
# conforme a VM grava; com o host cheio, a VM recebe 'input/output error' em
# vez de 'no space left on device'.
checar_disco() {
  local perfil alvo_host host_gb vm_gb saida_df
  perfil="$(perfil_colima)"
  alvo_host="$(pwd)"
  [ -n "${perfil}" ] && [ -d "${HOME}/.colima" ] && alvo_host="${HOME}/.colima"
  host_gb="$(livre_gb "${alvo_host}")"
  if [ -n "${host_gb}" ]; then
    if [ "${host_gb}" -lt "${MIN_HOST_FREE_GB}" ]; then
      df -h "${alvo_host}" >&2 || true
      explica_erro_disco "no space left on device"
      erro "apenas ${host_gb} GB livres no host (mínimo ${MIN_HOST_FREE_GB} GB)."
    fi
    info "Host: ${host_gb} GB livres."
  else
    aviso "não foi possível medir o espaço livre do host."
  fi

  if [ -n "${perfil}" ] && command -v colima >/dev/null 2>&1; then
    vm_gb="$(colima ssh -p "${perfil}" -- df -Pk /var/lib/docker 2>/dev/null \
      | awk 'NR==2 {print int($4 / 1048576)}' || true)"
    if [ -n "${vm_gb}" ]; then
      if [ "${vm_gb}" -lt "${MIN_VM_FREE_GB}" ]; then
        cat >&2 <<DICA
Disco da VM do Colima quase cheio (${vm_gb} GB livres, mínimo ${MIN_VM_FREE_GB} GB).
Opções: 'docker system prune -a' ou rode de novo com --prune-cache;
para aumentar o disco: 'colima stop && colima start --disk <GB>'.
DICA
        erro "pouco espaço dentro da VM do Colima."
      fi
      info "VM do Colima ('${perfil}'): ${vm_gb} GB livres em /var/lib/docker."
    else
      aviso "não foi possível medir o disco da VM do Colima (colima ssh falhou)."
    fi
  fi

  # Listar o uso de disco obriga o daemon a ler os metadados do containerd;
  # blobs corrompidos aparecem aqui antes do build.
  if ! saida_df="$(docker system df 2>&1)"; then
    echo "${saida_df}" >&2
    explica_erro_disco "${saida_df}"
    erro "o armazenamento do Docker está com problemas ('docker system df' falhou)."
  fi
  info "Armazenamento do Docker íntegro."
}

# BuildKit: o builder legado está obsoleto. Sem o plugin buildx o build ainda
# funciona, mas com aviso de depreciação.
checar_buildkit() {
  if docker buildx version >/dev/null 2>&1; then
    export DOCKER_BUILDKIT=1
    info "BuildKit (buildx) disponível."
  else
    export DOCKER_BUILDKIT=0
    aviso "plugin 'buildx' ausente; usando o builder legado (obsoleto)."
  fi
}

# --- .env e secrets/ -----------------------------------------------------------
# Cria o .env a partir do exemplo, se faltar (e para, para o usuário editar).
garantir_env() {
  mkdir -p secrets data
  chmod 700 secrets
  [ -f "${ENV_FILE}" ] && return 0
  if [ "${ENV_FILE}" = "./.env" ] && [ -f .env.example ]; then
    cp .env.example .env
    chmod 600 .env
    echo "Arquivo .env não existia; criei a partir de .env.example."
    echo "Configure com: $0 configurar"
    exit 1
  fi
  erro "arquivo de configuração '${ENV_FILE}' não encontrado."
}

# Último valor de uma variável no arquivo, sem espaços nas pontas nem aspas
# envolventes. Só para comparação interna: nunca é impresso.
valor_env() {
  local valor
  valor="$(grep -E "^[[:space:]]*$1=" "${ENV_FILE}" 2>/dev/null | tail -n1 || true)"
  valor="${valor#*=}"
  valor="${valor#"${valor%%[![:space:]]*}"}"
  valor="${valor%"${valor##*[![:space:]]}"}"
  case "${valor}" in
    \"*\"|\'*\') valor="${valor:1:${#valor}-2}" ;;
  esac
  printf '%s' "${valor}"
}

# Validação do .env sem imprimir valores: um problema por linha (nada = válido).
problemas_env() {
  local var valor exemplo
  if [ ! -f "${ENV_FILE}" ]; then
    echo "${ENV_FILE} não existe (copie .env.example e edite)"
    return 0
  fi
  for var in ${VARS_OBRIGATORIAS[@]+"${VARS_OBRIGATORIAS[@]}"}; do
    valor="$(valor_env "${var}")"
    if [ -z "${valor}" ]; then
      echo "variável obrigatória ausente ou vazia: ${var}"
      continue
    fi
    for exemplo in "${VALORES_EXEMPLO[@]}"; do
      [ "${valor}" = "${exemplo}" ] && echo "${var} ainda está com o valor de exemplo (${exemplo})"
    done
    if [[ "${var}" == *_URL ]] && [[ ! "${valor}" =~ ^https?:// ]]; then
      echo "${var} deve começar com http:// ou https://"
    fi
  done
  return 0
}

validar_env() {
  local problemas
  problemas="$(problemas_env)"
  if [ -n "${problemas}" ]; then
    printf '  - %s\n' "${problemas//$'\n'/$'\n  - '}" >&2
    erro "corrija ${ENV_FILE}."
  fi
  if grep -qE "^[[:space:]]*[A-Za-z_][A-Za-z0-9_]*=[[:space:]]*[\"']" "${ENV_FILE}"; then
    aviso "há valores entre aspas em ${ENV_FILE}; o 'docker run --env-file' passa as aspas literalmente para a app."
  fi
  info "${ENV_FILE} válido."
}

# Grava VARIÁVEL=valor no .env, trocando a linha existente ou acrescentando-a.
# O provisório nasce com permissão 600 (mktemp), então o .env segue só do dono.
env_set() {
  local tmp
  tmp="$(mktemp "${ENV_FILE}.XXXXXX")"
  KEY="$1" VALUE="$2" awk '
    BEGIN { key = ENVIRON["KEY"]; value = ENVIRON["VALUE"]; done = 0 }
    index($0, key "=") == 1 { if (!done) { print key "=" value; done = 1 } next }
    { print }
    END { if (!done) print key "=" value }
  ' "${ENV_FILE}" >"${tmp}"
  mv "${tmp}" "${ENV_FILE}"
}

# Pergunta sim/não; $2 é a resposta padrão (s ou n).
confirmar() {
  local resp dica="[s/N]"
  [ "$2" = "s" ] && dica="[S/n]"
  IFS= read -r -p "$1 ${dica} " resp || resp=""
  resp="$(printf '%s' "${resp:-$2}" | tr '[:upper:]' '[:lower:]')"
  case "${resp}" in s|sim|y|yes) return 0 ;; *) return 1 ;; esac
}

# --- Assistente de configuração (modo "configurar") ---------------------------------
CONFIG_MUDOU_VARS=()
CONFIG_MUDOU_VALS=()

# Sem CONFIG_ITENS, monta a lista a partir das variáveis obrigatórias.
config_itens_padrao() {
  local var tipo
  [ "${#CONFIG_ITENS[@]}" -gt 0 ] && return 0
  for var in ${VARS_OBRIGATORIAS[@]+"${VARS_OBRIGATORIAS[@]}"}; do
    case "${var}" in
      *TOKEN*|*PASSWORD*|*SENHA*|*SECRET*|*KEY*) tipo="segredo" ;;
      *_URL) tipo="url" ;;
      *) tipo="texto" ;;
    esac
    CONFIG_ITENS+=("${var}|${tipo}|obrigatória")
  done
}

config_campo() {   # config_campo "<linha de CONFIG_ITENS>" <1|2|3>
  local resto="$1"
  [ "$2" -ge 2 ] && resto="${resto#*|}"
  [ "$2" -ge 3 ] && resto="${resto#*|}"
  printf '%s' "${resto%%|*}"
}

config_item() {   # linha de CONFIG_ITENS da variável $1, ou falha
  local item
  for item in ${CONFIG_ITENS[@]+"${CONFIG_ITENS[@]}"}; do
    [ "${item%%|*}" = "$1" ] && { printf '%s' "${item}"; return 0; }
  done
  return 1
}

# Valor atual, considerando o que já foi alterado nesta sessão.
config_valor() {
  local i
  for ((i = 0; i < ${#CONFIG_MUDOU_VARS[@]}; i++)); do
    [ "${CONFIG_MUDOU_VARS[i]}" = "$1" ] && { printf '%s' "${CONFIG_MUDOU_VALS[i]}"; return 0; }
  done
  valor_env "$1"
}

# Como o valor aparece na tela: segredo nunca por inteiro (e só mostra o fim
# quando é longo o bastante para isso não revelar boa parte dele).
config_exibir() {
  if [ -z "$2" ]; then
    printf '(vazio)'
  elif [ "$1" = "segredo" ]; then
    if [ "${#2}" -ge 20 ]; then printf 'definido, termina em ...%s' "${2: -4}"; else printf 'definido'; fi
  else
    printf '%s' "$2"
  fi
}

config_validar() {   # imprime o problema e falha se o valor não servir
  local item
  [ -z "$2" ] && return 0
  case "$2" in \"*|\'*) echo "não comece com aspas: o --env-file as passa literalmente"; return 1 ;; esac
  case "$1" in
    numero) [[ "$2" =~ ^[0-9]+$ ]] || { echo "use só algarismos"; return 1; } ;;
    # O código de pareamento só funciona com país + DDD + número; sem o 55 o
    # celular responde "Couldn't link device" / "verifique o número".
    telefone)
      [[ "$2" =~ ^[0-9]+$ ]] || { echo "use só algarismos, sem +, espaços ou traços"; return 1; }
      [[ "$2" =~ ^55[1-9][0-9]{9,10}$ ]] || { echo "use 55 + DDD + número (12 ou 13 algarismos, ex.: 5555999991234); faltou o 55?"; return 1; } ;;
    hora) [[ "$2" =~ ^[0-9]+$ ]] && [ "$2" -le 23 ] || { echo "use uma hora de 0 a 23"; return 1; } ;;
    email) [[ "$2" =~ ^[^@[:space:],]+@[^@[:space:],]+\.[^@[:space:],]+$ ]] || { echo "e-mail inválido"; return 1; } ;;
    emails)
      while IFS= read -r item; do
        item="${item// /}"
        [[ "${item}" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] || { echo "e-mail inválido na lista: '${item}'"; return 1; }
      done <<<"${2//,/$'\n'}" ;;
    url) [[ "$2" =~ ^https?://[^[:space:]]+$ ]] || { echo "deve começar com http:// ou https://"; return 1; } ;;
  esac
  return 0
}

config_anotar() {
  local i
  for ((i = 0; i < ${#CONFIG_MUDOU_VARS[@]}; i++)); do
    if [ "${CONFIG_MUDOU_VARS[i]}" = "$1" ]; then CONFIG_MUDOU_VALS[i]="$2"; return 0; fi
  done
  CONFIG_MUDOU_VARS+=("$1")
  CONFIG_MUDOU_VALS+=("$2")
}

# Pergunta um item. Enter mantém o valor atual; "-" esvazia.
config_perguntar() {
  local var tipo atual novo problema
  var="$(config_campo "$1" 1)"; tipo="$(config_campo "$1" 2)"
  atual="$(config_valor "${var}")"
  echo
  echo "${var}: $(config_campo "$1" 3)"
  echo "  atual: $(config_exibir "${tipo}" "${atual}")"
  while true; do
    if [ "${tipo}" = "segredo" ]; then
      IFS= read -r -s -p "  novo valor (não aparece; Enter mantém, - esvazia): " novo || novo=""
      echo
    else
      IFS= read -r -p "  novo valor (Enter mantém, - esvazia): " novo || novo=""
    fi
    novo="${novo#"${novo%%[![:space:]]*}"}"; novo="${novo%"${novo##*[![:space:]]}"}"
    [ -z "${novo}" ] && return 0
    [ "${novo}" = "-" ] && novo=""
    if problema="$(config_validar "${tipo}" "${novo}")"; then
      [ "${novo}" = "${atual}" ] || config_anotar "${var}" "${novo}"
      return 0
    fi
    echo "  ${problema}; tente de novo."
  done
}

config_mostrar() {
  local item problemas
  echo "Configuração em ${ENV_FILE} (segredos não são exibidos):"
  for item in ${CONFIG_ITENS[@]+"${CONFIG_ITENS[@]}"}; do
    [ "${item#@}" = "${item}" ] || continue
    printf '  %-24s %s\n' "$(config_campo "${item}" 1)" \
      "$(config_exibir "$(config_campo "${item}" 2)" "$(valor_env "$(config_campo "${item}" 1)")")"
  done
  printf '  %-24s %s\n' "${VAR_MODO}" "$(config_exibir texto "$(valor_env "${VAR_MODO}")")"
  for item in "${SEGREDOS[@]}"; do
    segredo_campos "${item}"
    printf '  %-24s %s\n' "segredo ${SG_NOME}" "$([ -s "${SG_ARQ}" ] && echo definido || echo 'ausente')"
  done
  echo "Setup (config/setup.json):"
  rodar_cli mostrar | sed 's/^/  /' || true
  problemas="$(problemas_env)"
  [ -z "${problemas}" ] || printf 'Pendências:\n  - %s\n' "${problemas//$'\n'/$'\n  - '}"
}

# Grava as alterações (com confirmação) e oferece aplicá-las.
config_concluir() {
  local i problemas
  if [ "${#CONFIG_MUDOU_VARS[@]}" -eq 0 ]; then
    info "Nada mudou em ${ENV_FILE}."
    return 0
  fi
  echo
  echo "Alterações:"
  for ((i = 0; i < ${#CONFIG_MUDOU_VARS[@]}; i++)); do
    printf '  %-24s %s\n' "${CONFIG_MUDOU_VARS[i]}" \
      "$(config_exibir "$(config_campo "$(config_item "${CONFIG_MUDOU_VARS[i]}")" 2)" "${CONFIG_MUDOU_VALS[i]}")"
  done
  confirmar "Gravar em ${ENV_FILE}?" s || { info "Nada foi gravado."; return 0; }
  for ((i = 0; i < ${#CONFIG_MUDOU_VARS[@]}; i++)); do
    env_set "${CONFIG_MUDOU_VARS[i]}" "${CONFIG_MUDOU_VALS[i]}"
  done
  chmod 600 "${ENV_FILE}" 2>/dev/null || true
  info "${#CONFIG_MUDOU_VARS[@]} alteração(ões) gravada(s) em ${ENV_FILE}."
  problemas="$(problemas_env)"
  if [ -n "${problemas}" ]; then
    printf '  - %s\n' "${problemas//$'\n'/$'\n  - '}" >&2
    aviso "ainda há pendências (acima); rode de novo: $0 configurar"
  elif docker info >/dev/null 2>&1 && container_existe; then
    if confirmar "A app está no ar. Recriar o container para valer a nova configuração?" s; then
      iniciar
      concluir_inicio
    else
      info "A nova configuração vale no próximo: $0 restart"
    fi
  else
    info "Para subir com a nova configuração: $0 up"
  fi
}

# --- Imagem e testes ------------------------------------------------------------
# O contexto do build é a raiz do repositório (..): o agente usa ferramentas/
# do próprio site. O Dockerfile.dockerignore (e o .dockerignore da raiz)
# deixam entrar só ferramentas/ e o código do agente: nada de .env, secrets/,
# data/ nem config/setup.json.
construir() {
  local build_log
  if [ -n "${PRUNE_CACHE}" ]; then
    info "Limpando o cache de build (--prune-cache)..."
    docker builder prune -f >/dev/null || aviso "falha ao limpar o cache de build."
  fi
  info "Construindo a imagem '${IMAGE}' (a primeira vez demora: compila o whisper.cpp)..."
  build_log="$(mktemp -t "${CONTAINER}-build.XXXXXX")"
  if ! docker build "$@" -f Dockerfile -t "${IMAGE}" .. 2>&1 | tee "${build_log}"; then
    explica_erro_disco "$(cat "${build_log}")"
    rm -f "${build_log}"
    erro "falha no build da imagem."
  fi
  rm -f "${build_log}"
}

# Roda a suíte dentro da imagem (código e testes montados do repositório, só
# leitura; o teste de ponta a ponta usa git, gerador e um "GitHub" local).
testes_na_imagem() {
  docker run --rm \
    --user "${USUARIO_HOST}" \
    -e HOME=/tmp \
    -v "$(pwd)/src:/app/agente/src:ro" \
    -v "$(pwd)/testes:/app/agente/testes:ro" \
    -v "$(cd .. && pwd)/ferramentas:/app/ferramentas:ro" \
    -v "$(cd .. && pwd)/dados:/app/dados:ro" \
    -v "$(cd .. && pwd)/assets:/app/assets:ro" \
    "${IMAGE}" "${CMD_TESTES[@]}"
}

# Linha de comando do setup (config/setup.json) num container descartável.
rodar_cli() {
  local tty=()
  [ -t 0 ] && tty=(-it)
  mkdir -p config
  [ -f config/setup.json ] || cp config/setup.exemplo.json config/setup.json 2>/dev/null || echo '{"grupos":[],"operadores":[]}' > config/setup.json
  docker image inspect "${IMAGE}" >/dev/null 2>&1 || erro "imagem '${IMAGE}' não existe; use: $0 up"
  docker run --rm ${tty[@]+"${tty[@]}"} --user "${USUARIO_HOST}" -e HOME=/tmp \
    -v "$(pwd)/config:/app/config" "${IMAGE}" node src/cli.js "$@"
}

# --- Container --------------------------------------------------------------------
container_existe() { docker ps -a --format '{{.Names}}' | grep -x "${CONTAINER}" >/dev/null; }
container_rodando() {
  [ "$(docker inspect -f '{{.State.Running}}' "${CONTAINER}" 2>/dev/null)" = "true" ]
}
exigir_container_rodando() {
  container_rodando || erro "container '${CONTAINER}' não está rodando; use: $0 up"
}
# Saúde do HEALTHCHECK (healthy/unhealthy/starting) ou o estado, se não houver.
saude_container() {
  docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' \
    "${CONTAINER}" 2>/dev/null || echo "inexistente"
}
redes_container() {
  docker inspect -f '{{range $nome, $_ := .NetworkSettings.Networks}}{{$nome}} {{end}}' \
    "${CONTAINER}" 2>/dev/null || true
}

# Segredos: entram montados só leitura em /run/secrets (nunca no .env nem na
# imagem). Sem o arquivo, avisa e segue (a app diz o que falta no status).
SG_ARGS=()
preparar_segredos() {
  local linha
  SG_ARGS=()
  for linha in "${SEGREDOS[@]}"; do
    segredo_campos "${linha}"
    if [ -s "${SG_ARQ}" ]; then
      SG_ARGS+=(-v "$(pwd)/${SG_ARQ}:${SG_DESTINO}:ro" -e "${SG_VAR}=${SG_DESTINO}")
    else
      aviso "sem ${SG_ARQ}: rode $0 token ${SG_NOME}"
    fi
  done
}

# Dono da porta, se algo já escuta nela (vazio se for outro processo); falha
# se a porta está livre. Usa ss porque o lsof sem root não enxerga o
# docker-proxy (dono das portas publicadas por outros containers).
porta_ocupada() {
  if command -v ss >/dev/null 2>&1; then
    ss -Hltn "sport = :${PORT}" 2>/dev/null | grep . >/dev/null || return 1
  elif command -v lsof >/dev/null 2>&1; then
    lsof -nP -iTCP:"${PORT}" -sTCP:LISTEN >/dev/null 2>&1 || return 1
  else
    return 1
  fi
  docker ps --filter "publish=${PORT}" --format '{{.Names}}' 2>/dev/null | head -n1
  return 0
}

porta_livre_ou_sai() {
  local dono
  dono="$(porta_ocupada)" || return 0
  [ "${dono}" = "${CONTAINER}" ] && return 0   # será substituído
  if [ -n "${dono}" ]; then
    erro "a porta ${PORT} já está em uso pelo container '${dono}'; use -p <outra>."
  fi
  erro "a porta ${PORT} já está em uso por outro processo; use -p <outra>."
}

# Substitui o container anterior e sobe um novo, desanexado.
iniciar() {
  local run_mode
  # A porta é conferida antes de remover o container anterior: se ela estiver
  # com outro dono, o serviço atual continua de pé.
  porta_livre_ou_sai
  if container_existe; then
    info "Removendo container anterior '${CONTAINER}'..."
    docker rm -f "${CONTAINER}" >/dev/null
  fi
  mkdir -p data config
  [ -f config/setup.json ] || echo '{"grupos":[],"operadores":[]}' > config/setup.json
  if [ -n "${PRIMEIRO_PLANO}" ]; then
    run_mode=(--rm)
  else
    run_mode=(--restart unless-stopped)
  fi
  preparar_segredos
  info "Iniciando '${CONTAINER}' em ${URL} (modo $(valor_env "${VAR_MODO}"))"
  case "${BIND_ADDR}" in
    127.0.0.1|localhost|::1) ;;
    *) aviso "porta publicada em ${BIND_ADDR}: qualquer um que alcance esta máquina vê o status e a prévia (a app NÃO tem login)." ;;
  esac
  docker run -d "${run_mode[@]}" \
    --name "${CONTAINER}" \
    --user "${USUARIO_HOST}" \
    -e HOME=/tmp \
    -e ALEGRETE_PORTA_HOST="${PORT}" \
    -p "${BIND_ADDR}:${PORT}:${PORTA_APP}" \
    --env-file "${ENV_FILE}" \
    -v "$(pwd)/data:/data" \
    -v "$(pwd)/config:/app/config" \
    ${SG_ARGS[@]+"${SG_ARGS[@]}"} \
    "${IMAGE}" >/dev/null
}

# Espera a rota de saúde responder (até HEALTH_TIMEOUT s). Em caso de falha,
# mostra os últimos logs e devolve 1.
aguardar_app() {
  info "Aguardando a app responder (até ${HEALTH_TIMEOUT}s)..."
  for _ in $(seq 1 "${HEALTH_TIMEOUT}"); do
    container_rodando || break
    if curl -fs -o /dev/null --max-time 3 "${URL}${ROTA_SAUDE}"; then
      info "App no ar: ${URL}"
      return 0
    fi
    sleep 1
  done
  echo "A app não respondeu em ${URL}${ROTA_SAUDE}. Últimos logs:" >&2
  docker logs --tail 40 "${CONTAINER}" >&2 || true
  return 1
}

# Depois de iniciar: health check e, no primeiro plano, segue os logs.
concluir_inicio() {
  if ! aguardar_app; then
    docker rm -f "${CONTAINER}" >/dev/null 2>&1 || true
    erro "falha ao iniciar a app."
  fi
  if [ -z "${PRIMEIRO_PLANO}" ]; then
    echo
    echo "Container em segundo plano. Comandos úteis:"
    echo "  $0 status | logs | testar-tudo | down"
    return 0
  fi
  trap 'echo; info "Encerrando ${CONTAINER}..."; docker stop "${CONTAINER}" >/dev/null 2>&1 || true; exit 0' INT TERM
  docker logs -f "${CONTAINER}"
}

# Imprime o JSON da rota de status em linhas "chave: valor" (cru, sem python3).
# Ajuste para os campos reais do projeto, se quiser frases mais legíveis.
mostrar_status_app() {
  local json
  if ! json="$(curl -fsS --max-time 5 "${URL}${ROTA_STATUS}" 2>&1)"; then
    echo "Rota ${ROTA_STATUS}: sem resposta (${json})"
    return 1
  fi
  if ! command -v python3 >/dev/null 2>&1; then
    echo "${json}"
    return 0
  fi
  # O JSON vai como argumento (não pela entrada padrão) e -I isola o Python
  # dos arquivos da pasta atual.
  python3 -I - "${json}" <<'PY'
import json
import sys


def mostrar(valor, prefixo=""):
    if isinstance(valor, dict):
        for chave, item in valor.items():
            mostrar(item, f"{prefixo}{chave}." if isinstance(item, dict) else f"{prefixo}{chave}")
    else:
        print(f"{prefixo}: {valor}")


mostrar(json.loads(sys.argv[1]))
PY
}

# --- Comandos -----------------------------------------------------------------------
cmd_ambiente() {
  garantir_docker
  info "Docker $(docker info --format '{{.ServerVersion}} ({{.Architecture}})') acessível."
  checar_disco
  checar_buildkit
  garantir_env
  validar_env
}

subir() {
  if [ -n "${SKIP_TESTS}" ]; then
    aviso "testes PULADOS (--skip-tests)."
  else
    info "Rodando a suíte de testes dentro da imagem..."
    testes_na_imagem \
      || erro "testes falharam; a app NÃO foi iniciada (o container anterior, se houver, segue rodando)."
  fi
  iniciar
  concluir_inicio
}

cmd_up() {
  cmd_ambiente
  construir
  subir
}

cmd_rebuild() {
  cmd_ambiente
  construir --pull --no-cache
  subir
}

# Recria (em vez de `docker restart`) para que mudanças no .env e nos tokens
# valham sem rebuild.
cmd_restart() {
  garantir_docker
  garantir_env
  validar_env
  docker image inspect "${IMAGE}" >/dev/null 2>&1 \
    || erro "imagem '${IMAGE}' não existe; use: $0 up"
  info "Recriando '${CONTAINER}' com a imagem atual e ${ENV_FILE}..."
  iniciar
  concluir_inicio
}

cmd_down() {
  garantir_docker
  if container_existe; then
    docker rm -f "${CONTAINER}" >/dev/null
    info "Container '${CONTAINER}' parado e removido (os dados em data/ foram mantidos)."
  else
    info "Container '${CONTAINER}' não existe; nada a fazer."
  fi
}

cmd_logs() {
  garantir_docker
  container_existe || erro "container '${CONTAINER}' não existe; use: $0 up"
  docker logs -f --tail "${LOG_LINHAS}" "${CONTAINER}"
}

cmd_status() {
  garantir_docker
  if ! container_existe; then
    echo "Container '${CONTAINER}': não existe (use: $0 up)"
    return 0
  fi
  docker inspect -f 'Container: {{.Name}}  estado: {{.State.Status}}  desde: {{.State.StartedAt}}  reinícios: {{.RestartCount}}' \
    "${CONTAINER}" | sed 's#Container: /#Container: #'
  echo "Saúde: $(saude_container)"
  echo "Porta: $(docker port "${CONTAINER}" "${PORTA_APP}" 2>/dev/null | head -n1 || echo '-')"
  echo "Prévia do site: ${URL}/previa/"
  container_rodando && mostrar_status_app
  return 0
}

cmd_check() {
  local codigo=000
  garantir_docker
  echo -n "Testando ${URL}${ROTA_SAUDE} "
  for _ in $(seq 1 30); do
    codigo="$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "${URL}${ROTA_SAUDE}" || true)"
    [ "${codigo}" = 200 ] && break
    echo -n "."
    sleep 2
  done
  if [ "${codigo}" = 200 ]; then
    echo " OK (HTTP ${codigo})"
    return 0
  fi
  echo " FALHOU (HTTP ${codigo})" >&2
  if container_existe; then
    docker logs --tail 15 "${CONTAINER}" >&2 || true
  else
    echo "Container '${CONTAINER}' não existe; use: $0 up" >&2
  fi
  return 1
}

cmd_testes() {
  garantir_docker
  construir
  info "Rodando a suíte de testes dentro da imagem..."
  testes_na_imagem
}

cmd_autoteste() {
  garantir_docker
  exigir_container_rodando
  docker exec "${CONTAINER}" "${CMD_AUTOTESTE[@]}"
}


# --- Configuração passo a passo ----------------------------------------------------
# Cada passo grava o que foi respondido (Ctrl+C não perde os passos anteriores).
gravar_respostas() {
  local i
  for ((i = 0; i < ${#CONFIG_MUDOU_VARS[@]}; i++)); do
    env_set "${CONFIG_MUDOU_VARS[i]}" "${CONFIG_MUDOU_VALS[i]}"
  done
  chmod 600 "${ENV_FILE}" 2>/dev/null || true
  [ "${#CONFIG_MUDOU_VARS[@]}" -eq 0 ] || info "Gravado em ${ENV_FILE}."
  CONFIG_MUDOU_VARS=()
  CONFIG_MUDOU_VALS=()
}

titulo_passo() { echo; echo "=== $* ==="; }

passo_whatsapp() {
  titulo_passo "WhatsApp do agente"
  echo "Use um chip só para a Agenda (o celular fica com o WhatsApp instalado; o agente entra como dispositivo conectado)."
  config_perguntar "$(config_item ALEGRETE_WHATSAPP_NUMERO)"
  gravar_respostas
  if confirmar "Conectar o WhatsApp agora (sobe o agente em modo teste, se não estiver no ar)?" s; then
    cmd_whatsapp_parear
  else
    info "Depois: $0 whatsapp parear"
  fi
}

passo_claude() {
  titulo_passo "Claude (interpreta textos, áudios, cartazes, PDFs e links)"
  if [ -f "${CLAUDE_LOCAL_MARCA}" ] && ! confirmar "O agente já usa o login do Claude Code desta máquina. Trocar?" n; then return 0; fi
  if [ ! -f "${CLAUDE_LOCAL_MARCA}" ] && [ -s secrets/claude_token ] && ! confirmar "Já há uma credencial do Claude. Trocar?" n; then return 0; fi
  if [ -s "${CLAUDE_CREDENCIAIS}" ] && confirmar "Usar o login do Claude Code desta máquina (sem token novo)?" s; then
    cmd_claude_local_ligar
    return 0
  fi
  ARG_CMD=claude cmd_token
}

passo_github() {
  titulo_passo "GitHub (onde o site é publicado)"
  config_perguntar "$(config_item ALEGRETE_REPO_URL)"
  gravar_respostas
  if [ -s secrets/github_token ] && ! confirmar "Já há um token do GitHub. Trocar?" n; then
    conferir_github || true
    return 0
  fi
  ARG_CMD=github cmd_token
}

passo_grupos() {
  titulo_passo "Grupos de WhatsApp"
  echo "Os pedidos de divulgação enviados nos grupos marcados aqui passam pela aprovação dos operadores."
  if ! container_rodando || [ "$(status_campo whatsapp.situacao)" != conectado ]; then
    aviso "o WhatsApp do agente ainda não está conectado; conecte antes: $0 whatsapp parear"
    return 0
  fi
  docker exec -it --user "${USUARIO_HOST}" "${CONTAINER}" node src/cli.js grupos || aviso "os grupos não foram alterados."
}

passo_operadores() {
  titulo_passo "Operadores (aprovam os pedidos)"
  rodar_cli operadores || aviso "os operadores não foram alterados."
}

passo_modo() {
  local resp
  titulo_passo "Modo"
  echo "  1. teste: nada vai ao GitHub; mensagens ao grupo vão só aos operadores, marcadas"
  echo "  2. real: publica no site e responde no grupo"
  echo "  atual: $(valor_env "${VAR_MODO}")"
  IFS= read -r -p "Escolha 1 ou 2 (Enter mantém): " resp || resp=""
  case "${resp}" in
    1|teste) env_set "${VAR_MODO}" "${MODO_TESTE}"; info "Modo teste gravado." ;;
    2|real)
      IFS= read -r -p "O modo real publica de verdade. Digite producao para confirmar: " resp || resp=""
      [ "${resp}" = producao ] || { info "Modo mantido."; return 0; }
      conferir_github || { aviso "sem permissão de envio no GitHub; modo mantido."; return 0; }
      env_set "${VAR_MODO}" "${MODO_REAL}"; info "Modo real gravado." ;;
    *) info "Modo mantido." ;;
  esac
  oferecer_recriar
}

oferecer_recriar() {
  if docker info >/dev/null 2>&1 && container_existe; then
    if confirmar "Recriar o container para a mudança valer já?" s; then
      iniciar
      concluir_inicio
    else
      info "A mudança vale no próximo: $0 restart"
    fi
  fi
}

cmd_configurar() {
  local item
  if [ ! -f "${ENV_FILE}" ] && [ "${ENV_FILE}" = "./.env" ] && [ -f .env.example ]; then
    (umask 077 && cp .env.example .env)
    info "Arquivo .env criado a partir de .env.example."
  fi
  mkdir -p secrets data config && chmod 700 secrets
  if [ "${ARG_CMD}" = "mostrar" ]; then
    config_mostrar
    return 0
  fi
  [ -t 0 ] || erro "o assistente precisa de um terminal; para só ver: $0 configurar mostrar"
  trap 'echo; info "Configuração interrompida. O que já foi respondido está gravado. Para continuar: $0 configurar"; exit 130' INT
  garantir_docker
  case "${ARG_CMD}" in
    whatsapp) passo_whatsapp ;;
    grupos) passo_grupos; oferecer_recriar ;;
    operadores|pessoas) passo_operadores; oferecer_recriar ;;
    claude) passo_claude; oferecer_recriar ;;
    github) passo_github; oferecer_recriar ;;
    modo) passo_modo ;;
    "")
      echo "Configuração da Agenda Alegrete, passo a passo. Enter mantém o valor atual; Ctrl+C sai."
      docker image inspect "${IMAGE}" >/dev/null 2>&1 || { info "Primeiro, a imagem do agente (demora alguns minutos na primeira vez)."; construir; }
      passo_claude
      passo_github
      passo_whatsapp
      passo_grupos
      passo_operadores
      passo_modo
      info "Pronto. Confira tudo com: $0 testar" ;;
    *)
      item="$(config_item "${ARG_CMD}")" \
        || erro "item desconhecido: ${ARG_CMD}. Veja a lista em: $0 --help"
      config_perguntar "${item}"
      config_concluir ;;
  esac
  trap - INT
}

# --- Segredos -----------------------------------------------------------------------
# Token lido sem eco, gravado num provisório só do dono, testado e só então
# movido para o lugar definitivo; se falhar, o anterior (se havia) fica.
cmd_token() {
  local linha achou="" token
  for linha in "${SEGREDOS[@]}"; do
    segredo_campos "${linha}"
    [ "${SG_NOME}" = "${ARG_CMD}" ] && { achou=1; break; }
  done
  [ -n "${achou}" ] || erro "segredo desconhecido: '${ARG_CMD}' (use claude ou github)."
  [ -t 0 ] || erro "rode num terminal: o token é lido sem eco."
  mkdir -p secrets && chmod 700 secrets
  # Global, não local: o trap de EXIT roda depois que a função retorna.
  TOKEN_PROVISORIO="secrets/.$(basename "${SG_ARQ}").em_teste"
  trap 'rm -f "${TOKEN_PROVISORIO:-}"' EXIT
  echo "Como obter: ${SG_COMO}"
  IFS= read -rsp "Cole aqui (não aparece): " token; echo
  (umask 077 && printf '%s' "${token//[[:space:]]/}" > "${TOKEN_PROVISORIO}")
  unset token
  [ -s "${TOKEN_PROVISORIO}" ] || erro "vazio; nada foi gravado."
  # 644: no Docker rootless o processo do container é um subuid e não leria
  # um arquivo 600; a pasta secrets/ (700) é que protege no host.
  chmod 644 "${TOKEN_PROVISORIO}"
  if ! testar_segredo "${SG_NOME}" "${TOKEN_PROVISORIO}"; then
    erro "não passou na conferência; o anterior (se havia) foi mantido."
  fi
  mv -f "${TOKEN_PROVISORIO}" "${SG_ARQ}"
  trap - EXIT
  # Token próprio do Claude: o cron do claude-local não pode mais sobrescrevê-lo.
  if [ "${SG_NOME}" = claude ] && [ -f "${CLAUDE_LOCAL_MARCA}" ]; then
    cmd_claude_local_desligar
  fi
  info "Gravado em ${SG_ARQ} (fora do git)."
  if container_rodando; then
    info "Rode '$0 restart' para o container passar a usar o novo."
  fi
}

testar_segredo() {
  case "$1" in
    claude)
      docker image inspect "${IMAGE}" >/dev/null 2>&1 || { aviso "sem a imagem, a credencial não pôde ser testada (será no $0 testar)."; return 0; }
      info "Testando a credencial com o Claude..."
      docker run --rm --user "${USUARIO_HOST}" -e HOME=/tmp \
        -v "$(pwd)/$2:/run/secrets/claude_token:ro" "${IMAGE}" node src/cli.js testar-claude ;;
    github) conferir_github "$2" ;;
  esac
}

# Confere, pela API do GitHub, se o token pode enviar (push) ao repositório.
# O token vai num arquivo de cabeçalho (curl -H @arquivo), nunca na linha de comando.
conferir_github() {
  local arquivo="${1:-secrets/github_token}" url repo cabecalho resposta
  url="$(valor_env ALEGRETE_REPO_URL)"
  repo="$(printf '%s' "${url}" | sed -E 's#^https://github.com/##; s#\.git$##; s#/$##')"
  [[ "${repo}" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || { echo "ALEGRETE_REPO_URL não é um repositório do GitHub (https://github.com/dono/repo.git)." >&2; return 1; }
  [ -s "${arquivo}" ] || { echo "sem token do GitHub (${arquivo}); rode: $0 token github" >&2; return 1; }
  cabecalho="$(mktemp)"
  printf 'Authorization: Bearer %s\n' "$(cat "${arquivo}")" > "${cabecalho}"
  resposta="$(curl -fsS --max-time 15 -H @"${cabecalho}" -H 'Accept: application/vnd.github+json' "https://api.github.com/repos/${repo}" 2>&1 || true)"
  rm -f "${cabecalho}"
  if printf '%s' "${resposta}" | tr -d ' \n' | grep '"push":true' >/dev/null; then
    info "GitHub: o token pode publicar em ${repo}."
    return 0
  fi
  echo "GitHub: o token NÃO tem permissão de envio em ${repo} (ou o repositório não existe). Resposta: $(printf '%s' "${resposta}" | head -c 200)" >&2
  return 1
}

# --- Claude local (credencial do Claude Code já logado nesta máquina) ----------------
# Em vez de um token novo, o agente usa o login do Claude Code do hospedeiro.
# Só o token de ACESSO (vale algumas horas) vai para secrets/claude_token; o
# token de renovação fica no hospedeiro, e quem renova é sempre o Claude Code
# daqui (se o contêiner renovasse, a troca do token de renovação derrubaria o
# login desta máquina). O cron roda "claude-local sincronizar" a cada 2 min:
# perto do vencimento, uma chamada mínima do Claude do hospedeiro renova o
# login, e o token novo é regravado no lugar (mesmo inode, porque o arquivo
# entra no contêiner como bind mount de arquivo; um mv não seria visto lá).
CLAUDE_CREDENCIAIS="${CLAUDE_CREDENCIAIS:-${HOME}/.claude/.credentials.json}"
CLAUDE_LOCAL_MARCA="secrets/claude_origem_local"
CLAUDE_LOCAL_MARGEM="${CLAUDE_LOCAL_MARGEM:-600}"   # segundos antes do vencimento para renovar
CLAUDE_LOCAL_TAG="# agenda-alegrete: credencial do Claude local"
CLAUDE_LOCAL_LOG="data/claude-local.log"

# Dias até o login do Claude Code desta máquina vencer de vez (o token de
# renovação tem prazo; renovar não o adia). Vazio se não der para saber.
claude_local_dias_login() {
  python3 -I -c 'import json, sys, time
try:
    fim = json.load(open(sys.argv[1], encoding="utf-8"))["claudeAiOauth"]["refreshTokenExpiresAt"]
    print(int((fim / 1000 - time.time()) // 86400))
except (OSError, ValueError, KeyError, TypeError):
    pass' "${CLAUDE_CREDENCIAIS}" 2>/dev/null || true
}

claude_host_bin() { command -v claude 2>/dev/null || echo "${HOME}/.local/bin/claude"; }

# Copia o token de acesso para secrets/claude_token (só se mudou) e imprime
# os segundos que faltam para ele vencer. Sai com 3 se já venceu, 1 se não há
# login do Claude Code nesta máquina.
claude_local_copiar() {
  [ -s "${CLAUDE_CREDENCIAIS}" ] || { echo "sem login do Claude Code nesta máquina (${CLAUDE_CREDENCIAIS}); rode 'claude' e faça /login" >&2; return 1; }
  mkdir -p secrets && chmod 700 secrets || return 1
  python3 -I - "${CLAUDE_CREDENCIAIS}" secrets/claude_token <<'PY'
import json, os, sys, time

origem, destino = sys.argv[1], sys.argv[2]
try:
    oauth = json.load(open(origem, encoding="utf-8"))["claudeAiOauth"]
    token = oauth["accessToken"].strip()
    restante = int(oauth["expiresAt"] / 1000 - time.time())
except (OSError, ValueError, KeyError, TypeError) as erro:
    print(f"credencial do Claude Code ilegível: {type(erro).__name__}", file=sys.stderr)
    sys.exit(1)
print(restante)
if restante <= 0:
    sys.exit(3)
try:
    with open(destino, encoding="utf-8") as atual:
        igual = atual.read().strip() == token
except FileNotFoundError:
    igual = False
if not igual:
    # Escreve por cima e só então corta: o arquivo nunca fica vazio para
    # quem o lê no contêiner, e o inode do bind mount é mantido.
    # Só do dono: o contêiner roda com o mesmo UID (--user do hospedeiro).
    fd = os.open(destino, os.O_WRONLY | os.O_CREAT, 0o600)
    try:
        os.fchmod(fd, 0o600)
        os.write(fd, token.encode())
        os.ftruncate(fd, len(token))
    finally:
        os.close(fd)
PY
}

# Chamada mínima do Claude do hospedeiro, só para ele renovar o próprio login.
claude_local_renovar() {
  local pasta
  pasta="$(mktemp -d)"
  (cd "${pasta}" && timeout --kill-after=10 180 "$(claude_host_bin)" -p --model haiku \
     --setting-sources '' --strict-mcp-config --no-session-persistence --tools '' \
     -- 'Responda apenas: ok' >/dev/null 2>&1) || true
  rmdir "${pasta}" 2>/dev/null || true
}

claude_local_cron_instalado() { crontab -l 2>/dev/null | grep -F "${CLAUDE_LOCAL_TAG}" >/dev/null; }

claude_local_cron_instalar() {
  local linha
  linha="*/2 * * * * cd $(pwd) && PATH=$(dirname "$(claude_host_bin)"):/usr/local/bin:/usr/bin:/bin ./run_docker.sh claude-local sincronizar >> ${CLAUDE_LOCAL_LOG} 2>&1  ${CLAUDE_LOCAL_TAG}"
  { crontab -l 2>/dev/null | grep -vF "${CLAUDE_LOCAL_TAG}" || true; echo "${linha}"; } | crontab -
}

claude_local_cron_remover() {
  claude_local_cron_instalado || return 0
  { crontab -l 2>/dev/null | grep -vF "${CLAUDE_LOCAL_TAG}" || true; } | crontab -
}

# Rodado pelo cron: só escreve no log quando algo acontece.
cmd_claude_local_sincronizar() {
  local restante rc=0 quando
  [ -f "${CLAUDE_LOCAL_MARCA}" ] || return 0
  mkdir -p data
  exec 9>data/.claude-local.lock
  flock -n 9 || return 0
  quando="$(date '+%Y-%m-%d %H:%M:%S')"
  restante="$(claude_local_copiar 2>/dev/null)" || rc=$?
  if [ "${rc}" -ne 0 ] || [ "${restante:-0}" -lt "${CLAUDE_LOCAL_MARGEM}" ]; then
    echo "${quando} renovando o login do Claude Code (restavam ${restante:-?} s)"
    claude_local_renovar
    rc=0
    restante="$(claude_local_copiar)" || rc=$?
    if [ "${rc}" -ne 0 ]; then
      echo "${quando} FALHA: credencial do Claude local não renovada (código ${rc}); confira 'claude' nesta máquina"
      return 1
    fi
    echo "${quando} token válido por mais $((restante / 60)) min"
  fi
}

cmd_claude_local_estado() {
  local restante dias
  if [ ! -f "${CLAUDE_LOCAL_MARCA}" ]; then
    echo "Claude local: desligado (credencial própria em secrets/claude_token ou nenhuma). Para ligar: $0 claude-local"
    return 0
  fi
  restante="$(claude_local_copiar 2>/dev/null)" || restante=0
  echo "Claude local: ligado; token atual válido por mais $((restante / 60)) min."
  dias="$(claude_local_dias_login)"
  [ -z "${dias}" ] || echo "Login do Claude Code desta máquina: vence em cerca de ${dias} dia(s); antes disso, rode 'claude auth login' aqui."
  if claude_local_cron_instalado; then
    echo "Renovação: cron a cada 2 min (log em ${CLAUDE_LOCAL_LOG})."
  else
    echo "Renovação: o cron NÃO está instalado; rode: $0 claude-local"
  fi
}

cmd_claude_local_ligar() {
  local restante montado=""
  restante="$(claude_local_copiar)" || {
    claude_local_renovar
    restante="$(claude_local_copiar)" || erro "não consegui usar o login do Claude Code desta máquina; abra 'claude', faça /login e tente de novo."
  }
  if [ "${restante}" -lt "${CLAUDE_LOCAL_MARGEM}" ]; then
    claude_local_renovar
    restante="$(claude_local_copiar)"
  fi
  info "Token do Claude Code desta máquina copiado (vale por mais $((restante / 60)) min; o cron renova)."
  testar_segredo claude secrets/claude_token || erro "o Claude não aceitou a credencial local."
  : > "${CLAUDE_LOCAL_MARCA}"
  claude_local_cron_instalar
  info "Renovação automática instalada no cron (a cada 2 min; log em ${CLAUDE_LOCAL_LOG})."
  if container_rodando; then
    docker inspect -f '{{range .Mounts}}{{.Destination}} {{end}}' "${CONTAINER}" 2>/dev/null | grep -F /run/secrets/claude_token >/dev/null && montado=1
    if [ -n "${montado}" ]; then
      info "O agente no ar já lê o token novo a cada pedido; não precisa reiniciar."
    else
      info "O agente no ar subiu sem credencial do Claude; recrie-o: $0 restart"
    fi
  fi
}

cmd_claude_local_desligar() {
  claude_local_cron_remover
  rm -f "${CLAUDE_LOCAL_MARCA}"
  info "Claude local desligado: o cron não renova mais o token. Para usar um token próprio: $0 token claude"
}

cmd_claude_local() {
  case "${ARG_CMD}" in
    sincronizar) cmd_claude_local_sincronizar ;;
    estado) cmd_claude_local_estado ;;
    desligar) cmd_claude_local_desligar ;;
    *) cmd_claude_local_ligar ;;
  esac
}

# --- WhatsApp, operadores e ações -------------------------------------------------------
status_campo() {
  local json
  json="$(curl -fsS --max-time 5 "${URL}${ROTA_STATUS}" 2>/dev/null)" || return 0
  python3 -I -c 'import json,sys
d=json.loads(sys.argv[1])
for k in sys.argv[2].split("."):
    d=(d or {}).get(k)
print("" if d is None else d)' "${json}" "$1" 2>/dev/null || true
}

garantir_no_ar() {
  container_rodando && return 0
  if docker image inspect "${IMAGE}" >/dev/null 2>&1; then
    garantir_env
    iniciar
    concluir_inicio
  else
    cmd_up
  fi
}

# "+55 (55) 99999-1234" para conferir de olho qual número está sendo pareado.
formatar_telefone() {
  local d="${1//[^0-9]/}"
  if [[ "${d}" =~ ^55([0-9]{2})([0-9]{4,5})([0-9]{4})$ ]]; then
    echo "+55 (${BASH_REMATCH[1]}) ${BASH_REMATCH[2]}-${BASH_REMATCH[3]}"
  else
    echo "${d}"
  fi
}

# Abre a página de pareamento (QR Code, como no WhatsApp Web) no navegador
# desta máquina, se houver um; sem tela, só mostra o endereço.
abrir_pagina_pareamento() {
  local pagina="${URL}/whatsapp"
  echo "  Página com o QR Code (como no WhatsApp Web): ${pagina}"
  if [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && command -v xdg-open >/dev/null 2>&1; then
    xdg-open "${pagina}" >/dev/null 2>&1 &
  elif command -v open >/dev/null 2>&1 && [ "$(uname -s)" = Darwin ]; then
    open "${pagina}" >/dev/null 2>&1 || true
  else
    echo "  (sem navegador nesta sessão: abra o endereço acima; por SSH, use ssh -L ${PORT}:127.0.0.1:${PORT})"
  fi
}

cmd_whatsapp_parear() {
  local situacao codigo="" mostrado="" numero problema
  garantir_docker
  numero="$(valor_env ALEGRETE_WHATSAPP_NUMERO)"
  if [ -n "${numero}" ] && ! problema="$(config_validar telefone "${numero}")"; then
    erro "número do agente no .env inválido ($(formatar_telefone "${numero}")): ${problema}. Corrija com: $0 configurar ALEGRETE_WHATSAPP_NUMERO"
  fi
  garantir_no_ar
  echo
  if [ -z "${numero}" ]; then
    echo "  Número pareado: nenhum configurado (só QR Code; o log também mostra o QR)."
  else
    echo "  Número pareado: $(formatar_telefone "${numero}")  (confira: deve ser o do celular do agente)"
  fi
  abrir_pagina_pareamento
  info "Aguardando o WhatsApp (até 5 minutos; Ctrl+C sai)..."
  for _ in $(seq 1 150); do
    situacao="$(status_campo whatsapp.situacao)"
    if [ "${situacao}" = conectado ]; then
      info "WhatsApp conectado (número configurado: $(formatar_telefone "${numero}"))."
      return 0
    fi
    codigo="$(status_campo whatsapp.codigo_pareamento)"
    if [ -n "${codigo}" ] && [ "${codigo}" != "${mostrado}" ]; then
      echo
      echo "  CÓDIGO DE PAREAMENTO: ${codigo}  (número $(formatar_telefone "${numero}"))"
      echo "  No celular do agente: WhatsApp > Dispositivos conectados > Conectar dispositivo"
      echo "  > Conectar com número de telefone, e digite o código."
      mostrado="${codigo}"
    fi
    sleep 2
  done
  aviso "o WhatsApp não conectou em 5 minutos. Tente de novo: $0 whatsapp parear (detalhes: $0 logs)"
  return 1
}

cmd_whatsapp() {
  case "${ARG_CMD}" in
    parear) cmd_whatsapp_parear ;;
    estado)
      garantir_docker
      exigir_container_rodando
      echo "WhatsApp: $(status_campo whatsapp.situacao)"
      [ -z "$(status_campo whatsapp.codigo_pareamento)" ] || echo "Código de pareamento: $(status_campo whatsapp.codigo_pareamento)" ;;
  esac
}

cmd_pessoas() {
  garantir_docker
  rodar_cli pessoas
}

cmd_ativar_inativar() {
  garantir_docker
  rodar_cli "${CMD}" "${ARG_CMD}"
  avisar_setup_relido
}

# A app relê o setup a cada mensagem; recriar não é necessário, mas é oferecido
# para quem prefere garantir.
avisar_setup_relido() {
  info "A mudança vale a partir da próxima mensagem (a app relê o setup)."
}

cmd_publicar_agora() {
  local resp
  garantir_docker
  exigir_container_rodando
  info "Regerando o site e enviando (modo $(valor_env "${VAR_MODO}"))..."
  resp="$(curl -fsS --max-time 300 -X POST "${URL}/acoes/regenerar" 2>&1)" || erro "a publicação falhou: ${resp}"
  echo "${resp}"
}

# A tarefa completa da app é a rotina de publicação (regerar e enviar o site),
# no modo gravado no .env; sobe o agente antes, se estiver parado.
cmd_rodar_agora() {
  garantir_docker
  container_rodando || cmd_up
  cmd_publicar_agora
}

cmd_previa() {
  echo "Prévia do site (cópia local do agente): ${URL}/previa/"
}

cmd_simular() {
  garantir_env
  env_set "${VAR_MODO}" "${MODO_TESTE}"
  info "Modo TESTE (${VAR_MODO}=${MODO_TESTE}): nada vai ao GitHub; mensagens ao grupo vão só aos operadores."
  cmd_up
  executar_agora
  info "Confira a prévia: ${URL}/previa/ . Mande uma mensagem de evento no grupo e acompanhe: $0 logs"
}

executar_agora() {
  info "Execução imediata da simulação (regera a prévia local):"
  docker exec "${CONTAINER}" "${CMD_EXECUTAR_AGORA[@]}" \
    || aviso "a execução imediata terminou com falhas. Detalhes: $0 logs"
}

cmd_producao() {
  local resp
  garantir_env
  [ -t 0 ] || erro "producao pede confirmação em terminal."
  IFS= read -r -p "Modo REAL: o agente vai publicar no site e responder no grupo. Digite producao para confirmar: " resp || resp=""
  [ "${resp}" = "producao" ] || erro "não confirmado; nada foi feito."
  conferir_github || erro "sem permissão de envio no GitHub; corrija com: $0 configurar github"
  env_set "${VAR_MODO}" "${MODO_REAL}"
  cmd_up
}

# ---- testar-tudo: cada verificação imprime OK, FALHA ou PULO; placar no fim. ----
T_OK=0; T_FALHA=0; T_PULO=0
t_ok()    { printf 'OK    %s\n' "$1"; T_OK=$((T_OK + 1)); }
t_falha() { printf 'FALHA %s\n' "$1"; T_FALHA=$((T_FALHA + 1)); }
t_pulo()  { printf 'PULO  %s\n' "$1"; T_PULO=$((T_PULO + 1)); }

t_env() {
  local problemas linha
  problemas="$(problemas_env)"
  if [ -z "${problemas}" ]; then
    t_ok "${ENV_FILE}: ${VARS_OBRIGATORIAS[*]} preenchidas"
    return 0
  fi
  while IFS= read -r linha; do t_falha "${ENV_FILE}: ${linha}"; done <<<"${problemas}"
}

# Segredos vistos do host.
t_segredos() {
  local linha
  for linha in "${SEGREDOS[@]}"; do
    segredo_campos "${linha}"
    if [ -s "${SG_ARQ}" ]; then
      t_ok "segredo ${SG_NOME}: ${SG_ARQ}"
    else
      t_falha "segredo ${SG_NOME}: ausente (rode: $0 token ${SG_NOME})"
    fi
  done
  t_claude_local
}

# Com o login do Claude Code desta máquina, o token só vale se o cron o renova.
t_claude_local() {
  local restante dias
  [ -f "${CLAUDE_LOCAL_MARCA}" ] || return 0
  if ! claude_local_cron_instalado; then
    t_falha "Claude local: renovação fora do cron (rode: $0 claude-local)"
  elif restante="$(claude_local_copiar 2>/dev/null)"; then
    t_ok "Claude local: token válido por mais $((restante / 60)) min, renovado pelo cron"
    dias="$(claude_local_dias_login)"
    if [ -n "${dias}" ] && [ "${dias}" -lt 2 ]; then
      t_falha "Claude local: o login desta máquina vence em ${dias} dia(s); rode 'claude auth login' aqui"
    fi
  else
    t_falha "Claude local: token vencido ou login ausente (rode: $0 claude-local sincronizar)"
  fi
}

t_setup() {
  local saida
  if saida="$(rodar_cli mostrar 2>&1)" && ! grep -E 'AVISO|erro' <<<"${saida}" >/dev/null; then
    t_ok "setup: $(head -n1 <<<"${saida}")"
  else
    t_falha "setup: $(grep -E 'AVISO|erro' <<<"${saida}" | head -n2 | tr '
' ' ') (corrija: $0 configurar)"
  fi
}

t_container() {
  local saude
  if ! container_rodando; then
    t_falha "container ${CONTAINER}: não está rodando (use: $0 up)"
    return 1
  fi
  for _ in $(seq 1 30); do
    saude="$(saude_container)"
    [ "${saude}" = starting ] || break
    sleep 2
  done
  if [ "${saude}" = healthy ] || [ "${saude}" = running ]; then
    t_ok "container ${CONTAINER}: ${saude}"
  else
    t_falha "container ${CONTAINER}: ${saude}"
    return 1
  fi
}

t_rota() {
  local rota="$1" codigo
  codigo="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "${URL}${rota}" || true)"
  if [ "${codigo}" = 200 ]; then
    t_ok "interface web: ${URL}${rota} (HTTP ${codigo})"
  else
    t_falha "interface web: ${URL}${rota} respondeu HTTP ${codigo}"
  fi
}

# Autoteste de dentro do container: repassa as linhas OK/FALHA/PULO ao placar.
# Código de saída diferente de zero sem nenhuma linha FALHA (por exemplo, um
# traceback depois de um "OK") também conta como FALHA.
t_autoteste() {
  local saida linha codigo=0 falhas_antes="${T_FALHA}"
  saida="$(docker exec "${CONTAINER}" "${CMD_AUTOTESTE[@]}" 2>&1)" || codigo=$?
  if ! grep -qE '^(OK|FALHA|PULO) ' <<<"${saida}"; then
    t_falha "autoteste da app: o comando não rodou (código ${codigo})"
    tail -n 5 <<<"${saida}" | sed 's/^/      /'
    return 0
  fi
  while IFS= read -r linha; do
    case "${linha}" in
      "OK    "*) t_ok "${linha#OK    }" ;;
      "FALHA "*) t_falha "${linha#FALHA }" ;;
      "PULO  "*) t_pulo "${linha#PULO  }" ;;
    esac
  done <<<"${saida}"
  if [ "${codigo}" -ne 0 ] && [ "${T_FALHA}" -eq "${falhas_antes}" ]; then
    t_falha "autoteste da app: terminou com código ${codigo} sem relatar a falha"
    tail -n 5 <<<"${saida}" | sed 's/^/      /'
  fi
}

# Testes automatizados: dentro da imagem, com o código atual montado.
t_unitarios() {
  local saida codigo=0
  if ! docker image inspect "${IMAGE}" >/dev/null 2>&1; then
    t_pulo "testes automatizados: sem a imagem ${IMAGE} (use: $0 up)"
    return 0
  fi
  saida="$(testes_na_imagem 2>&1)" || codigo=$?
  if [ "${codigo}" -eq 0 ]; then
    t_ok "testes automatizados (na imagem): $(grep -E '^ℹ pass' <<<"${saida}" | sed 's/ℹ pass/aprovados:/')"
  else
    t_falha "testes automatizados (na imagem):"
    grep -E '^(✖|not ok)|ℹ (pass|fail)' <<<"${saida}" | tail -n 15 | sed 's/^/      /'
  fi
}

cmd_testar_tudo() {
  local total pulados=""
  garantir_docker
  echo "1. Configuração:"
  t_env
  t_segredos
  t_setup
  echo
  echo "2. Container e rotas:"
  if t_container; then
    t_rota "${ROTA_SAUDE}"
    t_rota "${ROTA_STATUS}"
    t_rota /previa/
    echo
    echo "3. De dentro do container (somente leitura, nada é enviado nem publicado):"
    t_autoteste
  else
    t_pulo "rotas, redes e autoteste: o container não está no ar"
  fi
  echo
  echo "4. Código:"
  t_unitarios
  echo
  total=$((T_OK + T_FALHA))
  [ "${T_PULO}" -gt 0 ] && pulados=" (${T_PULO} pulado(s))"
  echo "${T_OK} de ${total} verificações passaram${pulados}."
  [ "${T_FALHA}" -eq 0 ]
}

case "${CMD}" in
  up)             cmd_up ;;
  rebuild)        cmd_rebuild ;;
  down)           cmd_down ;;
  restart)        cmd_restart ;;
  logs)           cmd_logs ;;
  status)         cmd_status ;;
  check)          cmd_check ;;
  ambiente)       cmd_ambiente ;;
  testes)         cmd_testes ;;
  autoteste)      cmd_autoteste ;;
  testar-tudo)    cmd_testar_tudo ;;
  token)          cmd_token ;;
  claude-local)   cmd_claude_local ;;
  configurar)     cmd_configurar ;;
  simular)        cmd_simular ;;
  producao)       cmd_producao ;;
  whatsapp)       cmd_whatsapp ;;
  pessoas)        cmd_pessoas ;;
  ativar|inativar) cmd_ativar_inativar ;;
  publicar-agora) cmd_publicar_agora ;;
  rodar-agora)    cmd_rodar_agora ;;
  previa)         cmd_previa ;;
esac
