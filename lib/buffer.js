'use strict';
/* Liaison avec Buffer, par son serveur MCP officiel (https://buffer.com/mcp).
   Connexion en un clic : l'appli s'enregistre toute seule auprès de Buffer (client public + PKCE), la personne se connecte
   sur la page de Buffer, et Buffer la renvoie ici. Aucun mot de passe ne passe par Postier.
   En secours : une clé créée à la main dans les réglages de Buffer. */
const crypto = require('crypto');
const fs = require('fs');
const stock = require('./stock');

const SERVEUR = process.env.POSTIER_BUFFER || 'https://mcp.buffer.com/mcp';
const DROITS = 'account:read posts:read posts:write assets:read assets:write offline_access';
const TAILLE_MAX = 100 * 1024 * 1024;

class ErreurBuffer extends Error {
  /** @param {'reconnecter'|'reseau'|'quota'|'refus'} genre reseau = on ne sait pas si Buffer a traité la demande */
  constructor(message, genre, attendre) { super(message); this.genre = genre; this.attendre = attendre || 0; }
}

async function appel(url, options, delai = 30000) {
  try { return await fetch(url, { ...options, signal: AbortSignal.timeout(delai) }); }
  catch (e) { throw new ErreurBuffer('Buffer ne répond pas. Vérifie ta connexion Internet.', 'reseau'); }
}

/* ---------------- Connexion ---------------- */
let adresses = null;
async function decouvrir() {
  if (adresses) return adresses;
  const base = new URL(SERVEUR).origin;
  const r = await appel(base + '/.well-known/oauth-protected-resource');
  const ressource = r.ok ? await r.json() : {};
  const emetteur = (ressource.authorization_servers || [])[0] || base;
  const s = await appel(emetteur + '/.well-known/oauth-authorization-server');
  if (!s.ok) throw new ErreurBuffer('Buffer ne donne pas son adresse de connexion (' + s.status + ').', 'refus');
  adresses = await s.json();
  return adresses;
}

async function enregistrer(retour) {
  const a = await decouvrir();
  const fiche = {
    client_name: 'Postier', redirect_uris: [retour], grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'], token_endpoint_auth_method: 'none', scope: DROITS
  };
  let detail = '';
  // « native » = appli installée sur un ordinateur ; certains serveurs refusent ce champ, d'où le second essai sans lui.
  for (const extra of [{ application_type: 'native' }, {}]) {
    const r = await appel(a.registration_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...fiche, ...extra }) });
    if (r.ok) return (await r.json()).client_id;
    detail = r.status + ' ' + (await r.text()).slice(0, 200);
  }
  throw new ErreurBuffer('Buffer refuse la connexion en un clic (' + detail + '). Utilise une clé Buffer à la place.', 'refus');
}

let demande = null; // connexion en cours : { etat, verificateur, retour, expire }
async function commencerConnexion(retour) {
  const c = stock.connexion;
  if (!c.client || c.client.retour !== retour || c.client.serveur !== SERVEUR) {
    c.client = { id: await enregistrer(retour), retour, serveur: SERVEUR };
    stock.sauverConnexion();
  }
  const a = await decouvrir();
  const verificateur = crypto.randomBytes(48).toString('base64url');
  demande = { etat: crypto.randomBytes(24).toString('base64url'), verificateur, retour, expire: Date.now() + 15 * 60000 };
  const u = new URL(a.authorization_endpoint);
  u.search = new URLSearchParams({
    client_id: c.client.id, redirect_uri: retour, response_type: 'code', scope: DROITS, state: demande.etat,
    code_challenge: crypto.createHash('sha256').update(verificateur).digest('base64url'), code_challenge_method: 'S256',
    prompt: 'consent', resource: SERVEUR
  }).toString();
  return u.toString();
}

async function jetons(corps) {
  const a = await decouvrir();
  const r = await appel(a.token_endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: stock.connexion.client.id, resource: SERVEUR, ...corps })
  });
  const j = await r.json().catch(() => ({}));
  if (r.status >= 500) throw new ErreurBuffer('Buffer a un souci de connexion (' + r.status + ').', 'reseau');
  if (!r.ok || !j.access_token) throw new ErreurBuffer('Buffer a refusé la connexion : ' + (j.error_description || j.error || r.status) + '.', 'reconnecter');
  const avant = stock.connexion.jetons || {};
  stock.connexion.jetons = { acces: j.access_token, renouveler: j.refresh_token || avant.renouveler, expire: Date.now() + (j.expires_in || 3600) * 1000 };
  delete stock.connexion.cle;
  stock.sauverConnexion();
}

