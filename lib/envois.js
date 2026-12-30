'use strict';
/* Le planning. Un envoi = une vidéo, une date, et une cible par réseau.
   États d'une cible :
     attente    gardée ici (la file Buffer du réseau est pleine, ou l'envoi n'est pas encore passé)
     envoi      demande partie vers Buffer, réponse pas encore reçue (relue au démarrage pour ne jamais publier deux fois)
     programme  chez Buffer, qui publiera à l'heure même si l'ordinateur est éteint
     publie     en ligne · rappel : Buffer a envoyé un rappel, la personne publie à la main · echec : message à lire */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const stock = require('./stock');
const buffer = require('./buffer');
const { infosVideo } = require('./mp4');
const { gabarit, ajouterPhoto, Impossible, DUREE } = require('./photo');
const { RESEAUX, nomReseau, surRappel, controler, reglages } = require('./reseaux');

const MARGE = 2 * 60000; // une date doit être au moins 2 minutes dans le futur
const EXTENSIONS = new Set(['.mp4', '.mov', '.m4v']);
const { envois } = stock;
const sauver = stock.sauverEnvois;
const nouvelId = () => crypto.randomBytes(8).toString('hex');
const idValide = id => /^[a-f0-9]{16}$/.test(id || '');
class Refus extends Error {}

/* Une seule opération à la fois : le planning et Buffer ne se contredisent jamais. */
let file = Promise.resolve();
function verrou(fn) { const p = file.then(fn, fn); file = p.catch(() => {}); return p; }

/* ---------------- Vidéos ---------------- */
const videos = new Map(); // vidéos déposées, pas encore dans le planning
const cheminVideo = v => path.join(stock.VIDEOS, v.id + v.ext);
const cheminVignette = id => path.join(stock.VIGNETTES, id + '.jpg');

function nouvelleVideo(nom) {
  const ext = path.extname(nom || '').toLowerCase();
  if (!EXTENSIONS.has(ext)) throw new Refus('Postier accepte les vidéos MP4, MOV et M4V.');
  const v = { id: nouvelId(), ext, nom: path.basename(nom) };
  return { ...v, chemin: cheminVideo(v) };
}
function garderVideo({ id, ext, nom, chemin }) {
  const taille = fs.statSync(chemin).size;
  let infos = null;
  try { infos = taille && taille <= buffer.TAILLE_MAX ? infosVideo(chemin) : null; } catch (e) { /* fichier illisible */ }
  if (!infos) {
    fs.rmSync(chemin, { force: true });
    throw new Refus(taille > buffer.TAILLE_MAX ? 'La vidéo dépasse 100 Mo, le maximum accepté par Buffer.' : 'Ce fichier n’est pas une vidéo lisible.');
  }
  const v = { id, ext, nom, taille, ...infos };
  videos.set(id, v);
  return v;
}
const origines = new Map(); // même fichier demandé deux fois de suite (Claude regarde, puis programme) : une seule copie
function importerVideo(source) {
  if (!path.isAbsolute(source || '') || !fs.existsSync(source) || !fs.statSync(source).isFile()) throw new Refus('Vidéo introuvable : ' + source);
  if (fs.statSync(source).size > buffer.TAILLE_MAX) throw new Refus('La vidéo dépasse 100 Mo, le maximum accepté par Buffer.');
  const { mtimeMs, size } = fs.statSync(source), cle = [source, mtimeMs, size].join('|');
  const deja = videos.get(origines.get(cle));
  if (deja) return deja;
  const v = nouvelleVideo(source);
  fs.copyFileSync(source, v.chemin);
  origines.set(cle, v.id);
  return garderVideo(v);
}
/* Vidéo encore présente sur l'ordinateur, déposée ou déjà au planning. */
function trouverVideo(id) {
  const v = videos.get(id) || (envois.find(e => e.video.id === id) || {}).video;
  if (!v || !fs.existsSync(cheminVideo(v))) throw new Refus('Cette vidéo n’est plus sur l’ordinateur.');
  return { ...v, chemin: cheminVideo(v) };
}
/* Photo en couverture : fabrique une deuxième vidéo, qui finit par la photo. « filmer » transforme la photo en images H.264.
   L'originale reste là tant que rien n'est programmé, pour pouvoir changer d'avis. */
