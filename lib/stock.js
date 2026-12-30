'use strict';
/* Rangement local : tout reste dans le dossier « .postier » de l'utilisateur, jamais dans le dossier de l'appli
   (on peut donc partager l'appli sans partager sa connexion). */
const fs = require('fs');
const os = require('os');
const path = require('path');

const DOSSIER = process.env.POSTIER_DONNEES || path.join(os.homedir(), '.postier');
const VIDEOS = path.join(DOSSIER, 'videos');
const VIGNETTES = path.join(DOSSIER, 'vignettes');
for (const d of [DOSSIER, VIDEOS, VIGNETTES]) fs.mkdirSync(d, { recursive: true });

function lire(nom, defaut) {
  const f = path.join(DOSSIER, nom);
  if (!fs.existsSync(f)) return defaut;
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) {
    // Fichier abîmé : on le garde de côté plutôt que de l'écraser en silence.
    fs.renameSync(f, f + '.abime-' + Date.now());
    return defaut;
  }
}
function ecrire(nom, valeur) {
  const f = path.join(DOSSIER, nom);
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(valeur, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, f);
}

const connexion = lire('connexion.json', {});
const envois = lire('envois.json', []);

module.exports = {
  DOSSIER, VIDEOS, VIGNETTES, lire, ecrire,
  connexion, envois,
  sauverConnexion: () => ecrire('connexion.json', connexion),
  sauverEnvois: () => ecrire('envois.json', envois)
};
