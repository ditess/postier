'use strict';
const $ = id => document.getElementById(id);
function el(tag, props = {}, ...enfants) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v; else if (k in n) n[k] = v; else n.setAttribute(k, v);
  }
  n.append(...enfants.filter(x => x !== null && x !== undefined));
  return n;
}
const fmt = o => new Intl.DateTimeFormat('fr-FR', o);
const heure = d => fmt({ hour: '2-digit', minute: '2-digit' }).format(new Date(d));
const jourLong = d => fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(d));
const deux = n => String(n).padStart(2, '0');
const cleJour = d => { d = new Date(d); return `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}`; };
const ajouter = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const lundi = d => ajouter(d, -((d.getDay() + 6) % 7));
const longueur = t => Array.from(t).length;

let etat = null, brut = '';
let semaine = lundi(new Date());
let video = null;        // { id, nom, ... } une fois reçue par Postier
let choisis = null;      // réseaux cochés ; null = pas encore touché, tout est coché
let textes = {};         // texte propre à un réseau
let titreTouche = false, ouvert = null, couverture = null; // instant de la vidéo, en secondes
let originale = null;    // avec une photo en couverture : { video, fichier } d'avant la photo
let attendRetour = false, derniereRelecture = 0; // ajout d'un réseau en cours chez Buffer
let lienConnexion = '';                       // connexion en cours dans le navigateur

