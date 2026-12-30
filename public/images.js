'use strict';
/* Page ouverte sans fenêtre par lib/images.js : lit la vidéo, dessine les instants demandés, renvoie une seule image. */
(async () => {
  const adresse = '/api/images/' + location.hash.slice(1);
  const rendre = (corps, type) => fetch(adresse, { method: 'PUT', headers: { 'X-Postier': '1', 'Content-Type': type }, body: corps });
  try {
    const d = await (await fetch(adresse)).json();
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
  } catch (e) { await rendre(JSON.stringify({ erreur: 'Ce navigateur ne sait pas lire ce format de vidéo.' }), 'application/json'); }
})();
