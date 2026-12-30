'use strict';
/* Photo en couverture : ajoutée à la fin d'un petit MP4 fabriqué ici, sans navigateur ni ffmpeg, puis envoyée au faux Buffer. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fauxBuffer } = require('./faux-buffer');

const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'postier-photo-'));
process.env.POSTIER_DONNEES = dossier;
const { boites, infosVideo } = require('../lib/mp4');
const { gabarit, ajouterPhoto, Impossible } = require('../lib/photo');

const u32 = (...v) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32BE(x, i * 4)); return b; };
const boite = (type, ...c) => { const d = Buffer.concat(c), e = Buffer.alloc(8); e.writeUInt32BE(d.length + 8, 0); e.write(type, 4, 'latin1'); return Buffer.concat([e, d]); };
const table = (type, ...l) => boite(type, u32(0, l.length, ...l.flat()));
const AVCC = Buffer.from([1, 100, 0, 51, 255, 225, 0, 3, 103, 1, 2, 1, 0, 2, 104, 9]);

/* 10 s à 25 images/s, rangées en deux morceaux, avec une piste son ; index à la fin, comme sur un téléphone. */
function mp4({ codec = 'avc1', tour = false } = {}) {
  const images = Array.from({ length: 250 }, (_, i) => Buffer.from([0, 0, 0, 2, 65, i])), son = Buffer.from('le son de la vidéo');
  const ftyp = boite('ftyp', Buffer.from('isom0000')), mdat = boite('mdat', ...images.slice(0, 100), son, ...images.slice(100));
  const ici = ftyp.length + 8, duree = (n, ...reste) => { const b = Buffer.alloc(n); for (const [p, v] of reste) b.writeInt32BE(v, p); return b; };
  const tkhd = boite('tkhd', duree(84, [20, 10000], ...(tour ? [[44, 65536], [52, -65536]] : [[40, 65536], [56, 65536]]), [76, 1080 * 65536], [80, 1920 * 65536]));
  const entree = boite(codec, duree(78, [24, 1080 << 16 | 1920]), boite('avcC', AVCC));
  const hdlr = t => boite('hdlr', Buffer.alloc(8), Buffer.from(t), Buffer.alloc(12));
  const video = boite('trak', tkhd, boite('mdia', boite('mdhd', duree(24, [12, 12800], [16, 128000])), hdlr('vide'), boite('minf', boite('stbl',
    boite('stsd', u32(0, 1), entree), table('stts', [250, 512]), table('stss', [1]), table('stsc', [1, 100, 1], [2, 150, 1]), boite('stsz', u32(0, 6, 250)), table('stco', [ici], [ici + 600 + son.length])))));
  const audio = boite('trak', boite('tkhd', duree(84, [20, 10000])), boite('mdia', boite('mdhd', duree(24, [12, 44100], [16, 441000])), hdlr('soun'), boite('minf', boite('stbl', table('stco', [ici + 600])))));
  return Buffer.concat([ftyp, mdat, boite('moov', boite('mvhd', duree(100, [12, 1000], [16, 10000])), video, audio)]);
}
const photo = n => ({ avcC: AVCC, images: Array.from({ length: n }, (_, i) => ({ cle: i === 0, data: Buffer.from([0, 0, 0, 2, 101, i]) })) });
const poser = (nom, o) => { const f = path.join(dossier, nom); fs.writeFileSync(f, mp4(o)); return f; };
/* Chemin dans l'arbre : « trak:1/mdia » = la deuxième piste. */
function lire(b, chemin) {
  let z = { debut: 0, fin: b.length };
  for (const c of chemin.split('/')) { const [type, i = 0] = c.split(':'); z = boites(b, z.debut, z.fin).filter(x => x.type === type)[i]; }
  return b.subarray(z.debut, z.fin);
}

