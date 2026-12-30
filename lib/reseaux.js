'use strict';
/* Ce que chaque réseau attend. Les règles fines (codec, format...) sont contrôlées par Buffer au moment de l'envoi. */

/* conseil : usages du réseau, donnés à Claude pour écrire un texte adapté. hashtags : au-delà, le réseau refuse le post.
   couverture : Buffer y accepte une image choisie dans la vidéo (ailleurs, le réseau choisit seul). */
const RESEAUX = {
  tiktok: { nom: 'TikTok', max: 2200, couverture: true, conseil: 'Une accroche courte et parlée, puis 3 à 5 hashtags précis (sujet et niche, pas #fyp).' },
  instagram: { nom: 'Instagram', max: 2200, couverture: true, hashtags: 5, conseil: 'La première ligne doit donner envie à elle seule, le reste est replié. 3 à 5 hashtags, jamais plus de 5.' },
  youtube: { nom: 'YouTube', max: 5000, hashtags: 60, conseil: 'Titre court, mots importants au début. Description d’une à trois phrases avec les mots que les gens cherchent, puis 1 à 3 hashtags (les trois premiers s’affichent).' },
  facebook: { nom: 'Facebook', max: 63206, conseil: 'Une ou deux phrases simples, une question si elle est naturelle. 0 à 2 hashtags.' },
  linkedin: { nom: 'LinkedIn', max: 3000, conseil: 'Ce que la personne va apprendre, ton posé, phrases courtes et aérées. 0 à 3 hashtags à la fin.' },
  threads: { nom: 'Threads', max: 500, conseil: 'Ton de conversation, court. Un seul hashtag compte.' },
  twitter: { nom: 'X', max: 280, conseil: 'Une seule idée, directe. 0 à 2 hashtags.' },
  bluesky: { nom: 'Bluesky', max: 300, conseil: 'Une seule idée, ton de conversation. 0 à 2 hashtags.' },
  mastodon: { nom: 'Mastodon', max: 500, conseil: 'Ton simple. 2 à 4 hashtags utiles à la recherche, avec une majuscule à chaque mot.' }
};

const nomReseau = service => (RESEAUX[service] || {}).nom || service;
const longueur = t => Array.from(t || '').length;
const compterHashtags = t => ((t || '').match(/(?<![\p{L}\p{N}_&/])#[\p{L}\p{N}_]+/gu) || []).length;

/** Instagram perso et groupes Facebook : Buffer ne peut qu'envoyer un rappel, la personne publie à la main. */
const surRappel = canal => (canal.service === 'instagram' && canal.type === 'profile') || (canal.service === 'facebook' && canal.type === 'group');

/** Renvoie un message d'erreur en français, ou null si tout va bien. */
function controler({ canal, texte, titre, video }) {
  const r = RESEAUX[canal.service];
  if (!r) return nomReseau(canal.service) + ' : Postier ne sait pas encore y publier une vidéo.';
  if (canal.deconnecte) return r.nom + ' : le compte est déconnecté de Buffer. Reconnecte-le, puis actualise.';
  if (canal.bloque) return r.nom + ' : ce compte est bloqué par Buffer (plus de réseaux que ton offre).';
  const n = longueur(texte);
  if (n > r.max) return `${r.nom} : le texte fait ${n} caractères, le maximum est ${r.max}.`;
  const h = compterHashtags(texte);
  if (r.hashtags && h > r.hashtags) return `${r.nom} : ${h} hashtags, le réseau en accepte ${r.hashtags} au maximum.`;
  if (canal.service === 'youtube') {
    if (!(titre || '').trim()) return 'YouTube : il faut un titre.';
    if (longueur(titre) > 100) return 'YouTube : le titre dépasse 100 caractères.';
    if (video && video.duree > 900) return 'YouTube : Buffer accepte 15 minutes au maximum.';
  }
  return null;
}

/** Réglages propres au réseau, au format de l'outil create_post de Buffer. */
function reglages({ canal, titre, video, ia, enfants }) {
  const v = video || {};
  const vertical = !v.largeur || v.hauteur >= v.largeur;
  const duree = v.duree || 0;
  const marqueIA = ia ? { isAiGenerated: true } : {};
  switch (canal.service) {
    case 'instagram': return { instagram: { type: 'reel', shouldShareToFeed: true, ...marqueIA } };
    case 'facebook': return { facebook: { type: vertical && duree <= 90 && canal.type !== 'group' ? 'reel' : 'post' } };
    case 'youtube': return { youtube: { type: vertical && duree <= 180 ? 'short' : 'regularVideo', title: titre.trim(), categoryId: '22', privacy: 'public', madeForKids: !!enfants, ...marqueIA } };
    case 'tiktok': return ia ? { tiktok: marqueIA } : undefined;
    case 'twitter': return ia ? { twitter: marqueIA } : undefined;
    default: return undefined;
  }
}

module.exports = { RESEAUX, nomReseau, surRappel, controler, reglages };
