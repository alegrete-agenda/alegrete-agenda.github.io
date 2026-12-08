// QR Code em SVG para a página de pareamento (/whatsapp). Usa o gerador que
// já vem no qrcode-terminal, sem dependência nova.

import QRCode from 'qrcode-terminal/vendor/QRCode/index.js';
import QRErrorCorrectLevel from 'qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel.js';

/** SVG quadrado com margem de 4 módulos (a "zona de silêncio" do padrão). */
export function qrSvg(texto, tamanho = 320) {
  const qr = new QRCode(-1, QRErrorCorrectLevel.L);
  qr.addData(String(texto));
  qr.make();
  const n = qr.getModuleCount();
  const total = n + 8;
  let caminho = '';
  for (let l = 0; l < n; l += 1) {
    for (let c = 0; c < n; c += 1) {
      if (qr.isDark(l, c)) caminho += `M${c + 4} ${l + 4}h1v1h-1z`;
    }
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${tamanho}" height="${tamanho}" viewBox="0 0 ${total} ${total}" ` +
    `shape-rendering="crispEdges" role="img" aria-label="QR Code de pareamento">` +
    `<rect width="${total}" height="${total}" fill="#fff"/><path d="${caminho}" fill="#000"/></svg>`
  );
}