/* ---------------- Échanges avec Postier ---------------- */
let minuterie;
function dire(message, erreur) {
  const a = $('avis');
  a.textContent = message; a.className = 'avis visible' + (erreur ? ' erreur' : '');
  clearTimeout(minuterie);
  minuterie = setTimeout(() => { a.className = 'avis'; }, erreur ? 9000 : 4500);
}
async function demander(methode, chemin, corps) {
  let r;
  try { r = await fetch(chemin, { method: methode, headers: { 'X-Postier': '1', ...(corps instanceof Blob ? {} : { 'Content-Type': 'application/json' }) }, body: corps instanceof Blob ? corps : corps && JSON.stringify(corps) }); }
  catch (e) { throw new Error('Postier est arrêté. Relance-le depuis son icône.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erreur || 'Postier a rencontré un problème.');
  return j;
}
/* Lance une action depuis un bouton : bouton bloqué pendant ce temps, erreur affichée, écran remis à jour. */
async function agir(bouton, fn) {
  if (bouton) bouton.disabled = true;
  try { const r = await fn(); if (r && 'connecte' in r) afficher(r); return true; }
  catch (e) { dire(e.message, true); return false; }
  finally { if (bouton) bouton.disabled = false; }
}
let rythme;
async function rafraichir() {
  try { afficher(await demander('GET', '/api/etat')); } catch (e) { if (!etat) dire(e.message, true); }
  const actif = etat && etat.envois.some(e => e.cibles.some(c => c.etat === 'attente' || c.etat === 'envoi'));
  clearTimeout(rythme);
  rythme = setTimeout(rafraichir, lienConnexion ? 1500 : actif ? 3000 : 30000);
}

/* ---------------- Affichage ---------------- */
function afficher(e) {
  const s = JSON.stringify(e);
  if (s === brut) return;
  brut = s; etat = e;
  $('accueil').hidden = e.connecte;
  $('bureau').hidden = !e.connecte;
  $('ouvrir-reglages').hidden = !e.connecte;
  dessinerMaj();
  if (!e.connecte) return;
  if (lienConnexion) { lienConnexion = ''; attenteConnexion(); dire('Buffer est connecté.'); }
  dessinerReseaux(); dessinerPlanning();
  $('commande').value = `claude mcp add --scope user postier -- node "${e.mcp}"`;
  if (e.compte) $('info-compte').textContent = `Connecté${e.compte.nom ? ' au compte de ' + e.compte.nom : ''}. Ton offre permet ${e.compte.reseauxMax} réseaux et ${e.compte.attenteMax} posts en file par réseau.`;
  if (ouvert && $('detail').open) { const p = e.envois.find(x => x.id === ouvert); if (p) dessinerDetail(p); else $('detail').close(); }
}

const utilisable = c => c.gere && !c.deconnecte && !c.bloque;
const coche = c => utilisable(c) && (!choisis || choisis.has(c.id));
const selection = () => etat.canaux.filter(coche);

function dessinerReseaux() {
  $('liste-reseaux').replaceChildren(...etat.canaux.map(c => {
    const ok = utilisable(c);
    const case_ = el('input', { type: 'checkbox', class: 'cache', checked: coche(c), disabled: !ok });
    case_.onchange = () => { choisis = new Set(selection().map(x => x.id)); if (case_.checked) choisis.add(c.id); else choisis.delete(c.id); suivreChoix(); };
    const souci = !c.gere ? 'pas encore pris en charge' : c.deconnecte ? 'à reconnecter' : c.bloque ? 'bloqué par ton offre' : c.rappel ? 'rappel à publier à la main' : '';
    return el('label', { class: 'puce' + (ok ? '' : ' inactif'), title: c.nom }, case_, c.reseau + (souci ? ', ' + souci : ''));
  }));
  const aucun = !etat.canaux.length;
  $('premier').hidden = !aucun || !!video; $('depot').hidden = aucun;
  const aide = 'Relie tes comptes dans l’onglet qui vient de s’ouvrir, puis reviens ici.';
  $('aide-reseaux').hidden = !attendRetour; $('aide-reseaux').textContent = aide;
  if (attendRetour) $('aide-premier').textContent = aide;
  $('relire-reseaux').hidden = $('relire-premier').hidden = !attendRetour;
  suivreChoix();
}
function suivreChoix() {
  if (!etat) return;
  const s = selection(), youtube = s.some(c => c.service === 'youtube');
  $('bloc-youtube').hidden = $('bloc-enfants').hidden = !youtube;
  const zone = $('textes');
  zone.hidden = s.length < 2;
  const voulu = s.map(c => c.id).join();
  if (zone.dataset.pour !== voulu) {
    zone.dataset.pour = voulu;
    zone.replaceChildren(...s.map(c => {
      const t = el('textarea', { id: 't-' + c.id, value: textes[c.id] || '', placeholder: 'Même texte que la description' });
      t.oninput = () => { textes[c.id] = t.value; compter(); };
      return el('div', {}, el('label', { htmlFor: t.id }, 'Texte pour ' + c.reseau), t);
    }));
  }
  compter(); libeller();
}
/* Le compte de caractères ne se montre que lorsqu'il pose problème. */
function compter() {
  const trop = selection().map(c => ({ c, n: longueur((textes[c.id] || '').trim() ? textes[c.id] : $('texte').value) })).filter(x => x.n > x.c.max);
  const dieses = selection().map(c => ({ c, n: (((textes[c.id] || '').trim() ? textes[c.id] : $('texte').value).match(/(?<![\p{L}\p{N}_&/])#[\p{L}\p{N}_]+/gu) || []).length })).filter(x => x.c.hashtags && x.n > x.c.hashtags);
  $('trop').hidden = !trop.length && !dieses.length;
  $('trop').textContent = [...trop.map(x => `Trop long pour ${x.c.reseau} : ${x.n} caractères sur ${x.c.max}.`), ...dieses.map(x => `Trop de hashtags pour ${x.c.reseau} : ${x.n} sur ${x.c.hashtags}.`)].join(' ');
  const sans = selection().filter(c => !c.couverture).map(c => c.reseau);
  $('aide-couverture').hidden = !sans.length;
  $('aide-couverture').textContent = `Couverture choisie par le réseau lui-même : ${sans.join(', ')}.`;
}
const dateChoisie = () => ($('jour').value && $('heure').value ? new Date(`${$('jour').value}T${$('heure').value}`) : null);
function libeller() {
  const d = dateChoisie(), ok = d && !isNaN(d);
  const jour = ok && (innerWidth > 860 ? jourLong(d) : fmt({ weekday: 'short', day: 'numeric', month: 'short' }).format(d));
  $('programmer').textContent = ok ? `Programmer ${jour} à ${heure(d)}` : 'Programmer';
  // Pendant la composition, le jour choisi s'allume dans le planning.
  for (const j of document.querySelectorAll('.jour')) {
    const oui = !!video && j.dataset.jour === $('jour').value;
    j.classList.toggle('choisi', oui);
    j.querySelector('.case').replaceChildren(oui && ok ? el('span', { class: 'heure' }, heure(d)) : icone('plus'));
  }
}
function icone(nom) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS(s.namespaceURI, 'use');
  s.setAttribute('class', 'icone'); s.setAttribute('aria-hidden', 'true'); u.setAttribute('href', '#i-' + nom); s.append(u);
  return s;
}

const ETATS = { echec: 'Échec', attente: 'En attente', envoi: 'Envoi en cours', programme: 'Programmé', rappel: 'Rappel envoyé', publie: 'Publié' };
const resume = e => Object.keys(ETATS).find(k => e.cibles.some(c => c.etat === k)) || 'attente';
function vue(e) {
  const i = el('span', { class: 'image' }), u = e.apercu ? `/api/vignettes/${e.video.id}` : e.vignette;
  if (u) i.style.backgroundImage = `url("${encodeURI(u)}")`;
  return i;
}
const teinte = r => (r === 'envoi' ? 'attente' : r === 'rappel' ? 'programme' : r);
function dessinerPlanning() {
  const dimanche = ajouter(semaine, 6), maintenant = cleJour(new Date()), cette = cleJour(semaine) === cleJour(lundi(new Date()));
  const memeMois = semaine.getMonth() === dimanche.getMonth();
  $('semaine').textContent = `${fmt(memeMois ? { day: 'numeric' } : { day: 'numeric', month: 'long' }).format(semaine)} au ${fmt({ day: 'numeric', month: 'long' }).format(dimanche)}`;
  $('aujourdhui').hidden = cette;
  $('jours').replaceChildren(...[0, 1, 2, 3, 4, 5, 6].map(n => {
    const d = ajouter(semaine, n), k = cleJour(d), passe = k < maintenant;
    const plis = etat.envois.filter(e => cleJour(e.date) === k).sort((a, b) => (a.date < b.date ? -1 : 1)).map(e => {
      const r = resume(e), reseaux = e.cibles.map(c => c.reseau).join(', ');
      const b = el('button', { type: 'button', class: 'pli ' + teinte(r), title: ETATS[r], 'aria-label': `${ETATS[r]}, ${jourLong(e.date)} à ${heure(e.date)}, ${reseaux}` },
        vue(e), el('span', { class: 'etat' }, ETATS[r]), el('span', { class: 'bas' }, el('span', { class: 'heure' }, heure(e.date)), el('span', { class: 'ou' }, reseaux)));
      b.onclick = () => ouvrirDetail(e.id);
      return b;
    });
    const place = el('button', { type: 'button', class: 'case', disabled: passe, 'aria-label': (passe ? '' : 'Programmer le ') + jourLong(d) });
    place.onclick = () => { $('jour').value = k; libeller(); if (!etat.canaux.length) $('ajouter-premier').focus(); else if (!video) $('fichier').click(); };
    if (passe && plis.length) place.hidden = true;
    return el('div', { class: 'jour' + (passe ? ' passe' : '') + (k === maintenant ? ' ce-jour' : ''), 'data-jour': k },
      el('div', { class: 'date' }, el('span', { class: 'numero' }, String(d.getDate())), k === maintenant ? 'aujourd’hui' : fmt({ weekday: 'long' }).format(d)),
      plis.length ? el('div', { class: 'plis' }, ...plis) : null, place);
  }));
  const plusTard = etat.envois.filter(e => cleJour(e.date) > cleJour(dimanche)).length;
  const rates = etat.envois.filter(e => resume(e) === 'echec' && (cleJour(e.date) < cleJour(semaine) || cleJour(e.date) > cleJour(dimanche))).length;
  $('ailleurs').textContent = [plusTard && `${plusTard} post${plusTard > 1 ? 's' : ''} après cette semaine.`, rates && `${rates} échec${rates > 1 ? 's' : ''} sur une autre semaine.`].filter(Boolean).join(' ');
  libeller();
}

/* ---------------- Détail d'un post ---------------- */
function ouvrirDetail(id) { ouvert = id; $('detail').dataset.vu = ''; dessinerDetail(etat.envois.find(e => e.id === id)); $('detail').showModal(); }
function dessinerDetail(e) {
  const vu = JSON.stringify(e);
  if ($('detail').dataset.vu === vu) return; // ne pas effacer une date en cours de saisie
  $('detail').dataset.vu = vu;
  const parti = e.cibles.some(c => c.etat === 'publie' || c.etat === 'rappel');
  const chezBuffer = e.cibles.some(c => c.etat === 'programme');
  const relancable = e.cibles.some(c => c.etat === 'echec' && !c.post) && Date.parse(e.date) > Date.now() + 120000;
  const d = new Date(e.date);
  const quand = el('input', { type: 'datetime-local', id: 'nouvelle-date', class: 'champ', value: `${cleJour(d)}T${deux(d.getHours())}:${deux(d.getMinutes())}` });
  const fermer = el('button', { type: 'button', class: 'bouton' }, 'Fermer'); fermer.onclick = () => $('detail').close();
  const bouger = el('button', { type: 'button', class: 'clair' }, 'Déplacer');
  bouger.onclick = () => agir(bouger, async () => { const r = await demander('POST', `/api/envois/${e.id}/deplacer`, { date: new Date(quand.value).toISOString() }); dire('Post déplacé.'); return r; });
  const encore = el('button', { type: 'button', class: 'bouton' }, 'Réessayer');
  encore.onclick = () => agir(encore, () => demander('POST', `/api/envois/${e.id}/reessayer`));
  const nom = parti ? 'Retirer du planning' : 'Annuler ce post';
  const jeter = el('button', { type: 'button', class: 'bouton gauche danger' }, nom);
  jeter.onclick = () => {
    if (!jeter.dataset.sur) { jeter.dataset.sur = 1; jeter.textContent = 'Confirmer : ' + nom.toLowerCase(); return; }
    agir(jeter, async () => { const r = await demander('DELETE', `/api/envois/${e.id}`); $('detail').close(); dire(parti ? 'Retiré du planning.' : 'Post annulé.'); return r; });
  };
  $('detail-corps').replaceChildren(
    el('div', { class: 'fiche' }, vue(e), el('div', {},
      el('h2', {}, `${jourLong(e.date)} à ${heure(e.date)}`),
      el('p', { class: 'note' }, e.video.nom),
      e.texte ? el('p', { class: 'texte-long' }, e.texte) : '',
      el('ul', { class: 'cibles' }, ...e.cibles.map(c => el('li', {},
        el('div', { class: 'haut ' + teinte(c.etat) }, el('b', {}, c.reseau), el('span', { class: 'etat' }, ETATS[c.etat]), c.lien ? lienExterne(c.lien) : null),
        c.texte ? el('small', {}, 'Texte : ' + c.texte) : null,
        c.message ? el('small', { class: c.etat === 'echec' ? 'souci' : '' }, c.message) : null))),
      parti ? el('p', { class: 'note' }, chezBuffer ? 'Retirer ce post annule les réseaux encore programmés. Ce qui est en ligne y reste.' : 'Ce qui est en ligne y reste, même si tu le retires du planning.')
        : el('label', { class: 'deplacer' }, 'Nouvelle date', quand))),
    el('div', { class: 'pied' }, jeter, relancable ? encore : null, fermer, parti ? null : bouger));
}

/* Toute page extérieure s'ouvre dans le navigateur habituel, pas dans la fenêtre de Postier. */
const ouvrirDehors = page => agir(null, async () => { const r = await demander('POST', '/api/ouvrir', { page }); if (!r.ouverte) window.open(r.url, '_blank', 'noreferrer'); });
function lienExterne(url) { const a = el('a', { href: url }, 'Voir le post'); a.onclick = ev => { ev.preventDefault(); ouvrirDehors(url); }; return a; }

/* ---------------- Dépôt d'une vidéo ---------------- */
let depot = 0, fichier = null;
async function deposer(f) {
  if (!f) return;
  if (video && /^image\//.test(f.type)) return mettrePhoto(f);
  if (!/\.(mp4|mov|m4v)$/i.test(f.name)) return dire('Postier accepte les vidéos MP4, MOV et M4V.', true);
  if (f.size > 100 * 1024 * 1024) return dire('Cette vidéo dépasse 100 Mo, le maximum accepté par Buffer.', true);
  vider();
  const numero = ++depot, v = el('video', { src: URL.createObjectURL(f), muted: true, playsInline: true, loop: true, preload: 'auto' });
  $('apercu').prepend(v);
  montrer(true);
  try {
    const recue = await demander('PUT', '/api/videos?nom=' + encodeURIComponent(f.name), f);
    if (numero !== depot) return;
    video = recue; fichier = f;
    libeller();
    v.title = `${f.name}, ${video.largeur} × ${video.hauteur}, ${Math.round(video.duree)} s`;
    couverture = Math.min(1, video.duree / 3);
    await vignette(v, recue.id).catch(() => {}); // sans aperçu, le post garde un dégradé
    if (numero === depot && !matchMedia('(prefers-reduced-motion: reduce)').matches) v.play().catch(() => {});
  } catch (e) { if (numero === depot) { vider(); dire(e.message, true); } }
}
/* Couverture : la vidéo s'arrête, on glisse jusqu'à la bonne image, et elle devient aussi la vignette du planning. */
function reglette(oui) { $('reglette').hidden = !oui; $('choisir-couverture').hidden = oui; }
$('choisir-couverture').onclick = () => {
  const v = $('apercu').querySelector('video');
  if (!video) return dire('La vidéo est encore en cours de lecture.', true);
  v.pause(); v.currentTime = couverture;
  $('instant').max = Math.max(video.duree - 0.05, 0); $('instant').value = couverture;
  reglette(true); $('instant').focus();
};
$('instant').oninput = () => { $('apercu').querySelector('video').currentTime = +$('instant').value; };
$('garder-couverture').onclick = () => agir($('garder-couverture'), async () => {
  const v = $('apercu').querySelector('video');
  const choix = +$('instant').value;
  if (originale && choix >= originale.video.duree) couverture = video.photo; // la photo reste
  else {
    if (originale) { video = originale.video; montrerVideo(v, originale.fichier); originale = null; }
    couverture = Math.min(choix, video.duree);
    await vignette(v, video.id).catch(() => {});
  }
  reglette(false);
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) v.play().catch(() => {});
});
function montrerVideo(v, blob) { URL.revokeObjectURL(v.src); v.src = URL.createObjectURL(blob); }
/* Sa propre photo : Postier refait la vidéo avec la photo à la fin, et l'aperçu s'arrête dessus. */
$('mettre-photo').onclick = () => $('photo').click();
$('photo').onchange = () => { const f = $('photo').files[0]; $('photo').value = ''; if (f) mettrePhoto(f); };
function mettrePhoto(f) {
  const b = $('mettre-photo'), numero = depot;
  if (b.disabled) return;
  b.textContent = 'Un instant…'; $('garder-couverture').disabled = $('programmer').disabled = true;
  return agir(b, async () => {
    const avant = originale || { video, fichier }, r = await demander('POST', `/api/videos/${avant.video.id}/photo`, f);
    const rendue = await (await fetch(`/api/videos/${r.id}/fichier`)).blob();
    if (numero !== depot) return;
    originale = avant; video = r; couverture = r.photo;
    const v = $('apercu').querySelector('video');
    v.pause(); montrerVideo(v, rendue); v.currentTime = couverture;
    reglette(false);
    dire('Ta photo est en couverture. Elle apparaît une demi-seconde à la fin de la vidéo.');
  }).finally(() => { b.textContent = 'Mettre ma photo'; $('garder-couverture').disabled = $('programmer').disabled = false; });
}
/* Avec une vidéo : la matière glisse derrière l'aperçu et le formulaire apparaît. */
function montrer(oui) {
  $('carte').classList.toggle('garnie', oui);
  $('tenue').hidden = $('compose').hidden = !oui;
  if (oui) { scrollTo({ top: 0, behavior: 'smooth' }); $('texte').focus({ preventScroll: true }); }
}
async function vignette(v, id) {
  if (v.readyState < 2) await new Promise((ok, non) => { v.onloadeddata = ok; v.onerror = non; });
  await new Promise(ok => { v.onseeked = ok; v.currentTime = Math.min(couverture, v.duration - 0.03); });
  const h = 480, l = Math.round(h * v.videoWidth / v.videoHeight), c = el('canvas', { width: l, height: h });
  c.getContext('2d').drawImage(v, 0, 0, l, h);
  const b = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.8));
  await demander('PUT', '/api/vignettes/' + id, b);
}
function vider() {
  depot++; video = null; couverture = null; originale = null; fichier = null; reglette(false);
  const v = $('apercu').querySelector('video');
  if (v) { v.pause(); URL.revokeObjectURL(v.src); v.remove(); }
  montrer(false); libeller();
  $('fichier').value = '';
}

/* ---------------- Actions ---------------- */
function attenteConnexion() {
  $('connecter').textContent = lienConnexion ? 'Rouvrir la page de Buffer' : 'Connecter Buffer';
  $('aide-connexion').textContent = lienConnexion ? 'Connecte-toi dans l’onglet qui vient de s’ouvrir. Postier continue tout seul dès que c’est fait.' : 'La page de Buffer s’ouvre dans ton navigateur. Pas de compte ? Tu peux en créer un là-bas.';
  $('copier-lien').hidden = !lienConnexion;
}
$('connecter').onclick = () => agir($('connecter'), async () => {
  const r = await demander('POST', '/api/connecter');
  lienConnexion = r.url; attenteConnexion();
  if (!r.ouverte) window.open(r.url, '_blank', 'noreferrer');
  rafraichir();
});
$('copier-lien').onclick = async () => { await navigator.clipboard.writeText(lienConnexion); dire('Lien copié. Colle-le dans le navigateur de ton choix, sur ce PC.'); };
$('page-cle').onclick = ev => { ev.preventDefault(); ouvrirDehors('cle'); };
$('form-cle').onsubmit = ev => { ev.preventDefault(); agir(ev.submitter, async () => { const r = await demander('POST', '/api/cle', { cle: $('cle').value }); $('cle').value = ''; return r; }); };
$('fichier').onchange = () => deposer($('fichier').files[0]);
$('retirer').onclick = vider;
let survol = 0;
const survoler = oui => { document.body.classList.toggle('survol', oui); if ($('matiere').matiere) $('matiere').matiere.ouvrir(oui ? 1 : 0); };
addEventListener('dragenter', e => { e.preventDefault(); survol++; survoler(true); });
addEventListener('dragleave', () => { if (--survol <= 0) { survol = 0; survoler(false); } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); survol = 0; survoler(false); if (etat && etat.connecte && etat.canaux.length) deposer(e.dataTransfer.files[0]); });

$('texte').oninput = () => { if (!titreTouche) $('titre').value = Array.from($('texte').value.split('\n')[0].replace(/#\S+/g, '').trim()).slice(0, 100).join(''); compter(); };
$('titre').oninput = () => { titreTouche = !!$('titre').value; };
$('jour').onchange = () => { const d = dateChoisie(); if (d && !isNaN(d)) { semaine = lundi(d); dessinerPlanning(); } libeller(); };
$('heure').onchange = libeller;
$('carte').onsubmit = ev => {
  ev.preventDefault();
  if (!video) return dire('La vidéo est encore en cours de lecture.', true);
  const d = dateChoisie();
  agir($('programmer'), async () => {
    const r = await demander('POST', '/api/envois', { videoId: video.id, texte: $('texte').value, titre: $('titre').value, date: d.toISOString(), reseaux: selection().map(c => c.id), textes, ia: $('ia').checked, enfants: $('enfants').checked, couverture });
    dire(`Programmé pour ${jourLong(d)} à ${heure(d)}.`);
    vider(); textes = {}; titreTouche = false;
    for (const i of ['texte', 'titre']) $(i).value = '';
    $('enfants').checked = false; $('textes').dataset.pour = ''; $('options').open = false;
    semaine = lundi(d); brut = '';
    delete r.id;
    setTimeout(async () => afficher(await demander('GET', '/api/etat')), 1500);
    return r;
  });
};
$('avant').onclick = () => { semaine = ajouter(semaine, -7); dessinerPlanning(); };
$('apres').onclick = () => { semaine = ajouter(semaine, 7); dessinerPlanning(); };
$('aujourdhui').onclick = () => { semaine = lundi(new Date()); dessinerPlanning(); };
$('actualiser').onclick = () => agir($('actualiser'), async () => { const r = await demander('POST', '/api/actualiser'); dire('Planning à jour.'); return r; });

/* L'ajout d'un réseau se fait chez Buffer ; au retour sur Postier, la liste est relue (toutes les 8 s au plus). */
$('ajouter-reseau').onclick = $('ajouter-premier').onclick = () => { attendRetour = true; dessinerReseaux(); ouvrirDehors('reseaux'); };
function relireReseaux(bouton) {
  derniereRelecture = Date.now();
  return agir(bouton, async () => {
    const avant = etat.canaux.length, r = await demander('POST', '/api/canaux');
    if (r.canaux.length > avant) { attendRetour = false; dire('Réseau ajouté.'); }
    else if (bouton) dire('Buffer n’a pas encore de nouveau réseau. Termine l’ajout dans l’onglet de Buffer.', true);
    brut = '';
    return r;
  });
}
for (const id of ['relire-reseaux', 'relire-premier']) $(id).onclick = () => relireReseaux($(id));
addEventListener('focus', () => { if (attendRetour && Date.now() - derniereRelecture > 8000) relireReseaux(null); });

/* ---------------- Mise à jour ---------------- */
let majEnCours = false;
function dessinerMaj() {
  const { version, disponible: d, atelier, active } = etat.maj;
  $('maj').hidden = !d;
  $('maj-chercher').hidden = atelier || !active;
  $('info-version').textContent = `Postier ${version}. ` + (atelier ? 'Copie de travail, reliée à Git : c’est d’ici que partent les mises à jour.' : d ? `La version ${d.version} est disponible.` : active ? 'Les nouvelles versions s’annoncent en haut de l’écran.' : 'Les mises à jour ne sont pas encore en ligne.');
  if (d && !majEnCours) { $('maj-titre').textContent = `Postier ${d.version} est disponible`; $('maj-texte').textContent = d.nouveautes; $('maj-texte').hidden = !d.nouveautes; }
}
$('maj').onclick = () => $('fenetre-maj').showModal();
$('maj-tard').onclick = () => $('fenetre-maj').close();
$('maj-chercher').onclick = () => agir($('maj-chercher'), async () => {
  const r = await demander('POST', '/api/maj/chercher');
  if (r.maj.disponible) { $('reglages').close(); afficher(r); $('fenetre-maj').showModal(); } else dire('Postier est à jour.');
  return r;
});
$('maj-installer').onclick = async () => {
  const b = $('maj-installer');
  majEnCours = true; b.textContent = 'Installation…'; $('maj-tard').hidden = true;
  if (!await agir(b, async () => { sessionStorage.maj = (await demander('POST', '/api/maj/installer')).version; })) { majEnCours = false; b.textContent = 'Mettre à jour'; $('maj-tard').hidden = false; return; }
  b.disabled = true; b.textContent = 'Relance…';
  // Postier s'arrête puis revient, dans la nouvelle version ou, si elle ne tient pas, dans l'ancienne.
  for (let i = 0; i < 90; i++) {
    await new Promise(ok => setTimeout(ok, 700));
    try { if ((await fetch('/api/ping')).ok && i > 2) return location.reload(); } catch (e) { /* pas encore revenu */ }
  }
  $('maj-texte').hidden = false; $('maj-texte').textContent = 'Postier ne répond plus. Ferme cette fenêtre et relance-le depuis son icône.'; b.hidden = true;
};
function bilanMaj() {
  const v = sessionStorage.maj; if (!v) return;
  delete sessionStorage.maj;
  if (etat.maj.version === v) dire(`Postier est à jour, version ${v}.`);
  else dire(`La mise à jour n’a pas tenu sur ce PC. Tu gardes la version ${etat.maj.version}.`, true);
}

$('ouvrir-reglages').onclick = () => $('reglages').showModal();
$('relier-claude').onclick = () => agir($('relier-claude'), async () => {
  const { relies } = await demander('POST', '/api/claude');
  $('info-claude').textContent = relies.length ? `C’est relié à ${relies.join(' et ')}. Redémarre Claude, puis dis-lui par exemple : « poste la vidéo qui est sur mon bureau jeudi à 18 h ».` : 'Je ne trouve pas Claude sur ce PC. Installe-le, ou utilise la commande ci-dessous dans un terminal.';
});
$('copier').onclick = async () => { await navigator.clipboard.writeText($('commande').value); dire('Commande copiée.'); };
$('deconnecter').onclick = () => agir($('deconnecter'), async () => { const r = await demander('POST', '/api/deconnecter'); $('reglages').close(); return r; });
$('quitter').onclick = () => agir($('quitter'), async () => { await demander('POST', '/api/quitter'); document.body.replaceChildren(el('main', { class: 'fin' }, el('h2', {}, 'Postier est arrêté.'), el('p', { class: 'note' }, 'Tu peux fermer cette fenêtre.'))); });
for (const id of ['detail', 'reglages', 'fenetre-maj']) $(id).onclick = e => { if (e.target === $(id) && !majEnCours) $(id).close(); };

const demain = ajouter(new Date(), 1);
$('jour').value = cleJour(demain); $('jour').min = cleJour(new Date()); $('heure').value = '18:00';
rafraichir().then(() => { if (etat) bilanMaj(); });
$('fenetre-maj').oncancel = e => { if (majEnCours) e.preventDefault(); };
