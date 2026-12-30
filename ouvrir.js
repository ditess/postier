'use strict';
/* Lancé par Postier.cmd : démarre Postier et l'ouvre dans sa propre fenêtre (Edge ou Chrome, sans barre d'adresse). */
const { spawn } = require('child_process');
const { PORT, assurerServeur } = require('./lib/lancer');
const { trouverNavigateur } = require('./lib/navigateur');
const { poserRaccourci } = require('./lib/raccourci');

const url = 'http://localhost:' + PORT + '/';

assurerServeur().then(() => {
  const n = process.platform === 'win32' && trouverNavigateur();
  const [prog, args] = n ? [n, ['--app=' + url, '--window-size=1280,900']]
    : process.platform === 'win32' ? ['explorer.exe', [url]]
      : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
  const p = spawn(prog, args, { detached: true, stdio: 'ignore' });
  p.on('error', () => console.log('Ouvre cette adresse dans ton navigateur : ' + url));
  p.unref();
  return poserRaccourci().catch(() => {}); // sans raccourci, Postier marche quand même
}).catch(e => { console.error(e.message); process.exitCode = 1; });
