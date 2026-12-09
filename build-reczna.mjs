// Wgrywa workflow „inFakt: ręczna faktura (z zatwierdzeniem)” — faktury spoza Stripe.
// wysyłam dane (ręcznie albo skryptem) -> workflow sprawdza i robi szkic -> powiadomienie na mój telefon z przyciskami
// Zatwierdź / Odrzuć -> TYLKO po „Zatwierdź” powstaje SZKIC w inFakt (bez KSeF). Prośba wygasa po 24 h.
// Użycie: N8N_API_KEY=... node build-reczna.mjs
import fs from 'node:fs';
import crypto from 'node:crypto';

const BASE = 'https://n8n.example.com/api/v1';
const KEY = process.env.N8N_API_KEY;
const NAME = 'inFakt: reczna faktura (z zatwierdzeniem)';
const INFAKT_CRED = { id: 'CRED_INFAKT_API', name: 'inFakt API' };
const ERR_WF = 'WF_ALARM_STRIPE';
const TOPIC = fs.readFileSync(new URL('./.ntfy_temat', import.meta.url), 'utf8').trim();
if (!KEY) throw new Error('Brak N8N_API_KEY');

const pathFile = new URL('./.webhook_path_reczna', import.meta.url);
if (!fs.existsSync(pathFile)) fs.writeFileSync(pathFile, 'infakt-reczna-' + crypto.randomBytes(12).toString('hex'));
const HOOK_PATH = fs.readFileSync(pathFile, 'utf8').trim();

