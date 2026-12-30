'use strict';
/* Met une photo en couverture. Buffer n'accepte pas d'image à part, seulement un instant de la vidéo : la photo est donc
   ajoutée une demi-seconde à la fin, et cet instant sert de couverture. La vidéo d'origine n'est pas recompressée ; seuls
   ses index (moov) sont réécrits. Les images H.264 de la photo sont fabriquées par le navigateur (lib/images.js). */
const fs = require('fs');
const { boites } = require('./mp4');

const DUREE = 0.5;
class Impossible extends Error {}
const refuser = () => { throw new Impossible('Le format de cette vidéo ne permet pas d’y ajouter une photo. Choisis plutôt une image de la vidéo, ou réexporte-la en MP4 (H.264).'); };

/* ---------------- Arbre des boîtes ---------------- */
const DOSSIERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts']);
const arbre = (b, debut, fin) => boites(b, debut, fin).map(x => DOSSIERS.has(x.type)
  ? { type: x.type, enfants: arbre(b, x.debut, x.fin) } : { type: x.type, data: Buffer.from(b.subarray(x.debut, x.fin)) });
function boite(type, ...corps) {
  const c = Buffer.concat(corps), t = Buffer.alloc(8);
  t.writeUInt32BE(c.length + 8); t.write(type, 4, 'latin1');
  return Buffer.concat([t, c]);
}
const ecrire = n => boite(n.type, ...(n.enfants ? n.enfants.map(ecrire) : [n.data]));
const trouver = (n, ...chemin) => chemin.reduce((x, type) => x && (x.enfants || []).find(e => e.type === type), n);
const u32 = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32BE(x, i * 4)); return b; };

/* mvhd et mdhd rangent échelle et durée au même endroit ; tkhd n'a que la durée. */
const v1 = d => d[0] === 1;
const echelle = d => d.readUInt32BE(v1(d) ? 20 : 12);
const lireDuree = (d, p0, p1) => v1(d) ? Number(d.readBigUInt64BE(p1)) : d.readUInt32BE(p0);
const poserDuree = (d, p0, p1, v) => { if (v1(d)) d.writeBigUInt64BE(BigInt(v), p1); else d.writeUInt32BE(v, p0); };

/* Tableau « version, nombre, lignes » de n entiers par ligne (stts, ctts, stsc, stss, stco). */
function lignes(noeud, n) {
  const d = noeud.data, total = d.readUInt32BE(4), out = [];
  if (d.length < 8 + total * n * 4) refuser();
  for (let i = 0; i < total; i++) out.push(Array.from({ length: n }, (_, j) => d.readUInt32BE(8 + (i * n + j) * 4)));
  return out;
}
const poserLignes = (noeud, l) => { noeud.data = Buffer.concat([noeud.data.subarray(0, 4), u32(l.length, ...l.flat())]); };

/* ---------------- Lecture ---------------- */
function lireFichier(b) {
  const haut = [];
  let p = 0;
  for (const x of boites(b, 0, b.length)) { haut.push({ type: x.type, debut: p, fin: x.fin, data: x.debut }); p = x.fin; }
  const moov = haut.filter(x => x.type === 'moov');
  if (p !== b.length || moov.length !== 1 || haut.some(x => x.type === 'moof')) refuser();
  const m = { type: 'moov', enfants: arbre(b, moov[0].data, moov[0].fin) };
  if (ecrire(m).length !== moov[0].fin - moov[0].debut || trouver(m, 'mvex')) refuser();
  const pistes = m.enfants.filter(t => t.type === 'trak' && (trouver(t, 'mdia', 'hdlr') || { data: '' }).data.toString('latin1', 8, 12) === 'vide');
  if (pistes.length !== 1) refuser();
  const table = trouver(pistes[0], 'mdia', 'minf', 'stbl'), stsd = trouver(table, 'stsd').data;
  const entree = boites(stsd, 8, stsd.length)[0];
  if (!entree || entree.type !== 'avc1') refuser();
  const details = boites(stsd, entree.debut + 78, entree.fin), avcC = details.find(x => x.type === 'avcC');
  if (!avcC || ![66, 77, 100].includes(stsd[avcC.debut + 1])) refuser(); // H.264 courant, 8 bits
  return { haut, moov: m, piste: pistes[0], table, stsd, entree, details };
}

