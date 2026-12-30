'use strict';
/* Publie une nouvelle version de Postier pour tout le monde :
     node publier.js "Ce qui change, en une phrase"            → 0.1.0 devient 0.1.1
     node publier.js --grande "Ce qui change"                  → 0.1.0 devient 0.2.0
   Les essais passent d'abord ; s'ils échouent, rien ne part. Ensuite chaque Postier installé propose la mise à jour. */
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

process.chdir(__dirname);
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const essai = (...a) => { try { return git(...a); } catch (e) { return null; } };
const stop = m => { console.error('\n' + m + '\n'); process.exit(1); };

const mots = process.argv.slice(2), grande = mots.includes('--grande');
const nouveautes = mots.filter(x => x !== '--grande').join(' ').trim();
if (!fs.existsSync('.git')) stop('Ce dossier n’est pas la copie de travail : il n’est pas relié à Git.');
const origine = essai('remote', 'get-url', 'origin');
if (!origine) stop('Aucun dépôt GitHub n’est encore relié. Fais-le une fois :\n  git remote add origin https://github.com/TON-COMPTE/postier.git');
const local = process.env.POSTIER_ESSAI_PUBLIER; // dépôt local, pour les essais
const depot = (/github\.com[/:]([\w-]+)\/([\w.-]+?)(?:\.git)?$/.exec(origine) || (local ? [0, 'essai', 'postier'] : [])).slice(1);
if (depot.length !== 2) stop('Le dépôt relié n’est pas sur GitHub : ' + origine);
if (git('branch', '--show-current') !== 'main') stop('Reviens d’abord sur la branche « main ».');

const lire = () => JSON.parse(fs.readFileSync('package.json', 'utf8'));
let fiche = lire();
const tag = v => 'v' + v;
const envoyer = v => {
  console.log('Envoi sur GitHub…');
  const r = spawnSync('git', ['push', '--atomic', 'origin', 'main', tag(v)], { stdio: 'inherit' });
  if (r.status) stop('L’envoi n’est pas passé, personne n’a reçu cette version. Relance la même commande : elle reprendra l’envoi.');
  console.log(`\nPostier ${v} est en ligne. Chaque Postier le proposera à sa prochaine ouverture (compte 5 minutes).\n`);
};

// Une version prête mais jamais partie (coupure de réseau) : on reprend l'envoi, sans en créer une autre.
const distants = essai('ls-remote', '--tags', 'origin');
if (distants === null) stop('GitHub ne répond pas ou refuse l’accès à ' + origine);
if (essai('rev-parse', '-q', '--verify', 'refs/tags/' + tag(fiche.version)) && !distants.includes('refs/tags/' + tag(fiche.version))) { envoyer(fiche.version); process.exit(0); }
if (!nouveautes) stop('Dis ce qui change, par exemple :\n  node publier.js "Le planning affiche les vignettes"');

const suspects = git('ls-files', '--cached', '--others', '--exclude-standard').split('\n').filter(f => /(^|\/)(\.env|connexion\.json|envois\.json)|\.(pem|key|mp4|mov|m4v)$/i.test(f));
if (suspects.length) stop('Ces fichiers ne doivent pas partir en public :\n  ' + suspects.join('\n  '));

console.log('Essais…');
const t = spawnSync(process.execPath, ['--test'], { encoding: 'utf8' });
if (t.status) stop('Les essais échouent, rien n’est publié.\n' + (t.stdout || '').split('\n').filter(l => /✖|not ok/.test(l)).slice(0, 8).join('\n'));

const [a, b, c] = fiche.version.split('.').map(Number);
const dejaSortie = distants.includes('refs/tags/' + tag(fiche.version));
const version = !dejaSortie ? fiche.version : grande ? `${a}.${b + 1}.0` : `${a}.${b}.${c + 1}`;
const original = fs.readFileSync('package.json');
fiche = { ...fiche, version, nouveautes, repository: 'github:' + depot.join('/') };
fs.writeFileSync('package.json', JSON.stringify(fiche, null, 2) + '\n');
// L'adresse e-mail personnelle ne doit pas se retrouver en public dans l'historique.
const qui = ['-c', 'user.name=' + depot[0], '-c', `user.email=${depot[0]}@users.noreply.github.com`];
try {
  git('add', '-A');
  git(...qui, 'commit', '-m', `Postier ${version} : ${nouveautes}`, ...(process.env.POSTIER_SIGNATURE ? ['-m', process.env.POSTIER_SIGNATURE] : []));
  git(...qui, 'tag', '-a', tag(version), '-m', nouveautes);
} catch (e) { fs.writeFileSync('package.json', original); stop('Git a refusé l’enregistrement : ' + (e.stderr || e.message)); }
envoyer(version);
