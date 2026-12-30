'use strict';
/* Essais du planning contre le faux Buffer. Aucun accès à Internet, aucune donnée réelle : dossier temporaire. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fauxBuffer } = require('./faux-buffer');

const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'postier-'));
process.env.POSTIER_DONNEES = dossier;

/* MP4 minimal : ftyp + moov (mvhd + une piste 1080x1920). */
function mp4({ l = 1080, h = 1920, duree = 12 } = {}) {
  const boite = (type, ...c) => { const d = Buffer.concat(c), e = Buffer.alloc(8); e.writeUInt32BE(d.length + 8, 0); e.write(type, 4, 'latin1'); return Buffer.concat([e, d]); };
  const mvhd = Buffer.alloc(100); mvhd.writeUInt32BE(1000, 12); mvhd.writeUInt32BE(duree * 1000, 16);
  const tkhd = Buffer.alloc(84); tkhd.writeInt32BE(65536, 40); tkhd.writeUInt32BE(l * 65536, 76); tkhd.writeUInt32BE(h * 65536, 80);
  return Buffer.concat([boite('ftyp', Buffer.from('isom0000')), boite('moov', boite('mvhd', mvhd), boite('trak', boite('tkhd', tkhd)))]);
}
const source = path.join(dossier, 'ma vidéo.mp4');
fs.writeFileSync(source, mp4());

let faux, buffer, envois, stock;
const dans = min => new Date(Date.now() + min * 60000).toISOString();
const ids = () => stock.connexion.canaux.map(c => c.id);
const poser = (o = {}) => envois.programmer({ videoId: envois.importerVideo(source).id, texte: 'Bonjour', titre: 'Mon titre', date: dans(60), reseaux: ids(), ...o });

test.before(async () => {
  faux = await fauxBuffer();
  process.env.POSTIER_BUFFER = faux.url + '/mcp';
  buffer = require('../lib/buffer'); envois = require('../lib/envois'); stock = require('../lib/stock');
});
test.after(() => { faux.fermer(); setTimeout(() => { fs.rmSync(dossier, { recursive: true, force: true }); process.exit(); }, 100); });

test('connexion en un clic, puis liste des réseaux', async () => {
  const retour = 'http://localhost:4888/retour';
  const url = await buffer.commencerConnexion(retour);
  const r = await fetch(url + '&auto=1', { redirect: 'manual' });
  const suite = Object.fromEntries(new URL(r.headers.get('location')).searchParams);
  await assert.rejects(buffer.finirConnexion({ ...suite, state: 'faux' }), /expiré/);
  await buffer.finirConnexion(suite);
  await buffer.compte();
  assert.equal((await buffer.canaux()).length, 3);
});

test('jeton refusé : renouvelé une seule fois, même avec des demandes simultanées', async () => {
  faux.acces.clear();
  await Promise.all([buffer.canaux(), buffer.canaux(), buffer.compte()]);
  assert.equal(faux.renouveler.size, 1);
  assert.ok(buffer.connecte());
});

test('une vidéo part sur les trois réseaux, avec les bons réglages, et une seule fois', async () => {
  const e = poser({ textes: { [ids()[0]]: 'Texte TikTok' }, ia: true });
  await envois.battement();
  assert.deepEqual(e.cibles.map(c => c.etat), ['programme', 'programme', 'programme']);
  const [tt, ig, yt] = ids().map(id => faux.posts.find(p => p.channelId === id));
  assert.equal(tt.text, 'Texte TikTok');
  assert.deepEqual(tt.metadata, { tiktok: { isAiGenerated: true } });
  assert.equal(ig.metadata.instagram.type, 'reel');
  assert.equal(yt.metadata.youtube.type, 'short');
  assert.equal(yt.dueAt, e.date);
  assert.equal(faux.appels.filter(a => a === 'upload_asset').length, 1);
  assert.equal(fs.readdirSync(stock.VIDEOS).length, 0, 'la copie locale est supprimée');
  await envois.battement();
  assert.equal(faux.posts.length, 3);
});

