'use strict';
/* Ouvre une page dans le navigateur habituel de la personne : barre d'adresse, comptes et mots de passe enregistrés,
   ce que la fenêtre de Postier n'a pas. */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

function ouvrirPage(url) {
  if (process.env.POSTIER_SANS_NAVIGATEUR) return Promise.resolve(false); // essais automatiques
  const [prog, args] = process.platform === 'win32' ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]
    : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
  return new Promise(ok => {
    const p = spawn(prog, args, { detached: true, stdio: 'ignore' });
    p.on('error', () => ok(false));
    p.on('spawn', () => { p.unref(); ok(true); });
  });
}

/* Edge ou Chrome, pour la fenêtre de Postier et pour lire les images d'une vidéo. */
function trouverNavigateur() {
  if (process.platform === 'darwin') return ['Google Chrome', 'Microsoft Edge'].map(n => `/Applications/${n}.app/Contents/MacOS/${n}`).find(f => fs.existsSync(f)) || null;
  if (process.platform !== 'win32') return (process.env.PATH || '').split(':').flatMap(d => ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge'].map(n => path.join(d, n))).find(f => fs.existsSync(f)) || null;
  const bases = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  return ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe'].flatMap(p => bases.map(b => path.join(b, p))).find(f => fs.existsSync(f)) || null;
}

module.exports = { ouvrirPage, trouverNavigateur };
