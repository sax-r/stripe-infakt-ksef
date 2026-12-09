// Wgrywa workflow Stripe -> inFakt (WF_STRIPE_INFAKT) + workflow alarmowy do n8n.example.com.
// Użycie: N8N_API_KEY=... node build.mjs
// Tworzy (jeśli brak) puste credentiale "Stripe – faktury inFakt" i "inFakt API" — klucze wklejam ręcznie w n8n, nie trzymam ich w kodzie.
import fs from 'node:fs';
import crypto from 'node:crypto';

const BASE = 'https://n8n.example.com/api/v1';
const KEY = process.env.N8N_API_KEY;
const WF_ID = 'WF_STRIPE_INFAKT';
const ERR_NAME = 'Stripe -> inFakt: ALARM';
const STRIPE_CRED = 'Stripe – faktury inFakt';
const INFAKT_CRED = 'inFakt API';
const STRIPE_VERSION = '2025-03-31.basil';   // invoice_payments istnieje od tej wersji
const NTFY = 'https://ntfy.sh/' + fs.readFileSync(new URL('./.ntfy_temat', import.meta.url), 'utf8').trim();
if (!KEY) throw new Error('Brak N8N_API_KEY');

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

// ── credentiale (placeholdery, bez sekretów) ───────────────────────────────────
const creds = (await api('GET', '/credentials?limit=250')).data;
async function ensureCred(name, type, data) {
  const found = creds.find(c => c.name === name && c.type === type);
  if (found) return { id: found.id, name };
  const c = await api('POST', '/credentials', { name, type, data });
  console.log('utworzono credential:', name, c.id);
  return { id: c.id, name };
}
const stripeCred = await ensureCred(STRIPE_CRED, 'stripeApi', {
  secretKey: 'WKLEJ_KLUCZ_rk_live_TYLKO_ODCZYT', notice: '',
  allowedHttpRequestDomains: 'domains', allowedDomains: 'api.stripe.com',
});
const infaktCred = await ensureCred(INFAKT_CRED, 'httpHeaderAuth', {
  name: 'X-inFakt-ApiKey', value: 'WKLEJ_KLUCZ_INFAKT',
  allowedHttpRequestDomains: 'domains', allowedDomains: 'api.infakt.pl',
});

