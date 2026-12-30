'use strict';
/* Mises à jour de bout en bout : une copie installée, des versions servies par un faux GitHub, et de vraies relances. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { execFileSync, spawn, spawnSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const RACINE = path.join(__dirname, '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'postier-maj-'));
const env = { ...process.env }; delete env.NODE_TEST_CONTEXT; // un Node lancé d'ici n'est pas un sous-essai
const attendre = ms => new Promise(ok => setTimeout(ok, ms));
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=essai', '-c', 'user.email=essai@exemple.fr', ...a], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
const portLibre = () => new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

function copie(nom, version, change) {
  const d = path.join(T, nom);
  fs.cpSync(RACINE, d, { recursive: true, filter: f => !/[\\/](\.git|node_modules|donnees)$/.test(f) });
  const f = path.join(d, 'package.json'), p = JSON.parse(fs.readFileSync(f, 'utf8'));
  fs.writeFileSync(f, JSON.stringify({ ...p, version, nouveautes: 'Essai ' + version }, null, 2));
  if (change) change(d);
  return d;
}
/* Même archive que celle de GitHub : elle sort de « git archive ». */
function archive(d, version) {
  git(d, 'init', '-q', '-b', 'main'); git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', version);
  return git(d, 'archive', '--format=tar.gz', `--prefix=postier-${version}/`, 'HEAD');
}

