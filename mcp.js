'use strict';
/* Serveur MCP de Postier : laisse Claude lire et remplir le planning. Il passe par le serveur local, jamais par Buffer
   directement, pour qu'il n'y ait qu'un seul planning.
   Installation : claude mcp add --scope user postier -- node "<dossier>/mcp.js" */
const readline = require('readline');
const { ADRESSE, assurerServeur } = require('./lib/lancer');

async function postier(methode, chemin, corps) {
  await assurerServeur();
  const r = await fetch(ADRESSE + chemin, { method: methode, headers: { 'X-Postier': '1', 'Content-Type': 'application/json' }, body: corps && JSON.stringify(corps) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.erreur || 'Erreur ' + r.status);
  return j;
}
const enClair = d => new Date(d).toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' });
const fiche = e => ({
  id: e.id, quand: enClair(e.date), date: e.date, video: e.video.nom, texte: e.texte, ...(e.titre ? { titre_youtube: e.titre } : {}), ...(e.couverture !== undefined ? { couverture: e.video.photo ? 'photo ajoutée à la fin de la vidéo' : e.couverture + ' s' } : {}),
  reseaux: e.cibles.map(c => ({ reseau: c.reseau, compte: c.nom, etat: c.etat, ...(c.texte ? { texte: c.texte } : {}), ...(c.message ? { message: c.message } : {}), ...(c.lien ? { lien: c.lien } : {}) }))
});
function pret(e) {
  if (!e.connecte) throw new Error('Buffer n’est pas connecté. Demande à la personne d’ouvrir Postier et de cliquer sur « Connecter Buffer ».');
  return e;
}
const DATE = 'Date et heure ISO 8601, par exemple 2027-01-07T18:00. Sans décalage horaire, c’est l’heure de cet ordinateur.';

const OUTILS = [
  {
    name: 'voir_planning', annotations: { readOnlyHint: true },
    description: 'Liste les réseaux connectés (avec leurs limites et un conseil d’écriture pour chacun) et les posts du planning, avec leur état : attente (gardé sur l’ordinateur), programme (chez Buffer, partira même ordinateur éteint), publie, rappel (à publier à la main), echec (lire le message).',
    inputSchema: { type: 'object', properties: {} },
    async faire() {
      const e = pret(await postier('GET', '/api/etat'));
      return { maintenant: enClair(Date.now()), reseaux: e.canaux.map(c => ({ id: c.id, reseau: c.reseau, compte: c.nom, utilisable: c.gere && !c.deconnecte && !c.bloque, caracteres_max: c.max, ...(c.hashtags ? { hashtags_max: c.hashtags } : {}), couverture: c.couverture ? 'à choisir dans la vidéo' : 'choisie par le réseau', conseil: c.conseil })), posts: e.envois.map(fiche) };
    }
  },
  {
    name: 'regarder_video', annotations: { readOnlyHint: true },
    description: 'Montre une vidéo de cet ordinateur sous forme de planche d’images datées, pour savoir de quoi elle parle et choisir la couverture. À appeler avant d’écrire les textes. Pour voir un passage de plus près, rappelle l’outil avec debut et fin. Le son n’est pas lu : si le sujet n’est pas clair à l’image, demande-le à la personne.',
    inputSchema: { type: 'object', required: ['chemin'], properties: { chemin: { type: 'string', description: 'Chemin complet du fichier vidéo.' }, debut: { type: 'number', description: 'Début du passage, en secondes.' }, fin: { type: 'number', description: 'Fin du passage, en secondes.' } } },
    async faire(a) {
      const v = await postier('POST', '/api/videos/chemin', { chemin: a.chemin });
      const p = await postier('POST', `/api/videos/${v.id}/planche`, { debut: a.debut, fin: a.fin });
      return { contenu: [
        { type: 'text', text: JSON.stringify({ video: v.nom, duree_s: v.duree, format: `${v.largeur} × ${v.hauteur}`, images_a_s: p.instants, ordre: 'de gauche à droite, puis ligne suivante' }) },
        { type: 'image', mimeType: 'image/jpeg', data: p.image }
      ] };
    }
  },
  {
    name: 'programmer_video', annotations: { destructiveHint: true, openWorldHint: true },
    description: 'Programme la publication publique d’une vidéo de cet ordinateur (MP4, MOV ou M4V, 100 Mo au plus). Écris un texte adapté à chaque réseau dans « textes » (voir les conseils de voir_planning), sans rien inventer sur la vidéo. Avant d’appeler cet outil, montre à la personne la vidéo choisie, le texte exact de chaque réseau, le titre, la couverture et la date, et attends son accord : une fois publié, un post ne se rappelle pas.',
    inputSchema: {
      type: 'object', required: ['chemin', 'texte', 'date'],
      properties: {
        chemin: { type: 'string', description: 'Chemin complet du fichier vidéo.' },
        texte: { type: 'string', description: 'Description publiée sur les réseaux absents de « textes », hashtags compris.' },
        date: { type: 'string', description: DATE },
        reseaux: { type: 'array', items: { type: 'string' }, description: 'Noms (« TikTok ») ou id donnés par voir_planning. Par défaut : tous les réseaux utilisables.' },
        textes: { type: 'object', additionalProperties: { type: 'string' }, description: 'Texte adapté à chaque réseau, hashtags compris, par nom ou id. Exemple : {"TikTok": "…", "Instagram": "…"}.' },
        couverture: { type: 'number', description: 'Instant de la vidéo, en secondes, à montrer comme couverture : image nette, sujet visible, titre lisible. Utilisé par TikTok et Instagram ; les autres réseaux choisissent eux-mêmes.' },
        photo_couverture: { type: 'string', description: 'À la place de « couverture » : chemin complet d’une photo de cet ordinateur (JPEG, PNG ou WebP), si la personne en fournit une. Elle est ajoutée une demi-seconde à la fin de la vidéo, sur tous les réseaux choisis : préviens-la.' },
        titre_youtube: { type: 'string', description: 'Obligatoire si YouTube est choisi, 100 caractères au plus.' },
        contenu_ia: { type: 'boolean', description: 'Signaler la vidéo comme créée avec l’IA.' },
        pour_enfants: { type: 'boolean', description: 'YouTube : vidéo destinée aux enfants. Non par défaut.' }
      }
    },
    async faire(a) {
      const e = pret(await postier('GET', '/api/etat'));
      const ok = e.canaux.filter(c => c.gere && !c.deconnecte && !c.bloque);
      const chercher = nom => {
        const l = e.canaux.filter(c => c.id === nom || c.reseau.toLowerCase() === String(nom).toLowerCase());
        if (!l.length) throw new Error(`Réseau inconnu : ${nom}. Disponibles : ${ok.map(c => c.reseau).join(', ') || 'aucun'}.`);
        return l.map(c => c.id);
      };
      const reseaux = a.reseaux && a.reseaux.length ? a.reseaux.flatMap(chercher) : ok.map(c => c.id);
      const textes = Object.fromEntries(Object.entries(a.textes || {}).flatMap(([n, t]) => chercher(n).map(id => [id, t])));
      const date = new Date(a.date);
      if (isNaN(date)) throw new Error('Date illisible : ' + a.date);
      const v = await postier('POST', '/api/videos/chemin', { chemin: a.chemin });
      let video = v;
      if (a.photo_couverture) video = await postier('POST', `/api/videos/${v.id}/photo`, { chemin: a.photo_couverture });
      // Vignette du planning : utile, mais son absence ne doit pas empêcher de programmer.
      else await postier('POST', `/api/videos/${v.id}/vignette`, { seconde: a.couverture === undefined ? Math.min(1, v.duree / 3) : a.couverture }).catch(() => {});
      const r = await postier('POST', '/api/envois', { videoId: video.id, couverture: a.photo_couverture ? undefined : a.couverture, texte: a.texte, titre: a.titre_youtube || '', date: date.toISOString(), reseaux, textes, ia: !!a.contenu_ia, enfants: !!a.pour_enfants });
      return { note: 'Ajouté au planning. L’envoi à Buffer se fait dans la foulée : vérifie l’état avec voir_planning.', post: fiche(r.envois.find(x => x.id === r.id)) };
    }
  },
  {
    name: 'deplacer_post', annotations: { destructiveHint: false, openWorldHint: true },
    description: 'Change la date d’un post pas encore publié.',
    inputSchema: { type: 'object', required: ['id', 'date'], properties: { id: { type: 'string' }, date: { type: 'string', description: DATE } } },
    async faire(a) {
      const date = new Date(a.date);
      if (isNaN(date)) throw new Error('Date illisible : ' + a.date);
      const r = await postier('POST', `/api/envois/${encodeURIComponent(a.id)}/deplacer`, { date: date.toISOString() });
      return fiche(r.envois.find(x => x.id === a.id));
    }
  },
  {
    name: 'annuler_post', annotations: { destructiveHint: true, openWorldHint: true },
    description: 'Annule un post du planning et le supprime de Buffer. Définitif : demande l’accord de la personne avant. Ce qui est déjà en ligne y reste.',
    inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
    async faire(a) { await postier('DELETE', '/api/envois/' + encodeURIComponent(a.id)); return { annule: a.id }; }
  }
];

async function repondre({ method, params }) {
  if (method === 'initialize') return { protocolVersion: params.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'postier', version: '0.1.0' }, instructions: 'Planning de publication de vidéos sur les réseaux sociaux. Quand la personne veut poster une vidéo : 1) voir_planning pour les réseaux, leurs limites et leurs conseils ; 2) regarder_video pour comprendre la vidéo et repérer la meilleure couverture (ou utilise la photo que la personne fournit) ; 3) propose en une fois un texte par réseau, le titre YouTube, la couverture et la date ; 4) après son accord, programmer_video ; 5) vérifie avec voir_planning. Montre toujours le post complet et attends l’accord de la personne avant de programmer ou d’annuler.' };
  if (method === 'ping') return {};
  if (method === 'tools/list') return { tools: OUTILS.map(({ faire, ...o }) => o) };
  if (method === 'tools/call') {
    const o = OUTILS.find(x => x.name === params.name);
    if (!o) throw Object.assign(new Error('Outil inconnu : ' + params.name), { code: -32602 });
    try { const r = await o.faire(params.arguments || {}); return { content: r.contenu || [{ type: 'text', text: JSON.stringify(r, null, 1) }] }; }
    catch (e) { return { isError: true, content: [{ type: 'text', text: e.message }] }; }
  }
  throw Object.assign(new Error('Méthode inconnue : ' + method), { code: -32601 });
}

readline.createInterface({ input: process.stdin }).on('line', async ligne => {
  let m;
  try { m = JSON.parse(ligne); } catch (e) { return; }
  if (m.id === undefined) return; // simple notification
  let r;
  try { r = { result: await repondre(m) }; } catch (e) { r = { error: { code: e.code || -32603, message: e.message } }; }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, ...r }) + '\n');
});
