'use strict';
/* Ouvre une page dans le navigateur habituel de la personne : barre d'adresse, comptes et mots de passe enregistrés,
   ce que la fenêtre de Postier n'a pas. */
const { spawn } = require('child_process');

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

module.exports = { ouvrirPage };
