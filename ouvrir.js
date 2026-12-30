'use strict';
/* Lancé par Postier.cmd : démarre Postier et l'ouvre dans sa propre fenêtre (Edge ou Chrome, sans barre d'adresse). */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { PORT, assurerServeur } = require('./lib/lancer');

const url = 'http://localhost:' + PORT + '/';
function navigateur() {
  const bases = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  for (const p of ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe']) {
    for (const b of bases) { const f = path.join(b, p); if (fs.existsSync(f)) return f; }
  }
  return null;
}

assurerServeur().then(() => {
  const n = process.platform === 'win32' && navigateur();
  const [prog, args] = n ? [n, ['--app=' + url, '--window-size=1280,900']]
    : process.platform === 'win32' ? ['explorer.exe', [url]]
      : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
  const p = spawn(prog, args, { detached: true, stdio: 'ignore' });
  p.on('error', () => console.log('Ouvre cette adresse dans ton navigateur : ' + url));
  p.unref();
}).catch(e => { console.error(e.message); process.exitCode = 1; });