const site = { fiche: null, archives: {} };
let faux, base;
before(async () => {
  faux = http.createServer((req, res) => {
    const v = (/^\/v(.+)\.tar\.gz$/.exec(req.url) || [])[1];
    if (req.url === '/package.json' && site.fiche) return res.end(JSON.stringify(site.fiche));
    if (v && site.archives[v]) return res.end(site.archives[v]);
    res.writeHead(404).end();
  });
  await new Promise(ok => faux.listen(0, '127.0.0.1', ok));
  base = 'http://127.0.0.1:' + faux.address().port;
});
const ouverts = [];
after(async () => {
  for (const p of ouverts) await p.quitter();
  faux.close();
  await attendre(600);
  fs.rmSync(T, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

async function installe(nom, change) {
  const appli = copie(nom, '0.1.0', change), port = await portLibre(), donnees = path.join(T, nom + '-donnees');
  spawn(process.execPath, ['serveur.js'], { cwd: appli, stdio: 'ignore', windowsHide: true, env: { ...env, POSTIER_PORT: String(port), POSTIER_DONNEES: donnees, POSTIER_MAJ: base, POSTIER_SANS_NAVIGATEUR: '1' } });
  const appel = async (m, c) => { const r = await fetch(`http://127.0.0.1:${port}${c}`, { method: m, headers: { 'X-Postier': '1' }, signal: AbortSignal.timeout(60000) }); return { code: r.status, ...(await r.json()) }; };
  const version = async () => { try { return (await appel('GET', '/api/ping')).version; } catch (e) { return null; } };
  const jusqua = async (v, s = 40) => { for (let i = 0; i < s * 4; i++) { if (await version() === v) return true; await attendre(250); } return false; };
  const p = { appli, donnees, appel, version, jusqua, quitter: () => appel('POST', '/api/quitter').catch(() => {}) };
  ouverts.push(p);
  assert.ok(await jusqua('0.1.0', 10), 'Postier démarre');
  return p;
}
function publie(version, change) {
  site.archives[version] = archive(copie('v' + version, version, change), version);
  site.fiche = { name: 'postier', version, nouveautes: 'Essai ' + version };
}
const lireVersion = d => JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')).version;

test('une nouvelle version s’installe et Postier revient tout seul', async () => {
  const p = await installe('pote', d => fs.writeFileSync(path.join(d, 'lib', 'vieux.js'), '// disparaît à la version suivante\n'));
  assert.equal((await p.appel('GET', '/api/etat')).maj.disponible, null);
  assert.equal((await p.appel('POST', '/api/maj/installer')).code, 400, 'rien à installer');
  fs.writeFileSync(path.join(p.donnees, 'envois.json'), '[]'); fs.writeFileSync(path.join(p.appli, 'mes-notes.txt'), 'à moi');
  publie('0.2.0', d => { fs.rmSync(path.join(d, 'lib', 'vieux.js'), { force: true }); fs.writeFileSync(path.join(d, 'public', 'neuf.css'), 'a{}'); });
  assert.equal((await p.appel('POST', '/api/maj/chercher')).maj.disponible.version, '0.2.0');
  const r = await p.appel('POST', '/api/maj/installer');
  assert.equal(r.code, 200, r.erreur); assert.equal(r.version, '0.2.0');
  assert.ok(await p.jusqua('0.2.0'), 'la nouvelle version répond');
  assert.equal(lireVersion(p.appli), '0.2.0');
  assert.ok(fs.existsSync(path.join(p.appli, 'public', 'neuf.css')));
  assert.ok(!fs.existsSync(path.join(p.appli, 'lib', 'vieux.js')), 'les fichiers abandonnés disparaissent');
  assert.equal(fs.readFileSync(path.join(p.appli, 'mes-notes.txt'), 'utf8'), 'à moi');
  assert.ok(fs.existsSync(path.join(p.donnees, 'envois.json')), 'les données restent');
  assert.ok(fs.readFileSync(path.join(p.appli, 'Postier.cmd'), 'latin1').includes('\r\n'), 'le lanceur garde ses fins de ligne Windows');
});

test('une version qui ne démarre pas n’est jamais posée', async () => {
  const p = await installe('casse');
  publie('0.3.0', d => fs.writeFileSync(path.join(d, 'serveur.js'), 'process.exit(1);\n'));
  const r = await p.appel('POST', '/api/maj/installer');
  assert.equal(r.code, 400); assert.match(r.erreur, /ne démarre pas/);
  publie('0.3.1', d => fs.appendFileSync(path.join(d, 'public', 'app.js'), '\n)('));
  assert.match((await p.appel('POST', '/api/maj/installer')).erreur, /contient une erreur \(app\.js\)/);
  assert.equal(await p.version(), '0.1.0'); assert.equal(lireVersion(p.appli), '0.1.0');
});

test('si la version posée ne tient pas, l’ancienne revient', async () => {
  const p = await installe('retour');
  // Elle démarre pendant l'essai à part, mais plus une fois en place.
  publie('0.4.0', d => { const f = path.join(d, 'serveur.js'); fs.writeFileSync(f, "if (!process.env.POSTIER_SANS_MAJ) process.exit(1);\n" + fs.readFileSync(f, 'utf8')); });
  assert.equal((await p.appel('POST', '/api/maj/installer')).code, 200);
  await attendre(1500);
  assert.ok(await p.jusqua('0.1.0'), 'l’ancienne version est de retour');
  assert.equal(lireVersion(p.appli), '0.1.0');
  assert.match(fs.readFileSync(path.join(p.donnees, 'maj', 'journal.txt'), 'utf8'), /ancienne version remise et relancée/);
});

test('une archive piégée ou une fausse version est refusée', async () => {
  const p = await installe('piege');
  const bloc = (nom, contenu, genre = '0') => {
    const h = Buffer.alloc(512); h.write(nom, 0); h.write(contenu.length.toString(8).padStart(11, '0'), 124); h.write(genre, 156);
    return Buffer.concat([h, Buffer.from(contenu), Buffer.alloc((512 - contenu.length % 512) % 512)]);
  };
  const essai = async (v, ...blocs) => { site.fiche = { name: 'postier', version: v }; site.archives[v] = zlib.gzipSync(Buffer.concat([...blocs, Buffer.alloc(1024)])); return (await p.appel('POST', '/api/maj/installer')).erreur; };
  assert.match(await essai('0.5.0', bloc('x/../../dehors.txt', 'non')), /contenu inattendu/);
  assert.match(await essai('0.5.1', bloc('x/C:\\dehors.txt', 'non')), /contenu inattendu/);
  assert.match(await essai('0.5.2', bloc('x/lien', '', '2')), /contenu inattendu/);
  assert.match(await essai('0.5.3', bloc('x/lisezmoi.txt', 'vide')), /incomplète/);
  site.fiche = { name: 'postier', version: '0.5.4' }; site.archives['0.5.4'] = site.archives['0.2.0'];
  assert.match((await p.appel('POST', '/api/maj/installer')).erreur, /pas la version annoncée/);
  assert.equal(await p.version(), '0.1.0');
});

test('publier envoie la version, puis la suivante, sans l’e-mail personnel', { skip: !!process.env.POSTIER_ESSAI_PUBLIER }, () => {
  const distant = path.join(T, 'distant.git'), d = copie('atelier', '0.1.0');
  fs.rmSync(path.join(d, 'tests', 'maj.test.js')); // sinon les essais se relanceraient eux-mêmes sans fin
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', distant], { env });
  git(d, 'init', '-q', '-b', 'main'); git(d, 'remote', 'add', 'origin', distant); git(d, 'config', 'user.email', 'perso@exemple.fr'); git(d, 'config', 'user.name', 'Perso');
  const publier = (...a) => spawnSync(process.execPath, ['publier.js', ...a], { cwd: d, env: { ...env, POSTIER_ESSAI_PUBLIER: '1' }, encoding: 'utf8' });
  let r = publier('Première version'); assert.equal(r.status, 0, r.stdout + r.stderr);
  r = publier('Correction'); assert.equal(r.status, 0, r.stderr); assert.equal(lireVersion(d), '0.1.1');
  r = publier('--grande', 'Du neuf'); assert.equal(r.status, 0, r.stderr); assert.equal(lireVersion(d), '0.2.0');
  assert.equal(publier().status, 1, 'il faut dire ce qui change');
  const log = git(distant, 'log', '--format=%ae %ce %s', 'main').toString();
  assert.doesNotMatch(log, /perso@/); assert.match(log, /Postier 0\.2\.0 : Du neuf/);
  assert.deepEqual(git(distant, 'tag').toString().trim().split('\n'), ['v0.1.0', 'v0.1.1', 'v0.2.0']);
  fs.writeFileSync(path.join(d, 'secret.pem'), 'x'); assert.match(publier('Fuite').stderr, /ne doivent pas partir/); fs.rmSync(path.join(d, 'secret.pem'));
  fs.appendFileSync(path.join(d, 'lib', 'reseaux.js'), '\nthrow new Error("cassé");\n');
  r = publier('Cassée'); assert.equal(r.status, 1); assert.match(r.stderr, /rien n’est publié/); assert.equal(lireVersion(d), '0.2.0');
});
