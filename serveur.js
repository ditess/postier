'use strict';
/* Petit serveur local : sert l'écran et pilote le planning. Il n'écoute que sur cet ordinateur. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const buffer = require('./lib/buffer');
const envois = require('./lib/envois');
const images = require('./lib/images');
const claude = require('./lib/claude');
const maj = require('./lib/maj');
const stock = require('./lib/stock');
const { ouvrirPage } = require('./lib/navigateur');
const { RESEAUX, nomReseau, surRappel } = require('./lib/reseaux');

const PORT = +process.env.POSTIER_PORT || 4888;
const ADRESSE = 'http://localhost:' + PORT;
const RETOUR = ADRESSE + '/retour';
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ttf': 'font/ttf' };
const { Refus } = envois;
const PAGES = { reseaux: 'https://publish.buffer.com/settings/channels', cle: 'https://publish.buffer.com/settings/api' };

/* Page vue dans le navigateur au retour de Buffer ; la fenêtre de Postier, elle, se met à jour toute seule. */
function pageRetour(res, titre, message) {
  const propre = t => t.replace(/[&<>"]/g, c => '&#' + c.charCodeAt(0) + ';');
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Postier</title><link rel="icon" href="icone.png"><link rel="stylesheet" href="style.css"><main class="fin"><canvas data-matiere data-depart="47"></canvas><h2>${propre(titre)}</h2><p class="note">${propre(message)}</p></main><script src="matiere.js"></script></html>`);
}

function json(res, code, valeur) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(valeur));
}
const PHOTO_MAX = 30 * 1024 * 1024;
async function corps(req, max = 1024 * 1024) {
  const morceaux = [];
  let n = 0;
  for await (const m of req) { n += m.length; if (n > max) throw new Refus('Demande trop lourde.'); morceaux.push(m); }
  return Buffer.concat(morceaux);
}
const corpsJson = async req => { const b = await corps(req); try { return b.length ? JSON.parse(b) : {}; } catch (e) { throw new Refus('Demande illisible.'); } };

function etat() {
  const c = stock.connexion;
  return {
    connecte: buffer.connecte(),
    compte: c.compte ? { nom: c.compte.nom, reseauxMax: c.compte.reseauxMax, attenteMax: c.compte.attenteMax } : null,
    canaux: (c.canaux || []).map(x => ({ ...x, reseau: nomReseau(x.service), ...(({ max = 0, hashtags = 0, couverture = false, conseil = '' }) => ({ max, hashtags, couverture: couverture && !surRappel(x), conseil }))(RESEAUX[x.service] || {}), gere: !!RESEAUX[x.service], rappel: surRappel(x) })),
    envois: envois.envois.map(({ asset, allege, passage, ...e }) => ({ ...e, apercu: fs.existsSync(envois.cheminVignette(e.video.id)), cibles: e.cibles.map(k => ({ ...k, reseau: nomReseau(k.service) })) })),
    mcp: claude.MCP,
    maj: maj.etat()
  };
}

async function api(req, res, url) {
  const m = req.method, p = url.pathname;
  if (m === 'GET' && p === '/api/ping') return json(res, 200, { postier: true, version: maj.etat().version });
  if (m === 'GET' && p === '/api/etat') return json(res, 200, etat());
  if (m === 'POST' && p === '/api/connecter') {
    const adresse = await buffer.commencerConnexion(RETOUR);
    return json(res, 200, { url: adresse, ouverte: await ouvrirPage(adresse) });
  }
  if (m === 'POST' && p === '/api/ouvrir') {
    // Seulement les deux pages de Buffer utiles, ou un post publié du planning.
    const { page } = await corpsJson(req);
    const adresse = Object.hasOwn(PAGES, page) ? PAGES[page] : envois.envois.flatMap(e => e.cibles.map(c => c.lien)).find(l => l && l === page);
    if (!adresse) throw new Refus('Page inconnue.');
    return json(res, 200, { url: adresse, ouverte: await ouvrirPage(adresse) });
  }
  if (m === 'POST' && p === '/api/cle') {
    const cle = String((await corpsJson(req)).cle || '').trim();
    if (!cle || /\s/.test(cle)) throw new Refus('Colle la clé entière, sans espace.');
    await buffer.utiliserCle(cle); await buffer.canaux(); envois.reprendre();
    return json(res, 200, etat());
  }
  if (m === 'POST' && p === '/api/deconnecter') { buffer.deconnecter(); return json(res, 200, etat()); }
  if (m === 'POST' && p === '/api/canaux') { await buffer.canaux(); envois.reprendre(); return json(res, 200, etat()); }
  if (m === 'POST' && p === '/api/actualiser') { envois.reprendre(); await envois.actualiser(); return json(res, 200, etat()); }

  if (m === 'PUT' && p === '/api/videos') {
    const v = envois.nouvelleVideo(url.searchParams.get('nom'));
    let n = 0;
    const garde = new Transform({ transform(b, _, ok) { n += b.length; ok(n > buffer.TAILLE_MAX ? new Refus('La vidéo dépasse 100 Mo, le maximum accepté par Buffer.') : null, b); } });
    try { await pipeline(req, garde, fs.createWriteStream(v.chemin)); }
    catch (e) { fs.rmSync(v.chemin, { force: true }); throw e; }
    return json(res, 200, envois.garderVideo(v));
  }
  if (m === 'POST' && p === '/api/videos/chemin') return json(res, 200, envois.importerVideo((await corpsJson(req)).chemin));
  const lue = p.match(/^\/api\/videos\/([a-f0-9]{16})\/(fichier|planche|vignette)$/);
  if (lue && m === 'GET' && lue[2] === 'fichier') {
    const v = envois.trouverVideo(lue[1]);
    res.writeHead(200, { 'Content-Type': v.ext === '.mov' ? 'video/quicktime' : 'video/mp4', 'Content-Length': fs.statSync(v.chemin).size, 'Cache-Control': 'no-store' });
    return pipeline(fs.createReadStream(v.chemin), res);
  }
  if (lue && m === 'POST' && lue[2] !== 'fichier') {
    const v = envois.trouverVideo(lue[1]), c = await corpsJson(req), seule = lue[2] === 'vignette';
    const instants = seule ? [Math.min(Math.max(+c.seconde || 0, 0), v.duree)] : images.repartir(v.duree, c.debut, c.fin);
    const image = await images.tirer(ADRESSE, { video: `/api/videos/${v.id}/fichier`, instants, largeur: seule ? 480 : 1500, hauteur: seule ? 480 : 1100 });
    if (seule) fs.writeFileSync(envois.cheminVignette(v.id), image);
    return json(res, 200, { instants, image: image.toString('base64') });
  }
  const photo = p.match(/^\/api\/videos\/([a-f0-9]{16})\/photo$/);
  if (photo && m === 'POST') { // la photo elle-même, ou son chemin sur l'ordinateur
    let image = await corps(req, PHOTO_MAX);
    if (/json/.test(req.headers['content-type'] || '')) {
      let chemin; try { chemin = JSON.parse(image).chemin; } catch (e) { /* refusé juste après */ }
      if (!path.isAbsolute(chemin || '') || !fs.existsSync(chemin) || !fs.statSync(chemin).isFile()) throw new Refus('Photo introuvable : ' + chemin);
      if (fs.statSync(chemin).size > PHOTO_MAX) throw new Refus('Cette photo dépasse 30 Mo.');
      image = fs.readFileSync(chemin);
    }
    const v = await envois.mettrePhoto(photo[1], async g => {
      const r = await images.tirer(ADRESSE, g, image);
      return { avcC: Buffer.from(r.avcC, 'base64'), images: r.images.map(x => ({ cle: x.cle, data: Buffer.from(x.data, 'base64') })) };
    });
    // Relire l'image dans la vidéo finie sert de contrôle, et de vignette pour le planning.
    fs.writeFileSync(envois.cheminVignette(v.id), await images.tirer(ADRESSE, { video: `/api/videos/${v.id}/fichier`, instants: [v.photo], largeur: 480, hauteur: 480 }));
    return json(res, 200, v);
  }
  const travail = p.match(/^\/api\/images\/([a-f0-9]{32})(\/photo)?$/);
  if (travail) {
    const t = images.travaux.get(travail[1]);
    if (!t) return json(res, 404, { erreur: 'Demande inconnue.' });
    if (travail[2]) { res.writeHead(t.photo ? 200 : 404, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' }); return res.end(t.photo); }
    if (m === 'GET') return json(res, 200, t.demande);
    const b = await corps(req, 32 * 1024 * 1024);
    if (b[0] === 0xff && b[1] === 0xd8) t.ok(b);
    else { const r = JSON.parse(b); if (r.erreur) t.non(r.erreur); else t.ok(r); }
    return json(res, 200, {});
  }
  if (m === 'POST' && p === '/api/claude') return json(res, 200, { relies: claude.relier() });
  const vignette = p.match(/^\/api\/vignettes\/([a-f0-9]{16})$/);
  if (vignette && m === 'PUT') {
    const b = await corps(req, 600 * 1024);
    if (b[0] !== 0xff || b[1] !== 0xd8) throw new Refus('Vignette illisible.');
    fs.writeFileSync(envois.cheminVignette(vignette[1]), b);
    return json(res, 200, {});
  }
  if (vignette && m === 'GET') {
    const f = envois.cheminVignette(vignette[1]);
    if (!fs.existsSync(f)) return json(res, 404, { erreur: 'Pas de vignette.' });
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' });
    return res.end(fs.readFileSync(f));
  }

  if (m === 'POST' && p === '/api/envois') return json(res, 200, { id: envois.programmer(await corpsJson(req)).id, ...etat() });
  const cible = p.match(/^\/api\/envois\/([a-f0-9]{16})(?:\/(deplacer|reessayer))?$/);
  if (cible) {
    const [, id, action] = cible;
    if (m === 'DELETE' && !action) await envois.annuler(id);
    else if (m === 'POST' && action === 'deplacer') await envois.deplacer(id, (await corpsJson(req)).date);
    else if (m === 'POST' && action === 'reessayer') { envois.reprendre(); await envois.reessayer(id); }
    else return json(res, 405, { erreur: 'Action inconnue.' });
    return json(res, 200, etat());
  }
  if (m === 'POST' && p === '/api/maj/chercher') { await maj.chercher(); return json(res, 200, etat()); }
  if (m === 'POST' && p === '/api/maj/installer') {
    const occupe = () => { if (envois.envois.some(e => e.cibles.some(c => c.etat === 'envoi'))) throw new Refus('Un post est en train de partir. Réessaie dans une minute.'); };
    occupe();
    const version = await maj.preparer();
    try { occupe(); maj.poser(version, PORT); } catch (e) { maj.liberer(); throw e; }
    json(res, 200, { version });
    return setTimeout(() => process.exit(0), 300);
  }
  if (m === 'POST' && p === '/api/quitter') { json(res, 200, {}); return setTimeout(() => process.exit(0), 200); }
  return json(res, 404, { erreur: 'Adresse inconnue.' });
}

async function traiter(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' https: data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  // Un site web ouvert dans le navigateur ne doit pas pouvoir commander Postier : adresse locale exigée, et en-tête
  // maison sur tout ce qui agit (un autre site ne peut pas l'ajouter).
  if (!['localhost:' + PORT, '127.0.0.1:' + PORT, '[::1]:' + PORT].includes(req.headers.host)) return json(res, 403, { erreur: 'Adresse refusée.' });
  const url = new URL(req.url, ADRESSE);
  if (url.pathname.startsWith('/api/')) {
    if (req.method !== 'GET' && req.headers['x-postier'] !== '1') return json(res, 403, { erreur: 'Demande refusée.' });
    return api(req, res, url);
  }
  if (req.method !== 'GET') return json(res, 405, { erreur: 'Action inconnue.' });
  if (url.pathname === '/retour') {
    try {
      await buffer.finirConnexion(Object.fromEntries(url.searchParams));
      await buffer.compte(); await buffer.canaux(); envois.reprendre();
    } catch (e) {
      if (!e.genre) console.error(e);
      return pageRetour(res, 'La connexion n’a pas marché', (e.genre ? e.message : 'Problème inattendu.') + ' Retourne dans Postier pour réessayer.');
    }
    return pageRetour(res, 'Buffer est connecté', 'Tu peux fermer cet onglet et retourner dans Postier.');
  }
  if (url.pathname === '/') maj.chercherSiBesoin();
  const f = path.join(PUBLIC, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname));
  if (!f.startsWith(PUBLIC + path.sep) || !TYPES[path.extname(f)] || !fs.existsSync(f)) return json(res, 404, { erreur: 'Page introuvable.' });
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)], 'Cache-Control': 'no-cache' });
  res.end(fs.readFileSync(f));
}

const recevoir = (req, res) => traiter(req, res).catch(e => {
  const prevue = e instanceof Refus || e.genre;
  if (!prevue) console.error(e);
  if (res.headersSent) return res.destroy();
  json(res, prevue ? 400 : 500, { erreur: prevue ? e.message : 'Postier a rencontré un problème inattendu.', reconnecter: e.genre === 'reconnecter' });
});

const principal = http.createServer(recevoir);
principal.requestTimeout = 0; // une grosse vidéo peut prendre du temps
principal.on('error', e => {
  console.error(e.code === 'EADDRINUSE' ? 'Postier tourne déjà (port ' + PORT + ').' : e.message);
  process.exit(1);
});
principal.listen(PORT, '127.0.0.1', () => {
  console.log('Postier est prêt : ' + ADRESSE);
  envois.demarrer(); maj.demarrer();
  // « localhost » désigne parfois l'adresse IPv6 ; sans elle, l'IPv4 suffit.
  const second = http.createServer(recevoir);
  second.requestTimeout = 0;
  second.on('error', () => {});
  second.listen(PORT, '::1');
});