const api = async (method, path, body) => {
  const r = await fetch(BASE + path, { method, headers: { 'X-N8N-API-KEY': KEY, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 600)}`);
  return t ? JSON.parse(t) : {};
};
const id = () => crypto.randomUUID();
const code = f => fs.readFileSync(new URL('./nodes/' + f, import.meta.url), 'utf8');
const retry = { retryOnFail: true, maxTries: 3, waitBetweenTries: 3000 };
const codeNode = (name, pos, file) => ({ id: id(), name, type: 'n8n-nodes-base.code', typeVersion: 2, position: pos, parameters: { jsCode: code(file) } });
const infakt = (name, pos, p, extra = {}) => ({
  id: id(), name, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: pos,
  parameters: { authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth', options: {}, ...p },
  credentials: { httpHeaderAuth: INFAKT_CRED }, ...extra,
});
const ntfyJson = (name, pos, expr) => ({
  id: id(), name, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: pos,
  parameters: { method: 'POST', url: 'https://ntfy.sh/', sendBody: true, specifyBody: 'json', jsonBody: expr, options: {} },
  ...retry,
});

const nodes = [
  { id: id(), name: 'Webhook reczna', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [0, 0], webhookId: id(),
    parameters: { httpMethod: 'POST', path: HOOK_PATH, responseMode: 'onReceived', options: {} } },
  infakt('inFakt: karta', [220, 0], {
    url: '=https://api.infakt.pl/api/v3/clients/{{ Number($json.body.client_id) || 0 }}.json',
    sendQuery: true, queryParameters: { parameters: [{ name: 'fields', value: 'id,company_name,country,nip' }] },
    options: { response: { response: { neverError: true, fullResponse: true } } },
  }, retry),
  infakt('inFakt: historia', [440, 0], {
    url: 'https://api.infakt.pl/api/v3/invoices.json',
    sendQuery: true, queryParameters: { parameters: [
      { name: 'limit', value: '100' },
      { name: 'fields', value: 'number,notes,client_id,currency,invoice_date,sale_date,gross_price,payment_method,services(name,gross_price)' },
      { name: 'q[invoice_date_gteq]', value: '={{ $now.minus({ days: 430 }).toISODate() }}' },
    ] },
    options: { pagination: { pagination: {
      paginationMode: 'updateAParameterInEachRequest',
      parameters: { parameters: [{ type: 'qs', name: 'offset', value: '={{ $pageCount * 100 }}' }] },
      paginationCompleteWhen: 'other',
      completeExpression: '={{ ($response.body.entities || []).length < 100 }}',
      limitPagesFetched: true, maxRequests: 20,
    } } },
  }, { ...retry, executeOnce: true }),
  codeNode('Przygotuj szkic', [660, 0], 'r1-szkic.js'),
  ntfyJson('ntfy: prosba', [880, 0],
    `={{ JSON.stringify({ topic: '${TOPIC}', title: 'Faktura do zatwierdzenia', message: $json.summary, tags: ['memo'], priority: 4,
      actions: [
        { action: 'http', label: 'Zatwierdz', url: $execution.resumeUrl + ($execution.resumeUrl.includes('?') ? '&' : '?') + 'decyzja=tak&token=' + $json.token, method: 'GET', clear: true },
        { action: 'http', label: 'Odrzuc', url: $execution.resumeUrl + ($execution.resumeUrl.includes('?') ? '&' : '?') + 'decyzja=nie&token=' + $json.token, method: 'GET', clear: true }
      ] }) }}`),
  { id: id(), name: 'Czekaj na decyzje', type: 'n8n-nodes-base.wait', typeVersion: 1.1, position: [1100, 0], webhookId: id(),
    parameters: { resume: 'webhook', limitWaitTime: true, limitType: 'afterTimeInterval', resumeAmount: 24, resumeUnit: 'hours', options: {} } },
  codeNode('Decyzja', [1320, 0], 'r2-decyzja.js'),
  infakt('inFakt: utworz szkic', [1540, 0], {
    method: 'POST', url: 'https://api.infakt.pl/api/v3/async/invoices.json',
    sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify($json) }}',
  }),
  { id: id(), name: 'Czekaj 5 s', type: 'n8n-nodes-base.wait', typeVersion: 1.1, position: [1760, 0], webhookId: id(),
    parameters: { resume: 'timeInterval', amount: 5, unit: 'seconds' } },
  infakt('inFakt: status', [1980, 0], {
    url: "=https://api.infakt.pl/api/v3/async/invoices/status/{{ $('inFakt: utworz szkic').first().json.invoice_task_reference_number }}.json",
  }, { retryOnFail: true, maxTries: 5, waitBetweenTries: 5000 }),
  { id: id(), name: 'W toku?', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [2200, 0],
    parameters: { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
      conditions: [{ id: id(), leftValue: '={{ Number($json.processing_code) < 200 && $runIndex < 24 }}', rightValue: '',
        operator: { type: 'boolean', operation: 'true', singleValue: true } }], combinator: 'and' }, options: {} } },
  codeNode('Wynik', [2420, 120], 'r3-wynik.js'),
  infakt('inFakt: numer', [2640, 120], {
    url: '=https://api.infakt.pl/api/v3/invoices/{{ $json.uuid }}.json',
    sendQuery: true, queryParameters: { parameters: [{ name: 'fields', value: 'uuid,number,status' }] },
  }, { ...retry, onError: 'continueRegularOutput' }),
  ntfyJson('ntfy: gotowe', [2860, 120],
    `={{ JSON.stringify({ topic: '${TOPIC}', title: 'Szkic utworzony (reczna)', tags: ['white_check_mark'], priority: 2,
      message: ($json.number || 'szkic') + ' | ' + $('Przygotuj szkic').first().json.summary.split('\\n').slice(0, 3).join(' | ') }) }}`),
];
nodes.find(n => n.name === 'ntfy: gotowe').onError = 'continueRegularOutput';

const connections = {};
const link = (a, b, out = 0) => {
  connections[a] ??= { main: [] };
  while (connections[a].main.length <= out) connections[a].main.push([]);
  connections[a].main[out].push({ node: b, type: 'main', index: 0 });
};
const chain = ['Webhook reczna', 'inFakt: karta', 'inFakt: historia', 'Przygotuj szkic', 'ntfy: prosba', 'Czekaj na decyzje',
  'Decyzja', 'inFakt: utworz szkic', 'Czekaj 5 s', 'inFakt: status', 'W toku?'];
for (let i = 0; i < chain.length - 1; i++) link(chain[i], chain[i + 1]);
link('W toku?', 'Czekaj 5 s', 0);
link('W toku?', 'Wynik', 1);
link('Wynik', 'inFakt: numer');
link('inFakt: numer', 'ntfy: gotowe');

const wf = { name: NAME, nodes, connections,
  settings: { executionOrder: 'v1', errorWorkflow: ERR_WF, timezone: 'Europe/Warsaw', saveDataErrorExecution: 'all', saveDataSuccessExecution: 'all' } };
const existing = (await api('GET', '/workflows?limit=250')).data.find(w => w.name === NAME);
const res = existing ? await api('PUT', `/workflows/${existing.id}`, wf) : await api('POST', '/workflows', wf);
console.log('workflow:', res.id, '| aktywny:', res.active, '| wezly:', res.nodes.length);
console.log('webhook: https://n8n.example.com/webhook/' + HOOK_PATH);