/* Durée d'une image de la vidéo, la plus fréquente : la photo garde la même cadence. */
function cadence(temps, media) {
  const [, pas] = temps.reduce((a, b) => b[0] > a[0] ? b : a, [0, 0]);
  return pas >= media / 120 && pas <= media / 10 ? pas : Math.max(1, Math.round(media / 30));
}
/** Ce que le navigateur doit fabriquer : la taille des images enregistrées et le quart de tour appliqué à l'affichage. */
function gabarit(chemin) {
  const { piste, table, stsd, entree } = lireFichier(fs.readFileSync(chemin)), t = trouver(piste, 'tkhd').data, m = v1(t) ? 52 : 40;
  const media = echelle(trouver(piste, 'mdia', 'mdhd').data), a = t.readInt32BE(m), b = t.readInt32BE(m + 4), d = t.readInt32BE(m + 16);
  const tour = a > 0 && d > 0 ? 0 : a < 0 && d < 0 ? 180 : a === 0 && b > 0 ? 90 : a === 0 && b < 0 ? 270 : refuser();
  return { largeur: stsd.readUInt16BE(entree.debut + 24), hauteur: stsd.readUInt16BE(entree.debut + 26), tour, images: Math.round(DUREE * media / cadence(lignes(trouver(table, 'stts'), 2), media)) };
}

