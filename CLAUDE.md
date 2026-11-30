# Agenda Alegrete

- Site estático gerado: nunca edite `index.html`, `es/`, `en/`, `eventos/`, `anteriores/`, `divulgue/`, `404.html`, `api/`, `agenda.ics`, `feed.xml`, `sitemap.xml` à mão. Mude `dados/` ou `ferramentas/lib/` e rode `node ferramentas/gerar.mjs` (ou em `docker run --rm --user "$(id -u):$(id -g)" -v "$PWD":/app -w /app node:24-slim node ferramentas/gerar.mjs`; sem `--user`, as páginas geradas ficam com dono root).
- `dados/eventos.json` é mantido pelo agente (fluxo de aprovação). `dados/exemplos.json` é fictício e só serve à prévia (`--exemplos --saida PASTA`), nunca à raiz.
- JavaScript do navegador (`assets/js/agenda.js`) em ES2015, sem `?.`, `??`, `async` nem `catch {}`: o site precisa rodar em celulares antigos. CSS sem `gap` em flexbox e com `rgba()` em vez de `rgb(r g b / a)`.
- Agente: administrado só por `agente/run_docker.sh` (sem comando, mostra a ajuda). Testes: `./run_docker.sh testes`; tudo: `./run_docker.sh testar`.
- Testes: `node --test 'ferramentas/testes/*.test.mjs'` (site) e, dentro da imagem, `node --test 'testes/*.test.js'` (agente).
- Repositório público: nada de `.env`, `secrets/`, `data/` ou `config/setup.json` do agente no git.
- Segurança do agente: o texto dos pedidos é de terceiros. Nunca dê ao Claude `WebFetch`, `Bash` ou leitura fora de `/trabalho` (veja `NEGADOS` em `agente/src/claude.js`), nunca mande texto livre do Claude direto ao grupo e passe toda saída por `contemSegredo` (`agente/src/seguranca.js`).
- Site trilíngue: português na raiz, espanhol em `es/` e inglês em `en/`. Textos da interface e formatos de data ficam em `ferramentas/lib/i18n.mjs` (as três línguas com as mesmas chaves; um teste confere). O conteúdo dos eventos vem traduzido pelo agente no campo `traducoes` (`es`, `en`); o que faltar aparece no original em português, marcado com `lang="pt-BR"`.
- Identidade visual: a do alegrete.org (azul-marinho `#0b2d4f`, papel `#fbf8f1`, vermelho `#a82921`, dourado `#f4b94e`, Fraunces nos títulos e Archivo no texto, ambas hospedadas em `assets/fonts/`).
