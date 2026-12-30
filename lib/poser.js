'use strict';
/* Pose une mise à jour déjà vérifiée. Lancé par maj.js depuis le dossier des données, une fois Postier arrêté :
   garde l'ancienne version de côté, pose la nouvelle, relance Postier. S'il ne répond pas, l'ancienne revient.
   Ce fichier ne dépend d'aucun autre : tous les autres sont en train d'être remplacés. */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const [appli, dossier, port, version, ancien] = process.argv.slice(2);
const neuf = path.join(dossier, 'neuf'), avant = path.join(dossier, 'avant');
const ENTIERS = ['lib', 'public', 'tests']; // dossiers remplacés en entier ; le reste du dossier n'est pas touché
const attendre = ms => new Promise(ok => setTimeout(ok, ms));
const noter = t => { try { fs.appendFileSync(path.join(dossier, 'journal.txt'), new Date().toISOString() + ' ' + t + '\n'); } catch (e) { /* sans journal */ } };

function copier(de, vers, noms) {
  for (const n of noms) {
    const source = path.join(de, n), cible = path.join(vers, n);
    if (ENTIERS.includes(n)) fs.rmSync(cible, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    if (fs.existsSync(source)) fs.cpSync(source, cible, { recursive: true, force: true });
  }
}
async function lancer(attendue) {
  const p = spawn(process.execPath, [path.join(appli, 'serveur.js')], { detached: true, stdio: 'ignore', windowsHide: true, cwd: appli });
  let mort = false; p.on('exit', () => { mort = true; }); p.on('error', () => { mort = true; });
  for (let i = 0; i < 60 && !mort; i++) {
    await attendre(250);
    try {
      const r = await (await fetch(`http://127.0.0.1:${port}/api/ping`, { signal: AbortSignal.timeout(1500) })).json();
      if (r.postier && (!attendue || r.version === attendue)) { p.unref(); return true; }
    } catch (e) { /* pas encore prêt */ }
  }
  p.kill();
  return false;
}

(async () => {
  for (let i = 0; i < 60; i++) { try { process.kill(+ancien, 0); await attendre(200); } catch (e) { break; } }
  const noms = fs.readdirSync(neuf);
  try {
    fs.rmSync(avant, { recursive: true, force: true });
    fs.mkdirSync(avant, { recursive: true });
    copier(appli, avant, noms);
  } catch (e) { noter('sauvegarde impossible, rien changé : ' + e.message); await lancer(); return process.exit(1); }
  try {
    copier(neuf, appli, noms);
    if (await lancer(version)) { noter('version ' + version + ' installée'); return process.exit(0); }
    noter('la version ' + version + ' ne répond pas');
  } catch (e) { noter('pose ratée : ' + e.message); }
  copier(avant, appli, noms);
  noter('ancienne version remise ' + ((await lancer()) ? 'et relancée' : 'mais elle ne répond pas'));
  process.exit(1);
})();