async function finirConnexion({ code, state, error }) {
  const d = demande;
  if (!d || !state || state !== d.etat || Date.now() > d.expire) throw new ErreurBuffer('Ce lien de connexion a expiré.', 'reconnecter');
  demande = null;
  if (error) throw new ErreurBuffer(error === 'access_denied' ? 'Tu as refusé l’accès à Buffer.' : 'Buffer a renvoyé une erreur : ' + error + '.', 'reconnecter');
  await jetons({ grant_type: 'authorization_code', code, redirect_uri: d.retour, code_verifier: d.verificateur });
  session = null;
}

let renouvellement = null; // un jeton de renouvellement ne sert qu'une fois : jamais deux demandes en même temps
function renouveler() {
  renouvellement = renouvellement || (async () => {
    const j = stock.connexion.jetons;
    if (!j || !j.renouveler) throw new ErreurBuffer('La connexion à Buffer a expiré. Reconnecte-toi.', 'reconnecter');
    try { await jetons({ grant_type: 'refresh_token', refresh_token: j.renouveler }); }
    catch (e) {
      if (e.genre === 'reconnecter') { delete stock.connexion.jetons; stock.sauverConnexion(); }
      throw e;
    }
  })().finally(() => { renouvellement = null; });
  return renouvellement;
}
async function jetonValide() {
  const c = stock.connexion;
  if (c.cle) return c.cle;
  if (!c.jetons) throw new ErreurBuffer('Buffer n’est pas connecté.', 'reconnecter');
  if (Date.now() > c.jetons.expire - 60000) await renouveler();
  return stock.connexion.jetons.acces;
}

const connecte = () => !!(stock.connexion.cle || stock.connexion.jetons);
function deconnecter() {
  for (const k of ['cle', 'jetons', 'compte', 'canaux']) delete stock.connexion[k];
  session = null;
  stock.sauverConnexion();
}
async function utiliserCle(cle) {
  const avant = { ...stock.connexion };
  stock.connexion.cle = cle; session = null;
  try { await compte(); } catch (e) {
    delete stock.connexion.cle; Object.assign(stock.connexion, avant); session = null;
    throw e.genre === 'reconnecter' ? new ErreurBuffer('Buffer ne reconnaît pas cette clé.', 'refus') : e;
  }
  delete stock.connexion.jetons;
  stock.sauverConnexion();
}

/* ---------------- Outils MCP ---------------- */
let session = null, numero = 0;
async function lireReponse(r, id) {
  const texte = await r.text();
  const candidats = (r.headers.get('content-type') || '').includes('text/event-stream')
    ? texte.split(/\r?\n\r?\n/).map(b => b.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('\n')).filter(Boolean)
    : [texte];
  for (const c of candidats) { try { const j = JSON.parse(c); if (j.id === id) return j; } catch (e) { /* message sans rapport */ } }
  throw new ErreurBuffer('Réponse illisible de Buffer.', 'reseau');
}
async function envoyer(methode, params, { notification = false, delai } = {}) {
  const corps = { jsonrpc: '2.0', method: methode, params };
  if (!notification) corps.id = ++numero;
  for (let essai = 0; ; essai++) {
    const entetes = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: 'Bearer ' + await jetonValide() };
    if (session) { entetes['MCP-Protocol-Version'] = session.version; if (session.id) entetes['Mcp-Session-Id'] = session.id; }
    const r = await appel(SERVEUR, { method: 'POST', headers: entetes, body: JSON.stringify(corps) }, delai);
    if (r.status === 401) {
      if (stock.connexion.cle || essai) throw new ErreurBuffer('La connexion à Buffer a expiré. Reconnecte-toi.', 'reconnecter');
      await renouveler();
      continue;
    }
    if (r.status === 429) throw new ErreurBuffer('Trop de demandes à Buffer pour le moment. Postier réessaiera tout seul.', 'quota', (+r.headers.get('retry-after') || 900) * 1000);
    if (r.status === 404 && session && session.id && !essai && methode !== 'initialize') { session = null; await ouvrirSession(); continue; }
    if (r.status >= 500) throw new ErreurBuffer('Buffer a un souci (' + r.status + ').', 'reseau');
    if (!r.ok) throw new ErreurBuffer('Buffer a refusé la demande (' + r.status + ').', 'refus');
    if (notification) return null;
    const j = await lireReponse(r, corps.id);
    if (j.error) throw new ErreurBuffer(j.error.message || 'Erreur Buffer.', 'refus');
    return { resultat: j.result, session: r.headers.get('mcp-session-id') };
  }
}
async function ouvrirSession() {
  const { resultat, session: id } = await envoyer('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Postier', version: '0.1.0' } });
  session = { id, version: resultat.protocolVersion || '2025-06-18' };
  await envoyer('notifications/initialized', {}, { notification: true });
}
async function outil(nom, args, delai) {
  if (!session) await ouvrirSession();
  const { resultat } = await envoyer('tools/call', { name: nom, arguments: args }, { delai });
  const textes = (resultat.content || []).filter(c => c.type === 'text').map(c => c.text);
  if (resultat.isError) {
    const t = textes.join(' ').slice(0, 500);
    if (/\b429\b|too many requests|rate limit/i.test(t)) throw new ErreurBuffer('Trop de demandes à Buffer pour le moment. Postier réessaiera tout seul.', 'quota', 900000);
    throw new ErreurBuffer(t || 'Buffer a refusé la demande.', 'refus');
  }
  try { return JSON.parse(textes[0]); } catch (e) { return resultat.structuredContent || textes[0] || null; }
}

