'use strict';
/* Page ouverte sans fenêtre par lib/images.js : dessine les instants demandés d'une vidéo sur une seule image, ou
   transforme une photo en quelques images de vidéo. */
/* Photo affichée en entier ; si ses proportions diffèrent de la vidéo, elle est posée sur une version floue d'elle-même. */
function cadrer(photo, { largeur, hauteur, tour }) {
  const c = document.createElement('canvas'), x = c.getContext('2d'), couche = tour % 180 === 90, l = couche ? hauteur : largeur, h = couche ? largeur : hauteur;
  c.width = largeur; c.height = hauteur;
  // La vidéo est tournée à l'affichage : la photo est enregistrée tournée dans l'autre sens.
  x.translate(largeur / 2, hauteur / 2); x.rotate(-tour * Math.PI / 180); x.translate(-l / 2, -h / 2);
  const poser = e => x.drawImage(photo, (l - photo.width * e) / 2, (h - photo.height * e) / 2, photo.width * e, photo.height * e);
  const dedans = Math.min(l / photo.width, h / photo.height), plein = Math.max(l / photo.width, h / photo.height);
  x.fillStyle = '#000'; x.fillRect(0, 0, l, h);
  x.imageSmoothingQuality = 'high';
  if (plein / dedans < 1.03) poser(plein); // à un cheveu près : on remplit, sans bord
  else { x.filter = `blur(${Math.round(l / 25)}px) brightness(.6)`; poser(plein * 1.15); x.filter = 'none'; poser(dedans); }
  return x.getImageData(0, 0, largeur, hauteur).data;
}
/* Couleurs converties ici (BT.709, celles des vidéos HD) : le résultat ne dépend pas du navigateur. */
function enYuv(p, l, h) {
  const y = new Uint8Array(l * h * 3 / 2), u = l * h, v = u + u / 4;
  for (let j = 0; j < h; j++) for (let i = 0; i < l; i++) { const k = (j * l + i) * 4; y[j * l + i] = 16.5 + 0.18259 * p[k] + 0.61423 * p[k + 1] + 0.06201 * p[k + 2]; }
  for (let j = 0; j < h; j += 2) for (let i = 0; i < l; i += 2) {
    let r = 0, g = 0, b = 0;
    for (const k of [j * l + i, j * l + i + 1, (j + 1) * l + i, (j + 1) * l + i + 1]) { r += p[k * 4]; g += p[k * 4 + 1]; b += p[k * 4 + 2]; }
    const q = (j / 2) * (l / 2) + i / 2;
    y[u + q] = 128.5 + (-0.10064 * r - 0.33857 * g + 0.43922 * b) / 4;
    y[v + q] = 128.5 + (0.43922 * r - 0.39894 * g - 0.04027 * b) / 4;
  }
  return y;
}
const base64 = o => { let s = ''; for (let i = 0; i < o.length; i += 32768) s += String.fromCharCode(...o.subarray(i, i + 32768)); return btoa(s); };
async function filmer(photo, d) {
  const { largeur: l, hauteur: h } = d, yuv = enYuv(cadrer(photo, d), l, h), images = [];
  let avcC = null, souci = null;
  const e = new VideoEncoder({
    output(k, infos) {
      const o = new Uint8Array(k.byteLength); k.copyTo(o);
      images.push({ cle: k.type === 'key', data: base64(o) });
      if (infos && infos.decoderConfig && infos.decoderConfig.description) avcC = base64(new Uint8Array(infos.decoderConfig.description));
    },
    error(x) { souci = x; }
  });
  e.configure({ codec: 'avc1.640033', width: l, height: h, bitrate: 4e7, framerate: 30, avc: { format: 'avc' }, hardwareAcceleration: 'prefer-software' });
  for (let i = 0; i < d.images; i++) {
    const f = new VideoFrame(yuv, { format: 'I420', codedWidth: l, codedHeight: h, timestamp: Math.round(i * 1e6 / 30), colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false } });
    e.encode(f, { keyFrame: i === 0 }); f.close();
  }
  await e.flush();
  if (souci || !avcC) throw souci || new Error('H.264');
  return { avcC, images };
}

(async () => {
  const adresse = '/api/images/' + location.hash.slice(1);
  const rendre = (corps, type) => fetch(adresse, { method: 'PUT', headers: { 'X-Postier': '1', 'Content-Type': type }, body: corps });
  try {
    const d = await (await fetch(adresse)).json();
    if (d.photo) {
      const photo = await createImageBitmap(await (await fetch(d.photo)).blob()).catch(() => null);
      if (!photo) return await rendre(JSON.stringify({ erreur: 'Cette photo n’est pas lisible. Utilise une image JPEG, PNG ou WebP.' }), 'application/json');
      return await rendre(JSON.stringify(await filmer(photo, d).catch(() => ({ erreur: 'Edge ou Chrome n’arrive pas à ajouter cette photo. Mets-le à jour, ou choisis une image de la vidéo.' }))), 'application/json');
    }
    const v = document.createElement('video');
    v.muted = true; v.preload = 'auto';
    v.src = URL.createObjectURL(await (await fetch(d.video)).blob());
    const attendre = quoi => new Promise((ok, non) => { v.addEventListener(quoi, ok, { once: true }); v.addEventListener('error', () => non(new Error('format')), { once: true }); });
    await attendre('loadeddata');
    const n = d.instants.length, l = v.videoWidth, h = v.videoHeight;
    const colonnes = n === 1 ? 1 : Math.min(n, l > h ? 4 : 6), rangs = Math.ceil(n / colonnes), marge = n === 1 ? 0 : 6;
    const e = Math.min(d.largeur / colonnes / l, d.hauteur / rangs / h, 1), cl = Math.round(l * e), ch = Math.round(h * e);
    const c = document.createElement('canvas');
    c.width = colonnes * (cl + marge) - marge; c.height = rangs * (ch + marge) - marge;
    const x = c.getContext('2d');
    x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height);
    for (let i = 0; i < n; i++) {
      const fini = attendre('seeked');
      v.currentTime = Math.min(d.instants[i], Math.max(v.duration - 0.03, 0));
      await fini;
      const px = (i % colonnes) * (cl + marge), py = Math.floor(i / colonnes) * (ch + marge);
      x.drawImage(v, px, py, cl, ch);
      if (n === 1) continue;
      const t = d.instants[i].toFixed(1).replace('.', ',') + ' s';
      x.font = '600 17px "Segoe UI", sans-serif';
      const lt = x.measureText(t).width + 16;
      x.fillStyle = '#000c'; x.fillRect(px, py, lt, 27); x.fillStyle = '#fff'; x.fillText(t, px + 8, py + 19);
    }
    await rendre(await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.82)), 'image/jpeg');
  } catch (e) { await rendre(JSON.stringify({ erreur: 'Edge et Chrome ne savent pas lire le format de cette vidéo.' }), 'application/json'); }
})();
