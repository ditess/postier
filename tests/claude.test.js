'use strict';
/* « Relier Claude » : sur de faux dossiers, jamais sur les vrais réglages de Claude. */
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { repartir } = require('../lib/images');

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'postier claude '));
test.after(() => fs.rmSync(T, { recursive: true, force: true }));
const lancer = env => JSON.parse(spawnSync(process.execPath, ['-e', 'console.log(JSON.stringify(require("./lib/claude").relier()))'], { cwd: path.join(__dirname, '..'), encoding: 'utf8', env: { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec, PATHEXT: process.env.PATHEXT, ...env } }).stdout);

test('Claude est relié sans perdre ses autres réglages', { skip: process.platform !== 'win32' }, () => {
  const maison = path.join(T, 'maison'), roaming = path.join(T, 'Roaming'), prog = path.join(T, 'prog & co');
  const recent = path.join(T, 'Local', 'Claude-Data', 'claude_x'), quitte = path.join(T, 'Local', 'Packages', 'Claude_x', 'LocalCache', 'Roaming', 'Claude');
  for (const d of [maison, path.join(roaming, 'Claude'), prog, recent, quitte]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(quitte, '.user-data-left.claude_x'), '');
  const f = path.join(roaming, 'Claude', 'claude_desktop_config.json');
  fs.writeFileSync(f, JSON.stringify({ theme: 'sombre', mcpServers: { autre: { command: 'x' } } }));
  fs.writeFileSync(path.join(prog, 'claude.cmd'), '@echo %*>>"%~dp0appels.txt"\r\n');
  const env = { USERPROFILE: maison, APPDATA: roaming, LOCALAPPDATA: path.join(T, 'Local'), PATH: prog + ';' + path.join(process.env.SystemRoot, 'System32') };
  assert.deepEqual(lancer(env), ['Claude Code', 'l’application Claude']);
  const r = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.equal(r.theme, 'sombre'); assert.equal(r.mcpServers.autre.command, 'x');
  assert.deepEqual(r.mcpServers.postier, { command: process.execPath, args: [path.join(__dirname, '..', 'mcp.js')] });
  assert.match(fs.readFileSync(path.join(prog, 'appels.txt'), 'utf8'), /"?mcp"? "?add"? "?--scope"? "?user"? "?postier"? "?--"? ".*node\.exe" ".*mcp\.js"/);
  assert.ok(JSON.parse(fs.readFileSync(path.join(recent, 'claude_desktop_config.json'), 'utf8')).mcpServers.postier);
  assert.deepEqual(fs.readdirSync(quitte), ['.user-data-left.claude_x'], 'un dossier abandonné par Claude reste intact');
  fs.rmSync(recent, { recursive: true });
  fs.writeFileSync(f, '{ abîmé'); fs.rmSync(path.join(prog, 'claude.cmd'));
  assert.deepEqual(lancer(env), [], 'un fichier illisible n’est pas écrasé');
  assert.equal(fs.readFileSync(f, 'utf8'), '{ abîmé');
});

test('images réparties dans le passage demandé', () => {
  const p = repartir(30); assert.equal(p.length, 12); assert.equal(p[0], 0); assert.ok(p.at(-1) < 30);
  const z = repartir(30, 10, 11); assert.ok(z[0] === 10 && z.at(-1) === 11);
  assert.deepEqual(repartir(0.5, 9, 12).length, 1 + Math.ceil(0.05 / 0.1));
});
