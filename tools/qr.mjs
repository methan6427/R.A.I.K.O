// A QR code as an SVG, from the encoder qrcode-terminal already brings along.

import QRCode from 'qrcode-terminal/vendor/QRCode/index.js';
import level from 'qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel.js';

export function qrSvg(text) {
  const qr = new QRCode(-1, level.M);
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  let path = '';
  for (let y = 0; y < count; y++) {
    for (let x = 0; x < count; x++) if (qr.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`;
  }
  // Scanners need a light border four modules wide.
  const size = count + 8;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="QR code"><path fill="#fff" d="M-4-4h${size}v${size}h-${size}z"/><path fill="#060914" d="${path}"/></svg>`;
}
