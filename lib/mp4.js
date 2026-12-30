'use strict';
/* Lit la durée et les dimensions d'un MP4 ou d'un MOV, sans ffmpeg (boîtes moov > mvhd et moov > trak > tkhd). */
const fs = require('fs');

function boites(buf, debut, fin) {
  const out = [];
  let p = debut;
  while (p + 8 <= fin) {
    let taille = buf.readUInt32BE(p);
    const type = buf.toString('latin1', p + 4, p + 8);
    let entete = 8;
    if (taille === 1) { if (p + 16 > fin) break; taille = Number(buf.readBigUInt64BE(p + 8)); entete = 16; }
    if (taille === 0) taille = fin - p;
    if (taille < entete || p + taille > fin) break;
    out.push({ type, debut: p + entete, fin: p + taille });
    p += taille;
  }
  return out;
}

function lireMoov(fichier) {
  const fd = fs.openSync(fichier, 'r');
  try {
    const total = fs.fstatSync(fd).size;
    const tete = Buffer.alloc(16);
    let p = 0;
    while (p + 8 <= total) {
      fs.readSync(fd, tete, 0, 16, p);
      let taille = tete.readUInt32BE(0);
      const type = tete.toString('latin1', 4, 8);
      if (taille === 1) taille = Number(tete.readBigUInt64BE(8));
      if (taille === 0) taille = total - p;
      if (taille < 8) return null;
      if (type === 'moov') {
        if (taille > 64 * 1024 * 1024 || p + taille > total) return null;
        const b = Buffer.alloc(taille);
        fs.readSync(fd, b, 0, taille, p);
        return b;
      }
      p += taille;
    }
    return null;
  } finally { fs.closeSync(fd); }
}

/** @returns {{largeur:number, hauteur:number, duree:number}|null} dimensions affichées (rotation comprise), durée en s */
function infosVideo(fichier) {
  const b = lireMoov(fichier);
  if (!b) return null;
  let duree = 0, largeur = 0, hauteur = 0;
  for (const x of boites(b, 8, b.length)) {
    if (x.type === 'mvhd') {
      const v1 = b[x.debut] === 1;
      const echelle = b.readUInt32BE(x.debut + (v1 ? 20 : 12));
      const d = v1 ? Number(b.readBigUInt64BE(x.debut + 24)) : b.readUInt32BE(x.debut + 16);
      if (echelle) duree = d / echelle;
    } else if (x.type === 'trak') {
      const t = boites(b, x.debut, x.fin).find(y => y.type === 'tkhd');
      if (!t) continue;
      const m = t.debut + (b[t.debut] === 1 ? 52 : 40); // début de la matrice d'affichage
      const l = b.readUInt32BE(m + 36) / 65536, h = b.readUInt32BE(m + 40) / 65536;
      if (!l || !h || l * h <= largeur * hauteur) continue; // piste son, ou piste vidéo plus petite
      const tournee = b.readInt32BE(m) === 0 && b.readInt32BE(m + 4) !== 0; // quart de tour (vidéo de téléphone)
      largeur = Math.round(tournee ? h : l);
      hauteur = Math.round(tournee ? l : h);
    }
  }
  return largeur ? { largeur, hauteur, duree: Math.round(duree * 100) / 100 } : null;
}

module.exports = { infosVideo, boites };
