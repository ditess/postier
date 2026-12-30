'use strict';
/* Tire des images d'une vidéo, pour que Claude puisse la voir et pour la vignette du planning. Node ne sait pas lire une
   vidéo : un navigateur déjà installé (Edge ou Chrome) le fait, sans fenêtre, sur une page de Postier. */
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { trouverNavigateur } = require('./navigateur');

const DELAI = 60000;
const travaux = new Map();
const souci = message => Object.assign(new Error(message), { genre: 'images' });

let file = Promise.resolve(); // une vidéo à la fois
/** @param {object} demande instants d'une vidéo, ou gabarit de lib/photo.js quand « photo » (octets) est donnée */
function tirer(adresse, demande, photo) { const p = file.then(() => faire(adresse, demande, photo)); file = p.catch(() => {}); return p; }

async function faire(adresse, demande, photo) {
  const prog = trouverNavigateur();
  if (!prog) throw souci('Il faut Edge ou Chrome sur ce PC pour lire les images de la vidéo.');
  const id = crypto.randomBytes(16).toString('hex'), profil = fs.mkdtempSync(path.join(os.tmpdir(), 'postier-images-'));
  let p, minuterie;
  try {
    return await new Promise((ok, non) => {
      travaux.set(id, { photo, demande: photo ? { ...demande, photo: `/api/images/${id}/photo` } : demande, ok, non: m => non(souci(m)) });
      minuterie = setTimeout(() => non(souci('La lecture des images prend trop de temps.')), DELAI);
      p = spawn(prog, ['--headless=new', '--disable-gpu', '--mute-audio', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--user-data-dir=' + profil, `${adresse}/images.html#${id}`], { stdio: 'ignore', windowsHide: true });
      p.on('error', () => non(souci('Le navigateur ne s’ouvre pas pour lire la vidéo.')));
    });
  } finally {
    clearTimeout(minuterie); travaux.delete(id);
    if (p) p.kill();
    setTimeout(() => fs.rm(profil, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }, () => {}), 500);
  }
}

/** Instants répartis dans le passage voulu, sans tomber sur la toute dernière image (souvent noire). */
function repartir(duree, debut, fin, nombre = 12) {
  const a = Math.min(Math.max(+debut || 0, 0), Math.max(duree - 0.1, 0));
  const b = Math.min(Math.max(+fin || duree, a + 0.1), Math.max(duree - 0.05, a));
  const n = Math.max(1, Math.min(nombre, Math.ceil((b - a) / 0.1) + 1));
  return Array.from({ length: n }, (_, i) => Math.round((n === 1 ? a : a + ((b - a) * i) / (n - 1)) * 100) / 100);
}

module.exports = { tirer, travaux, repartir };
