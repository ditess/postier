'use strict';
/* Démarre le serveur de Postier s'il ne tourne pas déjà. Il reste en route en arrière-plan : c'est lui qui envoie
   la suite du planning quand une place se libère chez Buffer. */
const { spawn } = require('child_process');
const path = require('path');

const PORT = +process.env.POSTIER_PORT || 4888;
const ADRESSE = 'http://127.0.0.1:' + PORT;

async function enRoute() {
  try { return (await (await fetch(ADRESSE + '/api/ping', { signal: AbortSignal.timeout(1500) })).json()).postier === true; }
  catch (e) { return false; }
}
async function assurerServeur() {
  if (await enRoute()) return;
  spawn(process.execPath, [path.join(__dirname, '..', 'serveur.js')], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  for (let i = 0; i < 40; i++) {
    await new Promise(ok => setTimeout(ok, 250));
    if (await enRoute()) return;
  }
  throw new Error('Postier ne démarre pas. Un autre programme utilise peut-être le port ' + PORT + '.');
}

module.exports = { PORT, ADRESSE, assurerServeur };
