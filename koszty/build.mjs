// Wgrywa workflow „Koszty z maila -> inFakt" + jego workflow alarmowy do n8n.example.com i włącza główny.
// Użycie: node koszty/build.mjs   (klucz API n8n w zmiennej N8N_API_KEY)
// Tworzy (jeśli brak) pusty credential „inFakt API – koszty" — klucz wklejam ręcznie w n8n.
import fs from 'node:fs';
import crypto from 'node:crypto';

const BASE = 'https://n8n.example.com/api/v1';
const KEY = process.env.N8N_API_KEY; // klucz API n8n tylko ze zmiennej środowiskowej
if (!KEY) throw new Error('Ustaw N8N_API_KEY');
const WF_NAME = 'Koszty z maila -> inFakt';
const ERR_NAME = 'Koszty z maila -> inFakt: ALARM';
const INFAKT_CRED = 'inFakt API – koszty';
const NC_BASIC = { id: 'ncArchBasic00001', name: 'Nextcloud n8n-archiwum (Basic)' };
const NC_NODE = { id: 'ncArchNode000001', name: 'Nextcloud n8n-archiwum' };
const NTFY = 'https://ntfy.sh/' + fs.readFileSync(new URL('../.ntfy_temat', import.meta.url), 'utf8').trim();

const api = async (method, path, body) => {
  const r = await fetch(BASE + path, {
    method,
    headers: { 'X-N8N-API-KEY': KEY, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 600)}`);
  return t ? JSON.parse(t) : {};
};
const code = f => fs.readFileSync(new URL('./nodes/' + f, import.meta.url), 'utf8');
const id = () => crypto.randomUUID();

// ── credential (placeholder, bez sekretu) ─────────────────────────────────────
// Osobny klucz inFakt TYLKO: api:cost:write + api:costs:read. Domena ograniczona do api.infakt.pl.
const creds = (await api('GET', '/credentials?limit=250')).data;
let infaktCred = creds.find(c => c.name === INFAKT_CRED && c.type === 'httpHeaderAuth');
if (!infaktCred) {
  infaktCred = await api('POST', '/credentials', { name: INFAKT_CRED, type: 'httpHeaderAuth', data: {
    name: 'X-inFakt-ApiKey', value: 'WKLEJ_KLUCZ_INFAKT_KOSZTY',
    allowedHttpRequestDomains: 'domains', allowedDomains: 'api.infakt.pl',
  } });
  console.log('utworzono credential:', INFAKT_CRED, infaktCred.id);
}
const INFAKT = { httpHeaderAuth: { id: infaktCred.id, name: INFAKT_CRED } };

// ── budulce ─────────────────────────────────────────────────────────────────
const codeNode = (name, pos, file) => ({
  id: id(), name, type: 'n8n-nodes-base.code', typeVersion: 2, position: pos, parameters: { jsCode: code(file) },
});
const fullNeverError = { response: { response: { fullResponse: true, neverError: true } } };
const ntfy = (name, pos, title, priority, tags, body) => ({
  id: id(), name, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: pos,
  parameters: {
    method: 'POST', url: NTFY, sendHeaders: true,
    headerParameters: { parameters: [
      { name: 'Title', value: title }, { name: 'Priority', value: priority }, { name: 'Tags', value: tags },
    ] },
    sendBody: true, contentType: 'raw', rawContentType: 'text/plain; charset=utf-8', body, options: {},
  },
  retryOnFail: true, maxTries: 3, waitBetweenTries: 3000,
});

// ── workflow alarmowy ───────────────────────────────────────────────────────
const errWf = {
  name: ERR_NAME,
  nodes: [
    { id: id(), name: 'Error Trigger', type: 'n8n-nodes-base.errorTrigger', typeVersion: 1, position: [0, 0], parameters: {} },
    ntfy('ntfy: BLAD', [260, 0], 'BLAD koszty -> inFakt', 'high', 'rotating_light',
      '={{ $json.execution.error.message }}\n\nWezel: {{ $json.execution.lastNodeExecuted }}\nWykonanie: {{ $json.execution.url }}\n\n' +
      'Nic nie zostalo oznaczone jako wgrane w tym przebiegu - jutro kolejna proba. Sprawdz inFakt -> Koszty -> Pliki.'),
  ],
  connections: { 'Error Trigger': { main: [[{ node: 'ntfy: BLAD', type: 'main', index: 0 }]] } },
  settings: { executionOrder: 'v1' },
};
const wfs = (await api('GET', '/workflows?limit=250')).data;
const upsert = async (wf) => {
  const ex = wfs.find(w => w.name === wf.name);
  if (ex) { if (ex.active) await api('POST', `/workflows/${ex.id}/deactivate`); await api('PUT', `/workflows/${ex.id}`, wf); return ex.id; }
  return (await api('POST', '/workflows', wf)).id;
};
const errId = await upsert(errWf);
console.log('workflow alarmowy:', errId);

// ── workflow główny ─────────────────────────────────────────────────────────
const nodes = [
  { id: id(), name: 'Codziennie 9:30', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, 0],
    parameters: { rule: { interval: [{ field: 'cronExpression', expression: process.env.CRON || '30 9 * * *' }] } } },
  codeNode('Miesiace', [220, 0], '1-miesiace.js'),
  // Brak folderu (początek miesiąca) = błąd tylko dla tego itemu, idziemy dalej.
  { id: id(), name: 'Nextcloud: lista plikow', type: 'n8n-nodes-base.nextCloud', typeVersion: 1, position: [440, 0],
    parameters: { resource: 'folder', operation: 'list', path: '={{ $json.path }}' },
    credentials: { nextCloudApi: NC_NODE }, onError: 'continueRegularOutput', alwaysOutputData: true },
  codeNode('Wybierz faktury', [660, 0], '2-wybierz.js'),
  { id: id(), name: 'Cos do wgrania?', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [880, 0],
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
        conditions: [{ id: id(), leftValue: '={{ $json.nic !== true }}', rightValue: '',
          operator: { type: 'boolean', operation: 'true', singleValue: true } }],
        combinator: 'and',
      },
      options: {},
    } },
  { id: id(), name: 'Nextcloud: pobierz plik', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [1100, -120],
    parameters: { method: 'GET', url: '={{ $json.url }}', authentication: 'genericCredentialType', genericAuthType: 'httpBasicAuth',
      options: { response: { response: { responseFormat: 'file', outputPropertyName: 'data' } } } },
    credentials: { httpBasicAuth: NC_BASIC }, retryOnFail: true, maxTries: 3, waitBetweenTries: 5000 },
  { id: id(), name: 'Nazwa pliku', type: 'n8n-nodes-base.code', typeVersion: 2, position: [1320, -120],
    parameters: { jsCode: "const wyb = $('Wybierz faktury').all();\nreturn $input.all().map((it, i) => {\n  it.binary.data.fileName = wyb[i].json.name;\n  return it;\n});" } },
  // Bez ponawiania: drugi POST po zgubionej odpowiedzi = duplikat w inFakt. Błąd → jutro.
  { id: id(), name: 'inFakt: wgraj plik', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [1540, -120],
    parameters: {
      method: 'POST', url: 'https://api.infakt.pl/api/v3/documents/costs/upload.json',
      authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
      sendBody: true, contentType: 'multipart-form-data',
      bodyParameters: { parameters: [{ parameterType: 'formBinaryData', name: 'uploads[]', inputDataFieldName: 'data' }] },
      options: { ...fullNeverError, batching: { batch: { batchSize: 1, batchInterval: 2000 } }, timeout: 120000 },
    },
    credentials: INFAKT, onError: 'continueRegularOutput' },
  { id: id(), name: 'inFakt: potwierdz', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [1760, -120],
    parameters: {
      method: 'GET',
      url: "=https://api.infakt.pl/api/v3/documents/costs/{{ $json.body?.entities?.[0]?.document_scan_uuid || 'brak' }}.json",
      authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth', options: fullNeverError,
    },
    credentials: INFAKT, retryOnFail: true, maxTries: 3, waitBetweenTries: 5000, onError: 'continueRegularOutput' },
  codeNode('Zapisz i podsumuj', [1980, 0], '3-zapisz.js'),
  ntfy('ntfy', [2200, 0], '={{ $json.title }}', '={{ $json.priority }}', '={{ $json.tags }}', '={{ $json.body }}'),
];

const connections = {};
const link = (a, b, out = 0) => {
  connections[a] ??= { main: [] };
  while (connections[a].main.length <= out) connections[a].main.push([]);
  connections[a].main[out].push({ node: b, type: 'main', index: 0 });
};
for (const [a, b] of [['Codziennie 9:30', 'Miesiace'], ['Miesiace', 'Nextcloud: lista plikow'],
  ['Nextcloud: lista plikow', 'Wybierz faktury'], ['Wybierz faktury', 'Cos do wgrania?'],
  ['Nextcloud: pobierz plik', 'Nazwa pliku'], ['Nazwa pliku', 'inFakt: wgraj plik'],
  ['inFakt: wgraj plik', 'inFakt: potwierdz'], ['inFakt: potwierdz', 'Zapisz i podsumuj'],
  ['Zapisz i podsumuj', 'ntfy']]) link(a, b);
link('Cos do wgrania?', 'Nextcloud: pobierz plik', 0);
link('Cos do wgrania?', 'Zapisz i podsumuj', 1);

const wf = {
  name: WF_NAME, nodes, connections,
  settings: { executionOrder: 'v1', errorWorkflow: errId, timezone: 'Europe/Warsaw',
    saveDataErrorExecution: 'all', saveDataSuccessExecution: 'all' },
};
const wfId = await upsert(wf);
// chodzi na produkcji od 26.10
await api('POST', `/workflows/${wfId}/activate`);
const res = await api('GET', `/workflows/${wfId}`);
console.log('workflow glowny:', wfId, '| aktywny:', res.active, '| wezly:', res.nodes.length);
