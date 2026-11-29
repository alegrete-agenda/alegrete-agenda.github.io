# Agenda Alegrete

Calendário de eventos do município de Alegrete (RS), publicado em https://alegrete-agenda.github.io.

O repositório tem duas partes:

| Parte | O que é | Onde |
|---|---|---|
| Site | páginas estáticas geradas a partir de `dados/eventos.json`, servidas pelo GitHub Pages | raiz do repositório |
| Agente | serviço em Docker que recebe pedidos pelo WhatsApp, prepara cada evento com o Claude, pede aprovação aos operadores e publica no site | `agente/` |

## Como funciona

1. Qualquer pessoa manda o evento no grupo de divulgação do WhatsApp, do jeito que for mais fácil: texto, áudio, vídeo, foto do cartaz, PDF, documento ou link.
2. O agente junta as mensagens seguidas da mesma pessoa, transcreve áudios e vídeos (whisper.cpp, no próprio contêiner) e o Claude monta o rascunho do evento (nome, data, horário, local, categoria, valor, contato, cartaz).
3. Se faltar algo essencial (nome, data ou local), a pessoa recebe uma pergunta no grupo. Conversa comum do grupo é ignorada.
4. O rascunho vai, com o cartaz, a todos os operadores em conversa direta. Nada é publicado sem a aprovação de um operador: `aprovar 12`, `rejeitar 12 motivo`, `editar 12 hora de início 20h30`, ou em linguagem livre ("pode publicar o 12").
5. Aprovado, o agente grava o evento, gera as páginas, faz commit e envia ao GitHub; quem pediu recebe o link no grupo e os demais operadores são avisados.

Avisos de mudança ("o rodeio foi adiado para o dia 20") seguem o mesmo caminho e alteram o evento já publicado. Os operadores também podem alterar, adiar, cancelar, destacar e remover eventos e pedir mudanças no próprio site (`site trocar o texto da página Divulgue`), que o Claude prepara numa cópia separada e só vão ao ar com `confirmar site N`. A lista completa sai com `ajuda`.

## Site

- Funciona sem JavaScript: cada evento é uma página HTML completa. O JavaScript (ES2015, sem dependências) só acrescenta filtros (hoje, fim de semana, 7 dias, mês, categoria, gratuitos), busca e a visão de calendário.
- Pensado para celular primeiro, com tema claro e escuro, e compatível com navegadores de 2016 em diante (Safari 10, Chrome 49, Samsung Internet 5).
- Cada evento tem botões de Google Agenda, arquivo `.ics` (iPhone e outros), compartilhamento pelo WhatsApp, "Como chegar" e dados estruturados `schema.org/Event` para buscadores.
- Dados abertos: `api/eventos.json`, `agenda.ics` (assinatura de calendário) e `feed.xml` (RSS).
- Lighthouse na página inicial: 100 em desempenho, acessibilidade, boas práticas e SEO.

Gerar e testar localmente (Node 20 ou mais novo, ou Docker):

```bash
node ferramentas/gerar.mjs                          # gera o site na raiz a partir de dados/eventos.json
node ferramentas/gerar.mjs --verificar              # só valida os dados
node ferramentas/gerar.mjs --exemplos --saida /tmp/previa   # prévia com eventos fictícios
node --test 'ferramentas/testes/*.test.mjs'         # testes do gerador

# sem Node instalado:
docker run --rm -u "$(id -u):$(id -g)" -v "$PWD":/w -w /w node:24-slim node ferramentas/gerar.mjs
```

Textos fixos, categorias e cores ficam em `dados/site.json`; os modelos das páginas, em `ferramentas/lib/paginas.mjs`. As páginas na raiz (`index.html`, `eventos/`, `anteriores/`, `divulgue/` e afins) são geradas: não edite à mão.

## Agente

Tudo roda num contêiner só, sem depender de outro serviço da máquina: WhatsApp (dispositivo vinculado, biblioteca Baileys), Claude Code 2.1.332, whisper.cpp v1.9.6 (modelo `small`), ffmpeg e poppler. Administração pelo `agente/run_docker.sh` (sem comando, ele só mostra a ajuda).

```bash
cd agente
./run_docker.sh configurar        # passo a passo: Claude, GitHub, WhatsApp, grupos, operadores e modo
./run_docker.sh simular           # sobe em modo teste: nada vai ao GitHub; mensagens ao grupo vão só aos operadores
./run_docker.sh producao          # modo real (confere a permissão de envio no GitHub e pede confirmação)
./run_docker.sh testar            # placar OK/FALHA/PULO de tudo
```

| Comando | Faz |
|---|---|
| `up`, `rebuild`, `down`, `restart` (`start`), `stop` | constrói, testa e sobe; reconstrói do zero; para; recria com o `.env` atual |
| `status`, `logs [N]`, `check` | situação do contêiner e da app; logs; rota de saúde |
| `ambiente`, `testes`, `autoteste`, `testar-tudo` (`testar`) | verificações e testes (a suíte roda dentro da imagem) |
| `configurar [passo]` | `whatsapp`, `grupos`, `operadores`, `claude`, `github`, `modo`, `mostrar` ou uma variável avulsa |
| `whatsapp parear`, `whatsapp estado` | código de pareamento do número do agente e situação da conexão |
| `pessoas`, `ativar QUEM`, `inativar QUEM` | operadores (QUEM: número da lista, parte do nome ou telefone) |
| `token claude`, `token github` | credenciais em `agente/secrets/`, lidas sem eco e conferidas antes de gravar |
| `publicar-agora`, `previa` | regera e publica já; endereço da prévia local (`http://127.0.0.1:8098/previa/`) |

Credenciais:

- Claude: `claude setup-token` numa máquina com o Claude Code logado (assinatura) ou uma chave da API (`sk-ant-api...`). Modelo padrão `claude-opus-5-5`, esforço `medium` (ajustáveis em `configurar ALEGRETE_CLAUDE_MODELO` e `ALEGRETE_CLAUDE_ESFORCO`). Nos testes, cada análise de pedido com cartaz custou cerca de US$ 0,07 e cada mensagem livre de operador, cerca de US$ 0,02.
- GitHub: token fine-grained só deste repositório, com `Contents: Read and write`.
- WhatsApp: um chip dedicado à Agenda; o número entra como dispositivo conectado.

Resiliência: o contêiner sobe com reinício automático; cada mensagem é gravada em `data/estado.json` (gravação atômica, com cópia anterior) antes de ser processada, então uma queda não perde pedidos; falhas passageiras do Claude são repetidas; push recusado vira rebase e nova tentativa, e o que não sair é reenviado a cada 5 minutos. Uma rotina diária (após a meia-noite de Brasília) regera o site para "Hoje" mudar e os eventos que passaram irem para "Anteriores". Pedidos parados geram lembrete aos operadores.

Segurança contra mensagens maliciosas: qualquer membro do grupo escreve o que quiser, e o texto chega ao Claude. Por isso o Claude só lê a pasta de trabalho do pedido (`/trabalho`; segredos, estado, código e sistema ficam negados por regras de permissão do CLI), não tem acesso à rede (os links são baixados pelo agente, só de endereços públicos), a pergunta a quem enviou é montada por modelo fixo (nunca texto livre do Claude) e qualquer saída com formato de credencial bloqueia o pedido e alerta os operadores. Nada é publicado sem aprovação humana.

Dados que nunca vão para o repositório (ele é público): `agente/.env`, `agente/secrets/`, `agente/data/` e `agente/config/setup.json` (telefones dos operadores).

## Licença

Veja `LICENSE`.
