'use strict';
/* Mises à jour. Postier regarde sur GitHub si une version plus récente a été publiée ; la personne clique, et Postier
   télécharge, essaie la nouvelle version à part, puis se remplace et se relance (voir poser.js).
   Rien n'est installé sans clic, et les données (dossier « .postier ») ne sont jamais touchées. */
const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');
const stock = require('./stock');

const APPLI = path.join(__dirname, '..');
const DOSSIER = path.join(stock.DOSSIER, 'maj');
const moi = JSON.parse(fs.readFileSync(path.join(APPLI, 'package.json'), 'utf8'));
const depot = (String(moi.repository || '').match(/^github:([\w-]+\/[\w.-]+)$/) || [])[1];
// POSTIER_MAJ remplace GitHub pendant les essais.
const BASE = process.env.POSTIER_MAJ;
const FICHE = BASE ? BASE + '/package.json' : depot && `https://raw.githubusercontent.com/${depot}/main/package.json`;
const ARCHIVE = v => (BASE ? `${BASE}/v${v}.tar.gz` : `https://codeload.github.com/${depot}/tar.gz/refs/tags/v${v}`);
const INDISPENSABLES = ['package.json', 'serveur.js', 'ouvrir.js', 'lib/maj.js', 'lib/poser.js', 'public/index.html', 'public/app.js'];
const MO = 1024 * 1024;

