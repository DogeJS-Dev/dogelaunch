import qrcode from 'qrcode-generator';

const QUIET = 4;

/** QR code as an SVG string (dark modules as one path, white background with a quiet zone). */
export function qrSvg(text: string, label: string): string {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  let path = '';
  for (let r = 0; r < n; r++) {
    let c = 0;
    while (c < n) {
      if (!qr.isDark(r, c)) {
        c++;
        continue;
      }
      const start = c;
      while (c < n && qr.isDark(r, c)) c++;
      path += `M${start + QUIET} ${r + QUIET}h${c - start}v1h${-(c - start)}z`;
    }
  }
  const total = n + QUIET * 2;
  const safe = label.replace(/[<>&"]/g, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="${safe}"><rect width="${total}" height="${total}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

/** The same QR code as a PNG (white background, quiet zone), `px` pixels square. Resolves null where canvas is not available. */
export function qrPngBlob(text: string, px = 1024): Promise<Blob | null> {
  try {
    const qr = qrcode(0, 'M');
    qr.addData(text, 'Byte');
    qr.make();
    const n = qr.getModuleCount();
    const total = n + QUIET * 2;
    const scale = Math.max(1, Math.floor(px / total));
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = total * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) return Promise.resolve(null);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect((c + QUIET) * scale, (r + QUIET) * scale, scale, scale);
    return new Promise((res) => canvas.toBlob((b) => res(b), 'image/png'));
  } catch {
    return Promise.resolve(null);
  }
}
