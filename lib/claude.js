'use strict';
/* Relie Claude à Postier en un clic : ajoute le serveur MCP de Postier à Claude Code (par sa propre commande) et à
   l'application Claude (par son fichier de réglages). Seule la ligne « postier » est touchée. */
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const MCP = path.join(__dirname, '..', 'mcp.js');

function claudeCode() {
  const windows = process.platform === 'win32', noms = windows ? ['claude.exe', 'claude.cmd'] : ['claude'];
  const dossiers = [...(process.env.PATH || '').split(path.delimiter), path.join(os.homedir(), '.local', 'bin')].filter(Boolean);
  const prog = dossiers.flatMap(d => noms.map(n => path.join(d, n))).find(f => fs.existsSync(f));
  if (!prog) return false;
  const lancer = args => {
    const o = { encoding: 'utf8', timeout: 30000, windowsHide: true };
    if (!prog.endsWith('.cmd')) return spawnSync(prog, args, o);
    return spawnSync('cmd.exe', ['/d', '/s', '/c', `"${[prog, ...args].map(a => `"${a}"`).join(' ')}"`], { ...o, windowsVerbatimArguments: true });
  };
  lancer(['mcp', 'remove', '--scope', 'user', 'postier']); // une ancienne adresse, si l'appli a changé de dossier
  return lancer(['mcp', 'add', '--scope', 'user', 'postier', '--', process.execPath, MCP]).status === 0;
}

function dossiersAppli() {
  if (process.platform === 'darwin') return [path.join(os.homedir(), 'Library', 'Application Support', 'Claude')];
  if (process.platform !== 'win32') return [path.join(os.homedir(), '.config', 'Claude')];
  // Trois emplacements selon la version de l'application ; un dossier quitté garde une marque « .user-data-left ».
  const local = process.env.LOCALAPPDATA || '';
  const claude = d => fs.existsSync(d) ? fs.readdirSync(d).filter(n => /^Claude_/i.test(n)).map(n => path.join(d, n)) : [];
  return [path.join(process.env.APPDATA || '', 'Claude'), ...claude(path.join(local, 'Claude-Data')),
    ...claude(path.join(local, 'Packages')).map(d => path.join(d, 'LocalCache', 'Roaming', 'Claude'))]
    .filter(d => fs.existsSync(d) && !fs.readdirSync(d).some(n => n.startsWith('.user-data-left')));
}
function appliClaude() {
  let fait = false;
  for (const d of dossiersAppli()) {
    if (!path.isAbsolute(d) || !fs.existsSync(d)) continue;
    const f = path.join(d, 'claude_desktop_config.json');
    let reglages = {};
    if (fs.existsSync(f)) {
      const brut = fs.readFileSync(f, 'utf8');
      try { reglages = brut.trim() ? JSON.parse(brut.replace(/^\uFEFF/, '')) : {}; } catch (e) { continue; } // illisible : on n'y touche pas
      if (!reglages || typeof reglages !== 'object' || Array.isArray(reglages)) continue;
      fs.copyFileSync(f, f + '.avant-postier');
    }
    reglages.mcpServers = { ...reglages.mcpServers, postier: { command: process.execPath, args: [MCP] } };
    fs.writeFileSync(f + '.tmp', JSON.stringify(reglages, null, 2)); fs.renameSync(f + '.tmp', f);
    fait = true;
  }
  return fait;
}

function relier() {
  const essai = fn => { try { return fn(); } catch (e) { console.error(e); return false; } };
  return [essai(claudeCode) && 'Claude Code', essai(appliClaude) && 'l’application Claude'].filter(Boolean);
}
module.exports = { relier, MCP };
