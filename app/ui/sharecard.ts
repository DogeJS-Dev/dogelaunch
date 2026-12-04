/** A ready-made picture for a new coin (1200 × 630, drawn here in the browser) and a link to post it on X. */
const W = 1200;
const H = 630;

function load(src: string): Promise<HTMLImageElement | null> {
  return new Promise((res) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => res(null);
    i.src = src;
  });
}

export async function shareCardBlob(o: { symbol: string; name: string; picUrl: string | null; link: string }): Promise<Blob | null> {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d');
  if (!x) return null;
  // yellow with rays
  x.fillStyle = '#FDC606';
  x.fillRect(0, 0, W, H);
  x.save();
  x.translate(330, H / 2);
  x.fillStyle = 'rgba(255,255,255,.34)';
  for (let i = 0; i < 18; i++) {
    x.rotate((Math.PI * 2) / 18);
    x.beginPath();
    x.moveTo(0, 0);
    x.lineTo(1600, -140);
    x.lineTo(1600, 140);
    x.closePath();
    x.fill();
  }
  x.restore();
  // the coin
  const R = 190;
  const cx = 330;
  const cy = H / 2;
  x.fillStyle = '#2F220C';
  x.beginPath();
  x.arc(cx + 12, cy + 12, R + 10, 0, Math.PI * 2);
  x.fill();
  x.beginPath();
  x.arc(cx, cy, R + 10, 0, Math.PI * 2);
  x.fill();
  const pic = o.picUrl ? await load(o.picUrl) : null;
  x.save();
  x.beginPath();
  x.arc(cx, cy, R, 0, Math.PI * 2);
  x.clip();
  if (pic) {
    const s = Math.max((R * 2) / pic.naturalWidth, (R * 2) / pic.naturalHeight);
    x.imageSmoothingQuality = 'high';
    x.drawImage(pic, cx - (pic.naturalWidth * s) / 2, cy - (pic.naturalHeight * s) / 2, pic.naturalWidth * s, pic.naturalHeight * s);
  } else {
    x.fillStyle = '#FFFBEF';
    x.fillRect(cx - R, cy - R, R * 2, R * 2);
    x.fillStyle = '#2F220C';
    x.font = '900 220px Montserrat, "Arial Black", sans-serif';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText(Array.from(o.symbol)[0] ?? '?', cx, cy + 12);
  }
  x.restore();
  // words
  x.textAlign = 'left';
  x.textBaseline = 'alphabetic';
  x.fillStyle = '#2F220C';
  let size = 120;
  x.font = `900 ${size}px Montserrat, "Arial Black", sans-serif`;
  while (x.measureText(o.symbol).width > 560 && size > 50) {
    size -= 6;
    x.font = `900 ${size}px Montserrat, "Arial Black", sans-serif`;
  }
  x.fillText(o.symbol, 590, 250);
  x.font = '900 64px Montserrat, "Arial Black", sans-serif';
  x.fillText('is live!', 590, 330);
  x.fillStyle = '#B4136A';
  x.font = '700 44px "Comic Sans MS", "Comic Neue", "Chalkboard SE", cursive';
  x.fillText('wow. such launch.', 590, 400);
  x.fillStyle = '#2F220C';
  x.font = '600 30px Figtree, system-ui, sans-serif';
  let nm = o.name;
  while (x.measureText(nm).width > 560 && nm.length > 4) nm = nm.slice(0, -2);
  x.fillText(nm === o.name ? nm : nm + '…', 590, 455);
  // the brand strip
  x.fillStyle = '#2F220C';
  x.fillRect(0, H - 84, W, 84);
  const logo = await load('../../images/dogelaunch-icon.webp');
  if (logo) {
    x.save();
    x.beginPath();
    x.arc(64, H - 42, 28, 0, Math.PI * 2);
    x.clip();
    x.drawImage(logo, 36, H - 70, 56, 56);
    x.restore();
  }
  x.font = '900 36px Montserrat, "Arial Black", sans-serif';
  x.fillStyle = '#fff';
  x.fillText('DOGE', 108, H - 29);
  x.fillStyle = '#FDC606';
  x.fillText('LAUNCH', 108 + x.measureText('DOGE').width, H - 29);
  x.fillStyle = '#fff';
  x.font = '600 24px Figtree, system-ui, sans-serif';
  x.textAlign = 'right';
  x.fillText('dogejs.com/os/dogelaunch · fun coins, no promised value', W - 36, H - 32);
  return new Promise((res) => c.toBlob((b) => res(b), 'image/png'));
}

export function xPostUrl(symbol: string, link: string): string {
  return 'https://x.com/intent/post?text=' + encodeURIComponent(`I just launched ${symbol} on DogeLaunch. Much coin. Very wow.`) + '&url=' + encodeURIComponent(link);
}