test('la vidéo garde ses images et son son, et finit par la photo', () => {
  const source = poser('a.mp4'), sortie = path.join(dossier, 'b.mp4'), g = gabarit(source);
  assert.deepEqual(g, { largeur: 1080, hauteur: 1920, tour: 0, images: 13 });
  assert.equal(ajouterPhoto(source, sortie, photo(g.images)), 10.26);
  const b = fs.readFileSync(sortie), stbl = 'moov/trak/mdia/minf/stbl/';
  assert.deepEqual(boites(b, 0, b.length).map(x => x.type), ['ftyp', 'moov', 'mdat', 'mdat'], 'index en tête');
  assert.equal(infosVideo(sortie).duree, 10.52);
  const adresses = lire(b, stbl + 'stco');
  assert.deepEqual([...b.subarray(adresses.readUInt32BE(8), adresses.readUInt32BE(8) + 6)], [0, 0, 0, 2, 65, 0]);
  assert.deepEqual([...b.subarray(adresses.readUInt32BE(12), adresses.readUInt32BE(12) + 6)], [0, 0, 0, 2, 65, 100]);
  const fin = adresses.readUInt32BE(16);
  assert.deepEqual([...b.subarray(fin, fin + 19)], [0, 0, 0, 3, 103, 1, 2, 0, 0, 0, 2, 104, 9, 0, 0, 0, 2, 101, 0], 'réglages H.264, puis la photo');
  const son = lire(b, 'moov/trak:1/mdia/minf/stbl/stco').readUInt32BE(8);
  assert.equal(b.toString('utf8', son, son + 19), 'le son de la vidéo');
  const stsz = lire(b, stbl + 'stsz');
  assert.deepEqual([stsz.readUInt32BE(8), stsz.readUInt32BE(12), stsz.readUInt32BE(12 + 250 * 4), stsz.readUInt32BE(12 + 251 * 4)], [263, 6, 19, 6]);
  assert.deepEqual([...lire(b, stbl + 'stsc').subarray(-12)], [...u32(3, 13, 2)]);
  assert.deepEqual([...lire(b, stbl + 'stss')], [...u32(0, 2, 1, 251)]);
  assert.equal(lire(b, stbl + 'stsd').readUInt32BE(4), 2);
});

test('téléphone tourné reconnu, formats non gérés refusés', () => {
  assert.equal(gabarit(poser('t.mp4', { tour: true })).tour, 90);
  assert.throws(() => gabarit(poser('h.mp4', { codec: 'hvc1' })), Impossible);
  const coupe = path.join(dossier, 'coupe.mp4');
  fs.writeFileSync(coupe, mp4().subarray(0, 900));
  assert.throws(() => gabarit(coupe), Impossible);
});

test('la photo part comme couverture, et les copies en trop sont supprimées', async () => {
  const faux = await fauxBuffer();
  process.env.POSTIER_BUFFER = faux.url + '/mcp';
  const buffer = require('../lib/buffer'), envois = require('../lib/envois'), stock = require('../lib/stock');
  try {
    const r = await fetch(await buffer.commencerConnexion('http://localhost:4888/retour') + '&auto=1', { redirect: 'manual' });
    await buffer.finirConnexion(Object.fromEntries(new URL(r.headers.get('location')).searchParams));
    await buffer.canaux();
    const v = envois.importerVideo(poser('c.mp4')), filmer = async g => photo(g.images);
    await envois.mettrePhoto(v.id, filmer);
    const n = await envois.mettrePhoto(v.id, filmer);
    assert.equal(fs.readdirSync(stock.VIDEOS).length, 2, 'la première photo est remplacée');
    await assert.rejects(envois.mettrePhoto(n.id, filmer), /vidéo d’origine/);
    await assert.rejects(envois.mettrePhoto(v.id, async () => { throw new Error('non'); }), /non/);
    const e = envois.programmer({ videoId: n.id, texte: 'Bonjour', titre: 'Titre', date: new Date(Date.now() + 36e5).toISOString(), reseaux: stock.connexion.canaux.map(c => c.id) });
    assert.deepEqual(fs.readdirSync(stock.VIDEOS), [n.id + '.mp4'], 'l’originale ne sert plus');
    await envois.battement();
    assert.deepEqual(e.cibles.map(c => c.etat), ['programme', 'programme', 'programme']);
    assert.deepEqual(faux.posts.map(p => p.couverture), [10260, 10260, undefined]);
  } finally { faux.fermer(); }
});
test.after(() => setTimeout(() => { fs.rmSync(dossier, { recursive: true, force: true }); process.exit(); }, 100));
