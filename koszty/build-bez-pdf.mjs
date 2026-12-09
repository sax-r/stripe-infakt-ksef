// Wgrywa workflow „Koszty bez PDF: przypomnienie” (Gmail tylko odczyt -> ntfy) i od razu go włącza.
// Użycie: node koszty/build-bez-pdf.mjs   [CRON="..." do testu]
import fs from 'node:fs';
import crypto from 'node:crypto';

const BASE = 'https://n8n.example.com/api/v1';
const KEY = process.env.N8N_API_KEY; // klucz API n8n tylko ze zmiennej środowiskowej
if (!KEY) throw new Error('Ustaw N8N_API_KEY');
const WF_NAME = 'Koszty bez PDF: przypomnienie';
const ERR_NAME = 'Koszty z maila -> inFakt: ALARM';
const GMAIL = { googleOAuth2Api: { id: 'CRED_GMAIL_RO', name: 'Gmail tylko odczyt biuro@example.com' } };
const GAPI = 'https://gmail.googleapis.com/gmail/v1/users/me';
const NTFY = 'https://ntfy.sh/' + fs.readFileSync(new URL('../.ntfy_temat', import.meta.url), 'utf8').trim();
const CRON = process.env.CRON || '40 9 * * *';
// tylko nadawcy z listy w nodes/b2-przypomnij.js; Stripe tylko faktura za prowizje
const Q = 'newer_than:3d {from:hostinger.com from:wordpress.com from:elementor.com from:cleantalk.org from:wp-rocket.me ' +
  'from:linkedin.com from:prywatny@example.com (from:notifications@stripe.com subject:"tax invoice")}';

const api = async (method, path, body) => {
  const r = await fetch(BASE + path, { method, headers: { 'X-N8N-API-KEY': KEY, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 600)}`);
  return t ? JSON.parse(t) : {};
};
const id = () => crypto.randomUUID();
const gmailGet = (name, pos, url, query) => ({
  id: id(), name, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: pos,
  parameters: { method: 'GET', url, authentication: 'predefinedCredentialType', nodeCredentialType: 'googleOAuth2Api',
    ...(query ? { sendQuery: true, queryParameters: { parameters: query } } : {}), options: {} },
  credentials: GMAIL, retryOnFail: true, maxTries: 3, waitBetweenTries: 5000,
});

const nodes = [
  { id: id(), name: 'Codziennie 9:40', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, 0],
    parameters: { rule: { interval: [{ field: 'cronExpression', expression: CRON }] } } },
  gmailGet('Gmail: szukaj', [220, 0], GAPI + '/messages', [{ name: 'q', value: Q }, { name: 'maxResults', value: '50' }]),
  { id: id(), name: 'Lista id', type: 'n8n-nodes-base.code', typeVersion: 2, position: [440, 0],
    parameters: { jsCode: 'return ($json.messages || []).map(m => ({ json: { id: m.id } }));' } },
  gmailGet('Gmail: naglowki', [660, 0],
    `=${GAPI}/messages/{{ $json.id }}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`),
  { id: id(), name: 'Przypomnij', type: 'n8n-nodes-base.code', typeVersion: 2, position: [880, 0],
    parameters: { jsCode: fs.readFileSync(new URL('./nodes/b2-przypomnij.js', import.meta.url), 'utf8') } },
  { id: id(), name: 'ntfy', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [1100, 0],
    parameters: { method: 'POST', url: NTFY, sendHeaders: true,
      headerParameters: { parameters: [{ name: 'Title', value: '={{ $json.title }}' }, { name: 'Tags', value: 'receipt' }] },
      sendBody: true, contentType: 'raw', rawContentType: 'text/plain; charset=utf-8', body: '={{ $json.body }}', options: {} },
    retryOnFail: true, maxTries: 3, waitBetweenTries: 3000 },
];
const order = nodes.map(n => n.name);
const connections = Object.fromEntries(order.slice(0, -1).map((n, i) =>
  [n, { main: [[{ node: order[i + 1], type: 'main', index: 0 }]] }]));

const wfs = (await api('GET', '/workflows?limit=250')).data;
const errId = wfs.find(w => w.name === ERR_NAME)?.id;
const wf = { name: WF_NAME, nodes, connections,
  settings: { executionOrder: 'v1', timezone: 'Europe/Warsaw', ...(errId ? { errorWorkflow: errId } : {}),
    saveDataErrorExecution: 'all', saveDataSuccessExecution: 'all' } };
const ex = wfs.find(w => w.name === WF_NAME);
let wfId;
if (ex) { if (ex.active) await api('POST', `/workflows/${ex.id}/deactivate`); await api('PUT', `/workflows/${ex.id}`, wf); wfId = ex.id; }
else wfId = (await api('POST', '/workflows', wf)).id;
await api('POST', `/workflows/${wfId}/activate`);
const res = await api('GET', `/workflows/${wfId}`);
console.log('workflow:', wfId, '| aktywny:', res.active, '| cron:', CRON);
