# Agente da Agenda Alegrete. Contexto de build: a RAIZ do repositório
# (o agente usa ferramentas/ do próprio site para validar e gerar páginas):
#   docker build -f agente/Dockerfile -t agenda-alegrete-agente .

# ---------------------------------------------------------------- transcrição
FROM debian:bookworm-slim AS whisper
ARG WHISPER_VERSAO=v1.9.6
ARG WHISPER_MODELO=small
RUN apt-get update \
 && apt-get install -y --no-install-recommends build-essential cmake git ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
# Versão fixa (tag), nunca o ramo principal: o build não muda sozinho com o tempo.
RUN git clone --depth 1 --branch "${WHISPER_VERSAO}" https://github.com/ggml-org/whisper.cpp /src
RUN cmake -S /src -B /src/build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
      -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_EXAMPLES=ON -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF \
 && cmake --build /src/build -j"$(nproc)" --target whisper-cli \
 && cp /src/build/bin/whisper-cli /whisper-cli
RUN curl -fsSL -o /modelo.bin "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${WHISPER_MODELO}.bin" \
 && test "$(stat -c %s /modelo.bin)" -gt 50000000

# ---------------------------------------------------------------- agente
FROM node:24-bookworm-slim
ARG CLAUDE_CODE_VERSAO=2.1.332
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg git poppler-utils unzip ca-certificates curl tini \
 && rm -rf /var/lib/apt/lists/*
COPY --from=whisper /whisper-cli /opt/whisper/whisper-cli
COPY --from=whisper /modelo.bin /opt/whisper/modelo.bin
RUN npm install -g --no-audit --no-fund "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSAO}" \
 && claude --version

# Única pasta que o Claude pode ler e gravar (claude.js nega o resto).
RUN mkdir -p /trabalho && chmod 1777 /trabalho

WORKDIR /app/agente
COPY agente/package.json agente/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY ferramentas /app/ferramentas
COPY agente/src ./src
COPY agente/testes ./testes

# Sem USER fixo: o run_docker.sh roda com --user do hospedeiro (no Docker
# rootless, um USER numérico viraria subuid sem escrita em /data).
ENV HOME=/tmp ALEGRETE_DADOS=/data NODE_ENV=production
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8080/healthz || exit 1
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "src/index.js"]
