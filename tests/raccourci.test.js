'use strict';
/* Raccourci du menu Démarrer : dans un faux menu, avec une copie de l'appli dans un dossier au nom compliqué. */
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'postier-lien-'));
test.after(() => fs.rmSync(T, { recursive: true, force: true }));

test('raccourci posé une seule fois, et refait si l’appli change de place', { skip: process.platform !== 'win32' }, () => {
  const menu = path.join(T, 'Microsoft', 'Windows', 'Start Menu', 'Programs'), lien = path.join(menu, 'Postier.lnk');
  fs.mkdirSync(menu, { recursive: true });
  const copie = nom => {
    const d = path.join(T, nom);
    fs.mkdirSync(path.join(d, 'lib'), { recursive: true });
    for (const f of ['raccourci.js', 'stock.js']) fs.copyFileSync(path.join(__dirname, '..', 'lib', f), path.join(d, 'lib', f));
    fs.writeFileSync(path.join(d, 'Postier.cmd'), '');
    return d;
  };
  const env = { ...process.env, APPDATA: T, POSTIER_DONNEES: path.join(T, 'donnees') };
  const poser = d => spawnSync(process.execPath, ['-e', 'require("./lib/raccourci").poserRaccourci().then(x => console.log(x))'], { cwd: d, env, encoding: 'utf8' }).stdout.trim();
  const cible = () => spawnSync('powershell.exe', ['-NoProfile', '-Command', '[Console]::OutputEncoding = [Text.Encoding]::UTF8; (New-Object -ComObject WScript.Shell).CreateShortcut($env:LIEN).TargetPath'], { env: { ...env, LIEN: lien }, encoding: 'utf8' }).stdout.replace(/^\uFEFF/, '').trim();
  const a = copie("l'été $HOME & co"), b = copie('ailleurs');
  assert.equal(poser(a), 'true');
  assert.equal(cible().toLowerCase(), path.join(a, 'Postier.cmd').toLowerCase());
  fs.rmSync(lien);
  assert.equal(poser(a), 'false'); assert.ok(!fs.existsSync(lien), 'supprimé par la personne : il ne revient pas');
  assert.equal(poser(b), 'true');
  assert.equal(cible().toLowerCase(), path.join(b, 'Postier.cmd').toLowerCase());
});