async function mettrePhoto(id, filmer) {
  const v = trouverVideo(id);
  if (v.photo || !videos.has(id)) throw new Refus('Ajoute la photo à la vidéo d’origine, avant de la programmer.');
  if (v.duree <= 180 && v.duree + DUREE > 180) throw new Refus('Cette vidéo fait presque 3 minutes : avec la photo, YouTube n’en ferait plus un Short. Raccourcis-la un peu, ou choisis une image de la vidéo.');
  const sortie = nouvelleVideo(v.nom);
  let instant;
  try { instant = ajouterPhoto(v.chemin, sortie.chemin, await filmer(gabarit(v.chemin))); }
  catch (e) { fs.rmSync(sortie.chemin, { force: true }); throw e instanceof Impossible ? new Refus(e.message) : e; }
  const n = garderVideo(sortie);
  for (const x of videos.values()) if (x.origine === id) oublier(x); // une photo précédente, remplacée
  return Object.assign(n, { photo: instant, origine: id });
}
function oublier(v) {
  videos.delete(v.id);
  fs.rmSync(cheminVideo(v), { force: true }); fs.rmSync(cheminVignette(v.id), { force: true });
}
/* Fichiers restés d'une session précédente : dépôts jamais programmés. */
function menage() {
  const utiles = new Set(envois.map(e => e.video.id));
  for (const d of [stock.VIDEOS, stock.VIGNETTES]) for (const f of fs.readdirSync(d)) {
    if (!utiles.has(path.parse(f).name)) fs.rmSync(path.join(d, f), { force: true });
  }
}

/* ---------------- Créer, déplacer, annuler ---------------- */
function lireDate(d) {
  const t = new Date(d);
  if (!d || isNaN(t)) throw new Refus('La date n’est pas valable.');
  if (t.getTime() < Date.now() + MARGE) throw new Refus('Choisis une date au moins 2 minutes dans le futur.');
  return t.toISOString();
}

function programmer({ videoId, texte, titre, date, reseaux, textes, ia, enfants, couverture }) {
  const video = videos.get(videoId);
  if (!video) throw new Refus('Dépose d’abord une vidéo.');
  const quand = lireDate(date);
  const connus = stock.connexion.canaux || [];
  const choisis = [...new Set(reseaux || [])].map(id => {
    const c = connus.find(x => x.id === id);
    if (!c) throw new Refus('Un des réseaux choisis n’est plus dans Buffer. Actualise la liste.');
    return c;
  });
  if (!choisis.length) throw new Refus('Choisis au moins un réseau.');
  const cibles = choisis.map(c => {
    const propre = textes && typeof textes[c.id] === 'string' && textes[c.id].trim() ? textes[c.id] : null;
    const souci = controler({ canal: c, texte: propre || texte || '', titre, video });
    if (souci) throw new Refus(souci);
    return { canal: c.id, service: c.service, type: c.type, nom: c.nom, texte: propre, etat: 'attente' };
  });
  // Sans choix, une image après le tout début : la première est souvent noire.
  const image = couverture === undefined || couverture === null || couverture === '' ? video.photo || Math.min(1, video.duree / 3) : Number(couverture);
  if (!(image >= 0 && image <= video.duree)) throw new Refus(`La couverture doit être un instant de la vidéo, entre 0 et ${Math.floor(video.duree)} secondes.`);
  const e = { id: nouvelId(), video, couverture: Math.round(image * 1000) / 1000, texte: String(texte || ''), titre: String(titre || ''), ia: !!ia, enfants: !!enfants, date: quand, cree: new Date().toISOString(), cibles };
  envois.push(e);
  videos.delete(videoId);
  for (const x of [...videos.values()]) if (x.id === video.origine || x.origine === videoId) oublier(x); // l'autre version ne sert plus
  sauver();
  bientot();
  return e;
}

const trouver = id => { const e = envois.find(x => x.id === id); if (!e) throw new Refus('Ce post n’est plus dans le planning.'); return e; };

const deplacer = (id, date) => verrou(async () => {
  const e = trouver(id), quand = lireDate(date);
  if (e.cibles.some(c => c.etat === 'publie' || c.etat === 'rappel')) throw new Refus('Ce post est déjà parti sur au moins un réseau : il ne peut plus être déplacé.');
  if (e.cibles.some(c => c.etat === 'envoi')) throw new Refus('Ce post est en cours d’envoi. Réessaie dans une minute.');
  for (const c of e.cibles) {
    if (c.etat !== 'programme' || c.date === quand) continue;
    await buffer.deplacerPost(c.post, quand);
    c.date = quand; sauver(); // si le réseau suivant échoue, on sait lesquels ont bougé
  }
  e.date = quand;
  for (const c of e.cibles) if (c.etat === 'echec' && !c.post) { c.etat = 'attente'; delete c.message; }
  sauver();
  bientot();
  return e;
});