test('couverture : envoyée là où Buffer l’accepte, sinon le réseau choisit', async () => {
  const e = poser({ couverture: 3.25, texte: 'Avec couverture' });
  await envois.battement();
  const [tt, ig, yt] = ids().map(id => faux.posts.find(p => p.channelId === id && p.text === 'Avec couverture'));
  assert.deepEqual([tt.couverture, ig.couverture, yt.couverture], [3250, 3250, undefined]);
  await envois.annuler(e.id);
  assert.equal(poser({ reseaux: [ids()[0]] }).couverture, 1, 'par défaut, une image après le tout début');
  await envois.annuler(envois.envois.at(-1).id);
  assert.throws(() => poser({ couverture: 40 }), /entre 0 et 12 secondes/);
});

test('hashtags : cinq au plus sur Instagram, sans gêner les autres', async () => {
  const six = 'Regarde #a #bé #c_1 #d #e #f https://exemple.fr/page#ancre';
  assert.throws(() => poser({ texte: six }), /Instagram : 6 hashtags/);
  await envois.annuler(poser({ texte: six, textes: { [ids()[1]]: 'Regarde #a #b' } }).id);
});

test('déplacer puis annuler', async () => {
  const e = envois.envois[0], date = dans(300);
  await envois.deplacer(e.id, date);
  assert.ok(faux.posts.every(p => p.dueAt === date));
  await envois.annuler(e.id);
  assert.equal(faux.posts.length, 0);
  assert.equal(envois.envois.length, 0);
});

test('réponse perdue pendant l’envoi : le post est retrouvé, jamais doublé', async () => {
  faux.panne = 'create_post';
  const e = poser({ reseaux: [ids()[0]] });
  await envois.battement();
  assert.equal(e.cibles[0].etat, 'envoi');
  envois.reprendre();
  await envois.battement();
  assert.equal(e.cibles[0].etat, 'programme');
  assert.equal(faux.posts.length, 1);
  await envois.annuler(e.id);
});

test('file pleine : la suite attend, puis part quand une place se libère', async () => {
  stock.connexion.compte.attenteMax = faux.attenteMax = 2;
  const liste = [1, 2, 3].map(i => poser({ reseaux: [ids()[0]], date: dans(60 * i), texte: 'n' + i }));
  await envois.battement();
  assert.deepEqual(liste.map(e => e.cibles[0].etat), ['programme', 'programme', 'attente']);
  await envois.annuler(liste[0].id);
  await envois.battement();
  assert.equal(liste[2].cibles[0].etat, 'programme');
  await envois.annuler(liste[1].id); await envois.annuler(liste[2].id);
  stock.connexion.compte.attenteMax = faux.attenteMax = 10;
});

test('après l’heure : publié, ou échec avec le message du réseau', async () => {
  const e = poser({ reseaux: ids().slice(0, 2) });
  await envois.battement();
  Object.assign(faux.posts[0], { status: 'sent', externalLink: 'https://exemple.test/v/1' });
  Object.assign(faux.posts[1], { status: 'error', error: { message: 'Compte à reconnecter' } });
  await envois.actualiser();
  assert.deepEqual(e.cibles.map(c => c.etat), ['publie', 'echec']);
  assert.equal(e.cibles[0].lien, 'https://exemple.test/v/1');
  assert.equal(e.cibles[1].message, 'Compte à reconnecter');
  await assert.rejects(envois.deplacer(e.id, dans(90)), /déjà parti/);
  await envois.annuler(e.id);
  assert.equal(faux.posts.length, 2, 'ce qui est parti ne bouge plus chez Buffer');
});

test('refus clairs avant tout envoi', () => {
  assert.throws(() => poser({ date: dans(-5) }), /futur/);
  assert.throws(() => poser({ reseaux: [] }), /au moins un réseau/);
  assert.throws(() => poser({ titre: '' }), /titre/);
  assert.throws(() => poser({ texte: 'a'.repeat(2300) }), /2200/);
  assert.throws(() => envois.importerVideo(path.join(dossier, 'absente.mp4')), /introuvable/);
  const faussaire = path.join(dossier, 'fausse.mp4'); fs.writeFileSync(faussaire, 'pas une vidéo');
  assert.throws(() => envois.importerVideo(faussaire), /lisible/);
});
