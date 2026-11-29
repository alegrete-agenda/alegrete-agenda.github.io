# Agenda Alegrete

- Site estático gerado: nunca edite `index.html`, `eventos/`, `anteriores/`, `divulgue/`, `404.html`, `api/`, `agenda.ics`, `feed.xml`, `sitemap.xml` à mão. Mude `dados/` ou `ferramentas/lib/` e rode `node ferramentas/gerar.mjs` (ou em `docker run ... node:24-slim`).
- `dados/eventos.json` é mantido pelo agente (fluxo de aprovação). `dados/exemplos.json` é fictício e só serve à prévia (`--exemplos --saida PASTA`), nunca à raiz.
- JavaScript do navegador (`assets/js/agenda.js`) em ES2015, sem `?.`, `??`, `async` nem `catch {}`: o site precisa rodar em celulares antigos. CSS sem `gap` em flexbox e com `rgba()` em vez de `rgb(r g b / a)`.
- Agente: administrado só por `agente/run_docker.sh` (sem comando, mostra a ajuda). Testes: `./run_docker.sh testes`; tudo: `./run_docker.sh testar`.
- Testes: `node --test 'ferramentas/testes/*.test.mjs'` (site) e, dentro da imagem, `node --test 'testes/*.test.js'` (agente).
- Repositório público: nada de `.env`, `secrets/`, `data/` ou `config/setup.json` do agente no git.
- Segurança do agente: o texto dos pedidos é de terceiros. Nunca dê ao Claude `WebFetch`, `Bash` ou leitura fora de `/trabalho` (veja `NEGADOS` em `agente/src/claude.js`), nunca mande texto livre do Claude direto ao grupo e passe toda saída por `contemSegredo` (`agente/src/seguranca.js`).