const reessayer = id => verrou(async () => {
  const e = trouver(id);
  lireDate(e.date);
  for (const c of e.cibles) if (c.etat === 'echec' && !c.post) { c.etat = 'attente'; delete c.message; }
  delete e.pause;
  sauver();
  bientot();
  return e;
});

const annuler = id => verrou(async () => {
  const e = trouver(id);
  if (e.cibles.some(c => c.etat === 'envoi')) throw new Refus('Ce post est en cours d’envoi. Réessaie dans une minute.');
  for (const c of [...e.cibles]) {
    if (c.etat === 'programme') await buffer.supprimerPost(c.post);
    e.cibles.splice(e.cibles.indexOf(c), 1);
    sauver();
  }
  envois.splice(envois.indexOf(e), 1);
  fs.rmSync(cheminVideo(e.video), { force: true });
  fs.rmSync(cheminVignette(e.video.id), { force: true });
  sauver();
  bientot(); // une place s'est peut-être libérée
});

/* ---------------- Envoi vers Buffer ---------------- */
const pleins = new Map(); // réseau dont la file Buffer est pleine : pas de nouvel essai avant cette heure
let pause = 0;            // Buffer demande de ralentir
const FILE_PLEINE = /scheduled posts? limit|post limit|limit reached|reached (the|your).*limit|queue is full|upgrade/i;

const prendCouverture = canal => !!(RESEAUX[canal.service] || {}).couverture && !surRappel(canal);
async function envoyerCible(e, c) {
  const canal = (stock.connexion.canaux || []).find(x => x.id === c.canal) || c;
  if (!e.asset) {
    const a = await buffer.deposerVideo(cheminVideo(e.video), e.video.id + e.video.ext);
    e.asset = a.id; e.vignette = a.vignette; sauver();
  }
  if (Date.parse(e.date) <= Date.now()) return; // l'heure est passée pendant l'envoi du fichier
  c.etat = 'envoi'; sauver();
  try {
    c.post = await buffer.creerPost({
      channelId: c.canal, text: c.texte || e.texte, assets: [{ video: { id: e.asset, ...(prendCouverture(canal) && e.couverture !== undefined ? { metadata: { thumbnailOffset: Math.round(e.couverture * 1000) } } : {}) } }],
      schedulingType: surRappel(canal) ? 'notification' : 'automatic', mode: 'customScheduled', dueAt: e.date,
      ...(() => { const m = reglages({ canal, titre: e.titre, video: e.video, ia: e.ia, enfants: e.enfants }); return m ? { metadata: m } : {}; })()
    });
    c.etat = 'programme'; c.date = e.date; delete c.message;
  } catch (err) {
    if (err.genre !== 'reseau') c.etat = 'attente'; // refus clair : rien n'a été créé. Sinon on reste sur « envoi » et on vérifiera.
    throw err;
  } finally { sauver(); }
}

/* Une demande est restée sans réponse : on regarde chez Buffer si le post existe avant de recommencer. */
async function verifier(e, c) {
  const t = Date.parse(e.date);
  const { posts } = await buffer.listerPosts({ channelIds: [c.canal], dueAt: { start: new Date(t - 60000).toISOString(), end: new Date(t + 60000).toISOString() } });
  const pris = new Set(envois.flatMap(x => x.cibles.map(y => y.post)).filter(Boolean));
  const p = posts.find(x => !pris.has(x.id) && (x.text || '').trim() === (c.texte || e.texte).trim());
  if (p) { c.post = p.id; c.etat = 'programme'; c.date = e.date; } else c.etat = 'attente';
  sauver();
}