/* ---------------- Ce dont Postier a besoin ---------------- */
async function compte() {
  const c = await outil('get_account', {});
  const o = (c.organizations || [])[0];
  if (!o) throw new ErreurBuffer('Aucun espace trouvé dans ton compte Buffer.', 'refus');
  stock.connexion.compte = { nom: c.name || '', fuseau: c.timezone || '', organisation: o.organizationId, reseauxMax: (o.limits || {}).channels || 3, attenteMax: (o.limits || {}).scheduledPosts || 10 };
  stock.sauverConnexion();
  return stock.connexion.compte;
}
async function canaux() {
  const c = stock.connexion.compte || await compte();
  const liste = await outil('list_channels', { organizationId: c.organisation });
  stock.connexion.canaux = (Array.isArray(liste) ? liste : liste.channels || []).map(x => ({
    id: x.id || x.channelId, service: x.service, type: x.type || '', nom: x.displayName || x.name || '', avatar: x.avatar || '',
    deconnecte: !!x.isDisconnected, bloque: !!x.isLocked
  }));
  stock.sauverConnexion();
  return stock.connexion.canaux;
}

async function deposerVideo(fichier, nom) {
  const taille = fs.statSync(fichier).size;
  if (taille > TAILLE_MAX) throw new ErreurBuffer('La vidéo dépasse 100 Mo, le maximum accepté ici.', 'refus');
  const c = stock.connexion.compte || await compte();
  const a = await outil('upload_asset', { organizationId: c.organisation, file: { name: nom, size: taille } });
  if (!a || !a.upload || !a.upload.url) throw new ErreurBuffer('Buffer n’a pas donné d’adresse d’envoi.', 'refus');
  const r = await appel(a.upload.url, {
    method: a.upload.method || 'PUT', headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(taille) },
    body: fs.createReadStream(fichier), duplex: 'half'
  }, 30 * 60000);
  const t = await r.text();
  if (!r.ok) throw new ErreurBuffer('Buffer a refusé la vidéo : ' + t.slice(0, 200), r.status >= 500 ? 'reseau' : 'refus');
  let fiche = {}; try { fiche = JSON.parse(t); } catch (e) { /* le statut est relu juste après */ }
  for (let i = 0; fiche.status !== 'ready'; i++) {
    if (fiche.status === 'failed') throw new ErreurBuffer('Buffer n’arrive pas à lire cette vidéo.', 'refus');
    if (i >= 20) throw new ErreurBuffer('Buffer met trop de temps à préparer la vidéo.', 'reseau');
    await new Promise(ok => setTimeout(ok, 5000));
    const l = await outil('list_assets', { organizationId: c.organisation, ids: [a.id] });
    fiche = (Array.isArray(l) ? l : l.assets || [])[0] || {};
  }
  return { id: a.id, vignette: fiche.thumbnail || '' };
}

const identifiant = p => p && (p.id || p.postId || (p.post && p.post.id));
async function creerPost(args) {
  const id = identifiant(await outil('create_post', args, 90000));
  if (!id) throw new ErreurBuffer('Buffer n’a pas confirmé le post.', 'reseau');
  return id;
}
async function listerPosts(filtres) {
  const c = stock.connexion.compte || await compte();
  const out = [];
  let after;
  for (let page = 0; page < 5; page++) {
    const r = await outil('list_posts', { organizationId: c.organisation, first: 100, ...filtres, ...(after ? { after } : {}) });
    out.push(...(r.edges || []).map(e => e.node || e));
    if (!r.pageInfo || !r.pageInfo.hasNextPage) return { posts: out, complet: true };
    after = r.pageInfo.endCursor;
  }
  return { posts: out, complet: false };
}

module.exports = {
  ErreurBuffer, TAILLE_MAX, connecte, commencerConnexion, finirConnexion, utiliserCle, deconnecter,
  compte, canaux, deposerVideo, creerPost, listerPosts,
  deplacerPost: (id, dueAt) => outil('edit_post', { postId: id, mode: 'customScheduled', dueAt }),
  supprimerPost: id => outil('delete_post', { postId: id })
};