// ── budulce ─────────────────────────────────────────────────────────────────
const retry = { retryOnFail: true, maxTries: 3, waitBetweenTries: 3000 };
const stripeHttp = (name, pos, p, extra = {}) => ({
  id: id(), name, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: pos,
  parameters: { authentication: 'predefinedCredentialType', nodeCredentialType: 'stripeApi', options: {},
    sendHeaders: true, headerParameters: { parameters: [{ name: 'Stripe-Version', value: STRIPE_VERSION }] }, ...p },
  credentials: { stripeApi: stripeCred }, ...extra,
});
const infaktHttp = (name, pos, p, extra = {}) => ({
  id: id(), name, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: pos,
  parameters: { authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth', options: {}, ...p },
  credentials: { httpHeaderAuth: infaktCred }, ...extra,
});
const codeNode = (name, pos, file) => ({
  id: id(), name, type: 'n8n-nodes-base.code', typeVersion: 2, position: pos, parameters: { jsCode: code(file) },
});
const ntfy = (name, pos, title, priority, tags, body) => ({
  id: id(), name, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: pos,
  parameters: {
    method: 'POST', url: NTFY,
    sendHeaders: true,
    headerParameters: { parameters: [
      { name: 'Title', value: title }, { name: 'Priority', value: priority }, { name: 'Tags', value: tags },
    ] },
    sendBody: true, contentType: 'raw', rawContentType: 'text/plain; charset=utf-8', body,
    options: {},
  },
  ...retry,
});

// ── workflow alarmowy ───────────────────────────────────────────────────────
const errWf = {
  name: ERR_NAME,
  nodes: [
    { id: id(), name: 'Error Trigger', type: 'n8n-nodes-base.errorTrigger', typeVersion: 1, position: [0, 0], parameters: {} },
    ntfy('ntfy: BLAD', [260, 0], 'BLAD Stripe -> inFakt', 'high', 'rotating_light',
      '={{ $json.execution.error.message }}\n\nWezel: {{ $json.execution.lastNodeExecuted }}\nWykonanie: {{ $json.execution.url }}\n\n' +
      'Sprawdz w inFakt, czy faktura/szkic dla tego klienta z ta kwota i data powstal. Jesli nie: po poprawce w Stripe wyslij zdarzenie ponownie (Resend) - duplikatu nie bedzie.'),
  ],
  connections: { 'Error Trigger': { main: [[{ node: 'ntfy: BLAD', type: 'main', index: 0 }]] } },
  settings: { executionOrder: 'v1' },
};
const existingErr = (await api('GET', '/workflows?limit=250')).data.find(w => w.name === ERR_NAME);
const errId = existingErr
  ? (await api('PUT', `/workflows/${existingErr.id}`, errWf), existingErr.id)
  : (await api('POST', '/workflows', errWf)).id;
console.log('workflow alarmowy:', errId);

// ── workflow główny ─────────────────────────────────────────────────────────
// Sekretna ścieżka webhooka (stała między przebudowami) — ten adres wpisuje się w Stripe.
const pathFile = new URL('./.webhook_path', import.meta.url);
if (!fs.existsSync(pathFile)) fs.writeFileSync(pathFile, 'stripe-faktury-' + crypto.randomBytes(12).toString('hex'));
const HOOK_PATH = fs.readFileSync(pathFile, 'utf8').trim();
const P = "$('Przygotuj dane').first().json";

const nodes = [
  { id: id(), name: 'Webhook Stripe', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [0, 0],
    webhookId: id(), parameters: { httpMethod: 'POST', path: HOOK_PATH, responseMode: 'onReceived', options: {} } },
  codeNode('Filtr', [220, 0], '1-filtr.js'),
  stripeHttp('Stripe: pobierz platnosc', [440, 0], {
    url: '=https://api.stripe.com/v1/charges/{{ $json.charge_id }}?expand[]=customer&expand[]=balance_transaction',
    options: { response: { response: { neverError: true, fullResponse: true } } },
  }, retry),
  codeNode('Przygotuj dane', [660, 0], '2-przygotuj.js'),
  // Nazwa produktu ze Stripe: Payment Link / Checkout albo faktura subskrypcji. 400/404 = brak, nie błąd.
  stripeHttp('Stripe: faktura Stripe', [880, -200], {
    url: `=https://api.stripe.com/v1/invoice_payments?payment[type]=payment_intent&payment[payment_intent]={{ ${P}.payment_intent || 'brak' }}&expand[]=data.invoice`,
    options: { response: { response: { neverError: true, fullResponse: true } } },
  }, retry),
  stripeHttp('Stripe: sesja checkout', [1100, -200], {
    url: `=https://api.stripe.com/v1/checkout/sessions?payment_intent={{ ${P}.payment_intent || 'brak' }}&expand[]=data.line_items`,
    options: { response: { response: { neverError: true, fullResponse: true } } },
  }, retry),
  // Historia faktur 400 dni: kontrola duplikatu + nazwy pozycji używane wcześniej dla klienta.
  infaktHttp('inFakt: ostatnie faktury', [1320, -200], {
    url: 'https://api.infakt.pl/api/v3/invoices.json',
    sendQuery: true, queryParameters: { parameters: [
      { name: 'limit', value: '100' },
      { name: 'fields', value: 'number,notes,client_id,currency,invoice_date,sale_date,gross_price,services(name,gross_price)' },
      { name: 'q[invoice_date_gteq]', value: `={{ ${P}.history_since }}` },
    ] },
    options: { pagination: { pagination: {
      paginationMode: 'updateAParameterInEachRequest',
      parameters: { parameters: [{ type: 'qs', name: 'offset', value: '={{ $pageCount * 100 }}' }] },
      paginationCompleteWhen: 'other',
      completeExpression: '={{ ($response.body.entities || []).length < 100 }}',
      limitPagesFetched: true, maxRequests: 20,
    } } },
  }, { ...retry, executeOnce: true }),
  codeNode('Duplikat i klient?', [1100, 0], '2b-duplikat.js'),
  infaktHttp('inFakt: karta klienta', [1320, 0], {
    url: '=https://api.infakt.pl/api/v3/clients/{{ $json.infakt_client_id }}.json',
    sendQuery: true, queryParameters: { parameters: [{ name: 'fields', value: 'id,company_name,country,nip' }] },
    options: { response: { response: { neverError: true, fullResponse: true } } },
  }, retry),
  codeNode('Zbuduj fakture', [1540, 0], '3-faktura.js'),
  codeNode('Tryb', [1650, -120], '3b-tryb.js'),
  infaktHttp('inFakt: wystaw fakture', [1760, 0], {
    method: 'POST', url: 'https://api.infakt.pl/api/v3/async/invoices.json',
    sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify($json) }}',
  }),
  { id: id(), name: 'Czekaj 5 s', type: 'n8n-nodes-base.wait', typeVersion: 1.1, position: [1980, 0],
    webhookId: id(), parameters: { resume: 'timeInterval', amount: 5, unit: 'seconds' } },
  infaktHttp('inFakt: status', [2200, 0], {
    url: "=https://api.infakt.pl/api/v3/async/invoices/status/{{ $('inFakt: wystaw fakture').first().json.invoice_task_reference_number }}.json",
  }, { retryOnFail: true, maxTries: 5, waitBetweenTries: 5000 }),
  { id: id(), name: 'W toku?', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [2420, 0],
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
        conditions: [{ id: id(), leftValue: '={{ Number($json.processing_code) < 200 && $runIndex < 24 }}', rightValue: '',
          operator: { type: 'boolean', operation: 'true', singleValue: true } }],
        combinator: 'and',
      },
      options: {},
    } },
  codeNode('Wynik', [2640, 120], '4-wynik.js'),
  infaktHttp('inFakt: numer faktury', [2860, 120], {
    url: '=https://api.infakt.pl/api/v3/invoices/{{ $json.uuid }}.json',
    sendQuery: true, queryParameters: { parameters: [{ name: 'fields', value: 'uuid,number,status' }] },
  }, { ...retry, onError: 'continueRegularOutput' }),
  infaktHttp('inFakt: kontrola duplikatu', [3080, 120], {
    url: 'https://api.infakt.pl/api/v3/invoices.json',
    sendQuery: true, queryParameters: { parameters: [
      { name: 'limit', value: '100' }, { name: 'fields', value: 'number,client_id,currency,gross_price,sale_date' },
      { name: 'q[invoice_date_gteq]', value: `={{ ${P}.since }}` },
    ] },
    options: { pagination: { pagination: {
      paginationMode: 'updateAParameterInEachRequest',
      parameters: { parameters: [{ type: 'qs', name: 'offset', value: '={{ $pageCount * 100 }}' }] },
      paginationCompleteWhen: 'other',
      completeExpression: '={{ ($response.body.entities || []).length < 100 }}',
      limitPagesFetched: true, maxRequests: 20,
    } } },
  }, { ...retry, executeOnce: true }),
  codeNode('Kontrola', [3300, 120], '5-kontrola.js'),
  // Bez nazw klientów w powiadomieniu (ntfy.sh to serwer publiczny) — tylko numer i kwota.
  ntfy('ntfy: OK', [3520, 120],
    "={{ $('Zbuduj fakture').first().json.send_to_ksef ? 'Faktura wystawiona (KSeF)' : 'Szkic faktury (test)' }}",
    'low', 'white_check_mark',
    `={{ $('inFakt: numer faktury').first().json.number || 'szkic' }} | {{ (${P}.amount / 100).toFixed(2) }} {{ ${P}.currency }} | {{ $('Zbuduj fakture').first().json.invoice.services[0].tax_symbol === '23' ? '23%' : 'np' }} | {{ $('Zbuduj fakture').first().json.invoice.services[0].name }} (nazwa: {{ $('Zbuduj fakture').first().json.name_source }})`),
  codeNode('KSeF?', [3740, 120], '5b-ksef-bramka.js'),
  { id: id(), name: 'Czekaj 2 min', type: 'n8n-nodes-base.wait', typeVersion: 1.1, position: [3960, 120],
    webhookId: id(), parameters: { resume: 'timeInterval', amount: 2, unit: 'minutes' } },
  infaktHttp('inFakt: status KSeF', [4180, 120], {
    url: '=https://api.infakt.pl/api/v3/invoices/{{ $json.uuid }}.json',
    sendQuery: true, queryParameters: { parameters: [{ name: 'fields', value: 'uuid,number,ksef_data' }] },
  }, retry),
  codeNode('Sprawdz KSeF', [4400, 120], '6-ksef.js'),
];