async function tournee() {
  if (!buffer.connecte() || Date.now() < pause) return;
  const max = (stock.connexion.compte || {}).attenteMax || 10;
  for (const e of [...envois].sort((a, b) => a.date < b.date ? -1 : 1)) {
    for (const c of e.cibles) {
      if (c.etat !== 'attente' && c.etat !== 'envoi') continue;
      try {
        if (c.etat === 'envoi') await verifier(e, c);
        if (c.etat !== 'attente') continue;
        if (Date.parse(e.date) <= Date.now()) {
          c.etat = 'echec'; c.message = 'L’heure est passée avant que Postier ait pu l’envoyer à Buffer. Choisis une nouvelle date.';
          sauver(); continue;
        }
        const enFile = envois.reduce((n, x) => n + x.cibles.filter(y => y.canal === c.canal && y.etat === 'programme' && Date.parse(x.date) > Date.now()).length, 0);
        if (enFile >= max || Date.now() < (pleins.get(c.canal) || 0)) {
          c.message = `File ${nomReseau(c.service)} pleine : il partira chez Buffer dès qu’une place se libère. Rallume Postier avant l’heure prévue.`;
          continue;
        }
        delete c.message;
        await envoyerCible(e, c);
      } catch (err) {
        if (err.genre === 'refus' && FILE_PLEINE.test(err.message)) { pleins.set(c.canal, Date.now() + 3600000); c.message = `File ${nomReseau(c.service)} pleine chez Buffer : Postier réessaiera tout seul.`; sauver(); continue; }
        if (err.genre === 'refus') { c.etat = 'echec'; c.message = err.message; sauver(); continue; }
        c.message = err.message; sauver();
        pause = Date.now() + (err.attendre || 60000);
        if (!err.genre) console.error(err);
        return; // plus de réseau, quota ou connexion expirée : inutile d'insister sur les suivants
      }
    }
    // Tout est chez Buffer : la copie locale de la vidéo ne sert plus.
    if (e.asset && !e.allege && e.cibles.every(c => ['programme', 'publie', 'rappel'].includes(c.etat))) {
      fs.rmSync(cheminVideo(e.video), { force: true });
      e.allege = true; sauver();
    }
  }
}

/* ---------------- Nouvelles de Buffer ---------------- */
async function relire() {
  const suivis = envois.flatMap(e => e.cibles.filter(c => c.etat === 'programme').map(c => ({ e, c })));
  if (!suivis.length) return;
  const debut = Math.min(...suivis.map(x => Date.parse(x.e.date))) - 86400000;
  const { posts, complet } = await buffer.listerPosts({ dueAt: { start: new Date(debut).toISOString() }, sort: [{ field: 'dueAt', direction: 'asc' }] });
  const parId = new Map(posts.map(p => [p.id, p]));
  for (const { e, c } of suivis) {
    const p = parId.get(c.post);
    if (!p) { if (complet) { c.etat = 'echec'; c.message = 'Ce post n’est plus chez Buffer : il a été supprimé ou déplacé là-bas.'; } continue; }
    if (p.status === 'sent') { c.etat = p.schedulingType === 'notification' ? 'rappel' : 'publie'; if (/^https:\/\//.test(p.externalLink || '')) c.lien = p.externalLink; }
    else if (p.status === 'error') { c.etat = 'echec'; c.message = (p.error && p.error.message) || (typeof p.error === 'string' ? p.error : '') || 'Le réseau a refusé la publication.'; }
    else if (p.dueAt && Date.parse(p.dueAt) !== Date.parse(e.date) && e.cibles.length === 1) e.date = new Date(p.dueAt).toISOString();
  }
  sauver();
}
const actualiser = () => verrou(async () => { await buffer.canaux(); await relire(); await tournee(); });

/* On ne relit Buffer que lorsqu'un post vient d'arriver à son heure (l'offre gratuite limite le nombre de demandes) :
   3 min, 15 min, 1 h puis 6 h après l'heure prévue. */
const PASSAGES = [3, 15, 60, 360].map(m => m * 60000);
async function relireSiBesoin() {
  let besoin = false;
  for (const e of envois) {
    if (!e.cibles.some(c => c.etat === 'programme')) continue;
    const retard = Date.now() - Date.parse(e.date);
    const passage = PASSAGES.filter(p => retard >= p).length;
    if (passage > (e.passage || 0)) { e.passage = passage; besoin = true; }
  }
  if (besoin && buffer.connecte()) await relire();
}

const battement = () => verrou(async () => {
  try { await relireSiBesoin(); } catch (e) { if (!e.genre) console.error(e); }
  await tournee();
});
let prevu = null;
function bientot() { if (!prevu) prevu = setTimeout(() => { prevu = null; battement().catch(console.error); }, 50); }
function demarrer() {
  menage();
  bientot();
  setInterval(() => battement().catch(console.error), 60000).unref();
}
function reprendre() { pause = 0; pleins.clear(); bientot(); }

module.exports = {
  Refus, envois, idValide, nouvelleVideo, garderVideo, importerVideo, trouverVideo, mettrePhoto, cheminVignette,
  programmer, deplacer, reessayer, annuler, actualiser, battement, demarrer, reprendre
};
