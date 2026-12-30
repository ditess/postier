'use strict';
/* Ajoute Postier au menu Démarrer de Windows, pour que la recherche le trouve. Une seule fois par dossier : un raccourci
   supprimé par la personne ne revient pas, mais il est refait si l'appli change de place. */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { lire, ecrire } = require('./stock');

const APPLI = path.join(__dirname, '..');

async function poserRaccourci() {
  const menu = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  if (process.platform !== 'win32' || !path.isAbsolute(menu) || !fs.existsSync(menu)) return false;
  if (lire('raccourci.json', {}).appli === APPLI) return false;
  const lien = path.join(menu, 'Postier.lnk');
  // Les chemins passent par l'environnement : un nom de dossier avec une apostrophe ou un $ reste un simple texte.
  const ordre = '$l = (New-Object -ComObject WScript.Shell).CreateShortcut($env:POSTIER_LIEN); $l.TargetPath = Join-Path $env:POSTIER_APPLI "Postier.cmd"; '
    + '$l.WorkingDirectory = $env:POSTIER_APPLI; $l.IconLocation = (Join-Path $env:POSTIER_APPLI "postier.ico") + ",0"; $l.WindowStyle = 7; $l.Save()';
  return new Promise(ok => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference = 'Stop'; " + ordre],
      { stdio: 'ignore', windowsHide: true, timeout: 20000, env: { ...process.env, POSTIER_LIEN: lien, POSTIER_APPLI: APPLI } });
    p.on('error', () => ok(false));
    p.on('exit', code => {
      const pose = code === 0 && fs.existsSync(lien);
      if (pose) ecrire('raccourci.json', { appli: APPLI });
      ok(pose);
    });
  });
}
module.exports = { poserRaccourci };