nodes.find(n => n.name === 'ntfy: OK').onError = 'continueRegularOutput';

const chain = ['Webhook Stripe', 'Filtr', 'Stripe: pobierz platnosc', 'Przygotuj dane', 'Stripe: faktura Stripe',
  'Stripe: sesja checkout', 'inFakt: ostatnie faktury',
  'Duplikat i klient?', 'inFakt: karta klienta', 'Zbuduj fakture', 'Tryb', 'inFakt: wystaw fakture', 'Czekaj 5 s', 'inFakt: status', 'W toku?'];
const connections = {};
const link = (a, b, out = 0) => {
  connections[a] ??= { main: [] };
  while (connections[a].main.length <= out) connections[a].main.push([]);
  connections[a].main[out].push({ node: b, type: 'main', index: 0 });
};
for (let i = 0; i < chain.length - 1; i++) link(chain[i], chain[i + 1]);
link('W toku?', 'Czekaj 5 s', 0);
link('W toku?', 'Wynik', 1);
for (const [a, b] of [['Wynik', 'inFakt: numer faktury'], ['inFakt: numer faktury', 'inFakt: kontrola duplikatu'],
  ['inFakt: kontrola duplikatu', 'Kontrola'], ['Kontrola', 'ntfy: OK'], ['ntfy: OK', 'KSeF?'],
  ['KSeF?', 'Czekaj 2 min'], ['Czekaj 2 min', 'inFakt: status KSeF'], ['inFakt: status KSeF', 'Sprawdz KSeF']]) link(a, b);

const wf = {
  name: 'Stripe -> inFakt: faktury',
  nodes, connections,
  settings: { executionOrder: 'v1', errorWorkflow: errId, timezone: 'Europe/Warsaw',
    saveDataErrorExecution: 'all', saveDataSuccessExecution: 'all' },
};
const res = await api('PUT', `/workflows/${WF_ID}`, wf);
console.log('workflow glowny:', res.id, '| aktywny:', res.active, '| wezly:', res.nodes.length);
console.log('adres webhooka do Stripe: https://n8n.example.com/webhook/' + HOOK_PATH);
