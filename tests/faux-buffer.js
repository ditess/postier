'use strict';
/* Faux Buffer pour les essais : même connexion, mêmes outils, mais rien ne sort de l'ordinateur.
   Seul : node tests/faux-buffer.js 4990   puis lancer Postier avec POSTIER_BUFFER=http://localhost:4990/mcp */
const http = require('http');
const crypto = require('crypto');

const hex = () => crypto.randomBytes(12).toString('hex');
const ORG = hex();

function fauxBuffer({ port = 0, canaux } = {}) {
  const m = {
    clients: new Map(), codes: new Map(), acces: new Set(), renouveler: new Set(), cle: 'cle-de-test',
    canaux: canaux || [
      { id: hex(), name: 'chaine.demo', displayName: 'chaine.demo', service: 'tiktok', type: 'business', isDisconnected: false },
      { id: hex(), name: 'chaine_demo', displayName: 'chaine_demo', service: 'instagram', type: 'business', isDisconnected: false },
      { id: hex(), name: 'Chaîne démo', displayName: 'Chaîne démo', service: 'youtube', type: 'channel', isDisconnected: false }
    ],
    assets: new Map(), posts: [], appels: [], attenteMax: 10, panne: null
  };
  const outils = {
    get_account: () => ({ accountId: hex(), name: 'Compte démo', timezone: 'Europe/Paris', organizations: [{ organizationId: ORG, name: 'Démo', limits: { channels: 3, scheduledPosts: m.attenteMax } }] }),
    list_channels: () => m.canaux,
    upload_asset: a => { const id = hex(); m.assets.set(id, { attendu: a.file.size, status: 'processing' }); return { id, status: 'processing', upload: { method: 'PUT', url: m.url + '/depot/' + id } }; },
    list_assets: a => a.ids.map(id => ({ id, status: m.assets.get(id).status })),
    create_post: a => {
      const canal = m.canaux.find(c => c.id === a.channelId);
      if (!canal) throw new Error('Channel not found');
      const asset = a.assets && m.assets.get(a.assets[0].video.id), couverture = a.assets && (a.assets[0].video.metadata || {}).thumbnailOffset;
      if (!asset || asset.status !== 'ready') throw new Error('Asset is not ready');
      if (Date.parse(a.dueAt) <= Date.now()) throw new Error('dueAt must be in the future');
      if (canal.service === 'youtube' && !(a.metadata && a.metadata.youtube.title)) throw new Error('YouTube title is required');
      if (m.posts.filter(p => p.channelId === a.channelId && p.status === 'scheduled').length >= m.attenteMax) throw new Error('Scheduled posts limit reached for this channel');
      const p = { id: hex(), channelId: a.channelId, text: a.text, dueAt: a.dueAt, status: 'scheduled', schedulingType: a.schedulingType, metadata: a.metadata, couverture };
      m.posts.push(p);
      return p;
    },
    edit_post: a => { const p = m.posts.find(x => x.id === a.postId); if (!p) throw new Error('Post not found'); p.dueAt = a.dueAt; return p; },
    delete_post: a => { const i = m.posts.findIndex(x => x.id === a.postId); if (i < 0) throw new Error('Post not found'); m.posts.splice(i, 1); return { id: a.postId }; },
    list_posts: a => {
      const d = a.dueAt || {};
      const l = m.posts.filter(p => (!a.channelIds || a.channelIds.includes(p.channelId)) && (!d.start || Date.parse(p.dueAt) >= Date.parse(d.start)) && (!d.end || Date.parse(p.dueAt) <= Date.parse(d.end)));
      return { edges: l.map(node => ({ node })), pageInfo: { hasNextPage: false } };
    }
  };
  const lire = async req => { const b = []; for await (const x of req) b.push(x); return Buffer.concat(b); };
  const serveur = http.createServer(async (req, res) => {
    const u = new URL(req.url, m.url), corps = await lire(req);
    const rendre = (code, v, h = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...h }); res.end(v === undefined ? '' : JSON.stringify(v)); };
    if (u.pathname === '/.well-known/oauth-protected-resource') return rendre(200, { resource: m.url + '/mcp', authorization_servers: [m.url] });
    if (u.pathname === '/.well-known/oauth-authorization-server') return rendre(200, { authorization_endpoint: m.url + '/auth', token_endpoint: m.url + '/token', registration_endpoint: m.url + '/reg' });
    if (u.pathname === '/reg') { const f = JSON.parse(corps), id = hex(); m.clients.set(id, f); return rendre(201, { client_id: id, ...f }); }
    if (u.pathname === '/auth') {
      const q = Object.fromEntries(u.searchParams), c = m.clients.get(q.client_id);
      if (!c || !c.redirect_uris.includes(q.redirect_uri) || q.code_challenge_method !== 'S256') return rendre(400, { error: 'invalid_request' });
      const code = hex(); m.codes.set(code, q);
      const suite = `${q.redirect_uri}?code=${code}&state=${q.state}`;
      if (u.searchParams.has('auto')) { res.writeHead(302, { Location: suite }); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`<h1>Faux Buffer</h1><p>${c.client_name} demande l’accès (essai local).</p><a href="${suite}">Autoriser</a>`);
    }
    if (u.pathname === '/token') {
      const q = Object.fromEntries(new URLSearchParams(corps.toString()));
      if (q.grant_type === 'authorization_code') {
        const d = m.codes.get(q.code); m.codes.delete(q.code);
        if (!d || crypto.createHash('sha256').update(q.code_verifier).digest('base64url') !== d.code_challenge) return rendre(400, { error: 'invalid_grant' });
      } else if (!m.renouveler.delete(q.refresh_token)) return rendre(400, { error: 'invalid_grant' });
      const a = hex(), r = hex(); m.acces.add(a); m.renouveler.add(r);
      return rendre(200, { access_token: a, refresh_token: r, expires_in: 3600, token_type: 'Bearer' });
    }
    const depot = u.pathname.match(/^\/depot\/(\w+)$/);
    if (depot) { const a = m.assets.get(depot[1]); if (corps.length !== a.attendu) return rendre(400, { error: 'wrong size' }); a.status = 'ready'; return rendre(200, { id: depot[1], status: 'ready', thumbnail: '' }); }
    if (u.pathname === '/mcp') {
      const jeton = (req.headers.authorization || '').replace('Bearer ', '');
      if (!m.acces.has(jeton) && jeton !== m.cle) return rendre(401, { error: 'unauthorized' });
      const j = JSON.parse(corps);
      if (j.method === 'initialize') return rendre(200, { jsonrpc: '2.0', id: j.id, result: { protocolVersion: j.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'faux-buffer' } } }, { 'Mcp-Session-Id': 's1' });
      if (j.id === undefined) return rendre(202);
      m.appels.push(j.params.name);
      let result;
      try { result = { content: [{ type: 'text', text: JSON.stringify(outils[j.params.name](j.params.arguments)) }, { type: 'text', text: '{"rateLimit":[]}' }] }; }
      catch (e) { result = { isError: true, content: [{ type: 'text', text: e.message }] }; }
      if (m.panne === j.params.name) { m.panne = null; return rendre(502, {}); } // l'action a eu lieu, mais la réponse se perd
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      return res.end('event: message\ndata: ' + JSON.stringify({ jsonrpc: '2.0', id: j.id, result }) + '\n\n');
    }
    rendre(404, {});
  });
  return new Promise(ok => serveur.listen(port, '127.0.0.1', () => { m.url = 'http://127.0.0.1:' + serveur.address().port; m.fermer = () => serveur.close(); ok(m); }));
}

module.exports = { fauxBuffer };
if (require.main === module) fauxBuffer({ port: +process.argv[2] || 4990 }).then(m => console.log('Faux Buffer : ' + m.url + '/mcp'));