const refus = message => Object.assign(new Error(message), { genre: 'maj' });
const parties = v => { const m = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/.exec(v || ''); return m && m.slice(1).map(Number); };
function plusRecente(a, b) {
  const x = parties(a), y = parties(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/* La copie qui sert à développer (reliée à Git) ne se remplace pas elle-même : elle perdrait le travail en cours. */
const atelier = fs.existsSync(path.join(APPLI, '.git'));
let disponible = null, vuLe = 0, enCours = false;
const etat = () => ({ version: moi.version, disponible, atelier, active: !!FICHE });

async function telecharger(url, max, delai) {
  let r;
  try { r = await fetch(url, { signal: AbortSignal.timeout(delai), cache: 'no-store' }); }
  catch (e) { throw refus('Pas de réponse du site des mises à jour. Vérifie ta connexion, puis réessaie.'); }
  if (!r.ok) throw refus('Le site des mises à jour a répondu par une erreur (' + r.status + '). Réessaie plus tard.');
  const morceaux = []; let n = 0;
  for await (const m of r.body) { n += m.length; if (n > max) throw refus('Mise à jour refusée : fichier trop gros.'); morceaux.push(m); }
  return Buffer.concat(morceaux);
}

async function chercher() {
  if (!FICHE || atelier) return etat();
  vuLe = Date.now();
  let fiche;
  try { fiche = JSON.parse((await telecharger(FICHE, 64 * 1024, 10000)).toString('utf8')); }
  catch (e) { throw e.genre ? e : refus('La fiche de mise à jour est illisible.'); }
  disponible = fiche.name === 'postier' && plusRecente(fiche.version, moi.version)
    ? { version: fiche.version, nouveautes: String(fiche.nouveautes || '').slice(0, 600) } : null;
  return etat();
}
/* Contrôle discret : une panne de réseau ne doit gêner personne. */
function chercherSiBesoin(age = 30 * 60000) { if (!process.env.POSTIER_SANS_MAJ && Date.now() - vuLe > age) chercher().catch(() => {}); }
function demarrer() { chercherSiBesoin(0); setInterval(() => chercherSiBesoin(), 3 * 3600000).unref(); }

/* Lecture d'une archive .tar : seulement des fichiers et des dossiers, jamais hors du dossier prévu. */
function deballer(archive, vers) {
  let t;
  try { t = zlib.gunzipSync(archive, { maxOutputLength: 60 * MO }); } catch (e) { throw refus('Mise à jour abîmée pendant le téléchargement. Réessaie.'); }
  const texte = (d, l) => t.toString('utf8', d, d + l).split('\0')[0];
  for (let p = 0; p + 512 <= t.length && t[p];) {
    const genre = texte(p + 156, 1) || '0', taille = parseInt(texte(p + 124, 12).trim() || '0', 8), debut = p + 512;
    const nom = [texte(p + 345, 155), texte(p, 100)].filter(Boolean).join('/').split('/').slice(1).filter(Boolean);
    if (!Number.isSafeInteger(taille) || debut + taille > t.length) throw refus('Mise à jour abîmée pendant le téléchargement. Réessaie.');
    p = debut + Math.ceil(taille / 512) * 512;
    if (genre === 'g' || genre === 'x' || !nom.length) continue;
    if ((genre !== '0' && genre !== '5') || nom.some(x => x === '..' || x === '.' || x === '.git' || /[\\:]/.test(x))) throw refus('Mise à jour refusée : contenu inattendu.');
    const f = path.join(vers, ...nom);
    if (genre === '5') { fs.mkdirSync(f, { recursive: true }); continue; }
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, t.subarray(debut, debut + taille));
  }
}

function verifier(neuf, version) {
  for (const f of INDISPENSABLES) if (!fs.existsSync(path.join(neuf, f))) throw refus('Mise à jour incomplète, rien n’a été changé.');
  const fiche = JSON.parse(fs.readFileSync(path.join(neuf, 'package.json'), 'utf8'));
  if (fiche.name !== 'postier' || fiche.version !== version) throw refus('Mise à jour refusée : ce n’est pas la version annoncée.');
  const noeud = +(/(\d+)/.exec((fiche.engines || {}).node) || [])[1] || 0;
  if (+process.versions.node.split('.')[0] < noeud) throw refus(`Cette version demande Node.js ${noeud} ou plus. Installe-le depuis nodejs.org, puis réessaie.`);
  for (const d of ['', 'lib', 'public']) for (const f of fs.readdirSync(path.join(neuf, d))) {
    if (f.endsWith('.js')) try { vm.compileFunction(fs.readFileSync(path.join(neuf, d, f), 'utf8')); } catch (e) { throw refus('Cette version contient une erreur (' + f + '), rien n’a été changé.'); }
  }
}

/* La nouvelle version doit démarrer pour de vrai, à part et sans tes données, avant de remplacer quoi que ce soit. */
async function essayer(neuf, version) {
  const port = await new Promise((ok, non) => { const s = net.createServer().on('error', non).listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const donnees = path.join(DOSSIER, 'essai');
  const p = spawn(process.execPath, [path.join(neuf, 'serveur.js')], { stdio: 'ignore', windowsHide: true, env: { ...process.env, POSTIER_PORT: String(port), POSTIER_DONNEES: donnees, POSTIER_SANS_MAJ: '1', POSTIER_SANS_NAVIGATEUR: '1' } });
  let mort = false; p.on('exit', () => { mort = true; }); p.on('error', () => { mort = true; });
  try {
    for (let i = 0; i < 50 && !mort; i++) {
      await new Promise(ok => setTimeout(ok, 200));
      try { if ((await (await fetch(`http://127.0.0.1:${port}/api/ping`, { signal: AbortSignal.timeout(1000) })).json()).version === version) return; } catch (e) { /* pas encore prête */ }
    }
    throw refus('La nouvelle version ne démarre pas sur ce PC. Rien n’a été changé.');
  } finally { p.kill(); }
}

async function preparer() {
  if (atelier) throw refus('Cette copie est reliée à Git : elle ne se remplace pas toute seule.');
  if (enCours) throw refus('La mise à jour est déjà en cours.');
  enCours = true;
  try {
    await chercher();
    if (!disponible) throw refus('Postier est déjà à jour.');
    const { version } = disponible, neuf = path.join(DOSSIER, 'neuf');
    fs.rmSync(DOSSIER, { recursive: true, force: true, maxRetries: 5 });
    fs.mkdirSync(neuf, { recursive: true });
    deballer(await telecharger(ARCHIVE(version), 30 * MO, 120000), neuf);
    verifier(neuf, version);
    await essayer(neuf, version);
    return version;
  } catch (e) {
    enCours = false;
    if (e.genre) throw e;
    console.error(e);
    throw refus('La mise à jour n’a pas pu se préparer. Rien n’a été changé.');
  }
}

/* Un programme ne peut pas se remplacer pendant qu'il tourne : un petit programme à part prend le relais. */
function poser(version, port) {
  const relais = path.join(DOSSIER, 'poser.js');
  fs.copyFileSync(path.join(__dirname, 'poser.js'), relais);
  spawn(process.execPath, [relais, APPLI, DOSSIER, String(port), version, String(process.pid)], { detached: true, stdio: 'ignore', windowsHide: true, cwd: DOSSIER }).unref();
}

const liberer = () => { enCours = false; };

module.exports = { etat, chercher, liberer, chercherSiBesoin, demarrer, preparer, poser, plusRecente, deballer };