/* ---------------- Écriture ---------------- */
/** @param {{avcC: Buffer, images: {cle: boolean, data: Buffer}[]}} photo @returns {number} instant de la photo, en secondes */
function ajouterPhoto(source, dest, photo) {
  const b = fs.readFileSync(source), f = lireFichier(b), { moov, piste, table } = f;
  if (!photo.images.length || !photo.images[0].cle) refuser();
  const mvhd = trouver(moov, 'mvhd').data, tkhd = trouver(piste, 'tkhd').data, mdhd = trouver(piste, 'mdia', 'mdhd').data;
  const film = echelle(mvhd), media = echelle(mdhd), n = photo.images.length;
  const dureeFilm = lireDuree(mvhd, 16, 24), dureePiste = lireDuree(tkhd, 20, 28);

  // Les réglages H.264 de la photo voyagent aussi dans sa première image, pour les lecteurs qui ne lisent que les premiers.
  const c = photo.avcC, reglages = [];
  let p = 5;
  for (const masque of [31, 255]) for (let i = c[p++] & masque; i > 0; i--) { const t = c.readUInt16BE(p); reglages.push(u32(t), c.subarray(p + 2, p + 2 + t)); p += 2 + t; }
  const images = photo.images.map((x, i) => i ? x.data : Buffer.concat([...reglages, x.data]));

  // Durées. Si le son dépasse l'image, la dernière image tient jusqu'à la fin du son, puis vient la photo.
  const stts = trouver(table, 'stts'), temps = lignes(stts, 2), dureeMedia = temps.reduce((s, [q, d]) => s + q * d, 0), pas = cadence(temps, media), ajout = n * pas / media;
  const elst = trouver(piste, 'edts', 'elst');
  let departMedia = null;
  if (elst) {
    const d = elst.data, large = v1(d), pasL = large ? 20 : 12, q = d.readUInt32BE(4), o = 8 + (q - 1) * pasL;
    if (!q || d.length < 8 + q * pasL) refuser();
    const duree = large ? Number(d.readBigUInt64BE(o)) : d.readUInt32BE(o);
    departMedia = large ? Number(d.readBigInt64BE(o + 8)) : d.readInt32BE(o + 4);
    // Fin coupée par le montage : la photo tomberait dans la partie cachée.
    if (departMedia < 0 || (dureeMedia - departMedia) / media - duree / film > 0.1) refuser();
    const fin = duree + Math.max(0, dureeFilm - dureePiste) + Math.round(film * ajout);
    if (large) d.writeBigUInt64BE(BigInt(fin), o); else d.writeUInt32BE(fin, o);
  }
  const attente = Math.round(Math.max(0, dureeFilm - dureePiste) * media / film);
  const derniere = temps[temps.length - 1];
  if (attente) { if (--derniere[0] === 0) temps.pop(); temps.push([1, derniere[1] + attente]); }
  temps.push([n, pas]);
  poserLignes(stts, temps);
  const ctts = trouver(table, 'ctts');
  if (ctts) { const l = lignes(ctts, 2); l.push([n, departMedia === null ? l[0][1] : departMedia]); poserLignes(ctts, l); }
  const debut = Math.max(dureeFilm, dureePiste), fin = debut + Math.round(film * ajout);
  poserDuree(mvhd, 16, 24, fin); poserDuree(tkhd, 20, 28, fin); poserDuree(mdhd, 16, 24, dureeMedia + attente + n * pas);

  // Tailles, images clés, groupes, et une deuxième description H.264.
  const stsz = trouver(table, 'stsz');
  if (!stsz) refuser();
  const fixe = stsz.data.readUInt32BE(4), total = stsz.data.readUInt32BE(8);
  stsz.data = Buffer.concat([stsz.data.subarray(0, 4), u32(0, total + n), fixe ? u32(...Array(total).fill(fixe)) : stsz.data.subarray(12, 12 + total * 4), u32(...images.map(x => x.length))]);
  const stss = trouver(table, 'stss');
  if (stss) poserLignes(stss, [...lignes(stss, 1), ...photo.images.flatMap((x, i) => x.cle ? [[total + 1 + i]] : [])]);
  table.enfants = table.enfants.filter(x => x.type !== 'sdtp'); // facultatif, et une ligne par image
  const { stsd, entree, details } = f, sortes = stsd.readUInt32BE(4);
  const nouvelle = boite('avc1', stsd.subarray(entree.debut, entree.debut + 78), boite('avcC', c), ...details.filter(x => x.type === 'colr' || x.type === 'pasp').map(x => stsd.subarray(x.debut - 8, x.fin)));
  trouver(table, 'stsd').data = Buffer.concat([stsd.subarray(0, 4), u32(sortes + 1), stsd.subarray(8), nouvelle]);
  const place = trouver(table, 'stco') || trouver(table, 'co64'), stsc = trouver(table, 'stsc');
  if (!place) refuser();
  const large = place.type === 'co64', morceaux = place.data.readUInt32BE(4);
  poserLignes(stsc, [...lignes(stsc, 3), [morceaux + 1, n, sortes + 1]]);
  place.data = Buffer.concat([place.data.subarray(0, 4), u32(morceaux + 1), place.data.subarray(8, 8 + morceaux * (large ? 8 : 4)), Buffer.alloc(large ? 8 : 4)]);

  // Index en tête (demandé par Instagram), puis la vidéo d'origine, puis la photo : chaque adresse suit son bloc.
  const reste = f.haut.filter(x => !['moov', 'free', 'skip', 'wide'].includes(x.type)), tete = reste.filter(x => x.type === 'ftyp'), suite = reste.filter(x => x.type !== 'ftyp');
  const taille = l => l.reduce((s, x) => s + x.fin - x.debut, 0);
  let ici = taille(tete) + ecrire(moov).length;
  for (const x of suite) { x.decalage = ici - x.debut; ici += x.fin - x.debut; }
  for (const t of moov.enfants.filter(x => x.type === 'trak')) {
    const tb = trouver(t, 'mdia', 'minf', 'stbl'), o = trouver(tb, 'stco') || trouver(tb, 'co64');
    if (!o) continue;
    const g = o.type === 'co64', q = o.data.readUInt32BE(4) - (t === piste ? 1 : 0), poser = (i, v) => g ? o.data.writeBigUInt64BE(BigInt(v), 8 + i * 8) : o.data.writeUInt32BE(v, 8 + i * 4);
    for (let i = 0; i < q; i++) {
      const v = g ? Number(o.data.readBigUInt64BE(8 + i * 8)) : o.data.readUInt32BE(8 + i * 4), x = suite.find(y => v >= y.debut && v < y.fin) || refuser();
      poser(i, v + x.decalage);
    }
    if (t === piste) poser(q, ici + 8);
  }
  const morceau = x => b.subarray(x.debut, x.fin);
  fs.writeFileSync(dest, Buffer.concat([...tete.map(morceau), ecrire(moov), ...suite.map(morceau), boite('mdat', ...images)]));
  return Math.round((debut / film + ajout / 2) * 1000) / 1000;
}

module.exports = { gabarit, ajouterPhoto, Impossible, DUREE };
