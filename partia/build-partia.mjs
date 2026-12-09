// Wgrywa (NIEAKTYWNE) dwa workflow:
//  1) „Partia miesieczna -> KSeF” — dni 1–15 o 9:00: (A) szkice dla niezafakturowanych płatności Stripe z poprzednich
//     miesięcy przez workflow Stripe (partia:true), (B) prośba ntfy „Wyslij do KSeF” -> po kliknięciu: data wystawienia
//     = dziś, opłacona, KSeF; po 2 min podsumowanie statusów.
//  2) „Koszty: potwierdzenia platnosci” — 1. dnia miesiąca o 9:00 (razem z partią, wtedy i tak siedzę w księgowości): lista zagranicznych kosztów bez potwierdzenia
//     zapłaty / „Do wyjaśnienia” (tylko odczyt).
// Użycie: N8N_API_KEY=... node partia/build-partia.mjs
import fs from 'node:fs';
import crypto from 'node:crypto';

const BASE = 'https://n8n.example.com/api/v1';
const KEY = process.env.N8N_API_KEY;
if (!KEY) throw new Error('Brak N8N_API_KEY');
const ROOT = new URL('../', import.meta.url);
const TOPIC = fs.readFileSync(new URL('.ntfy_temat', ROOT), 'utf8').trim();
const STRIPE_HOOK = 'https://n8n.example.com/webhook/' + fs.readFileSync(new URL('.webhook_path', ROOT), 'utf8').trim();
const ERR_WF = 'WF_ALARM_STRIPE';
const STRIPE_CRED = { id: 'CRED_STRIPE_RO', name: 'Stripe – faktury inFakt' };
const INFAKT_CRED = { id: 'CRED_INFAKT_API', name: 'inFakt API' };
const COSTS_CRED = { id: 'CRED_INFAKT_KOSZTY', name: 'inFakt API – koszty' };
const STRIPE_VERSION = '2025-03-31.basil';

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
const http = (name, pos, cred, p, extra = {}) => ({
  id: id(), name, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: pos,
  parameters: cred === 'stripe'
    ? { authentication: 'predefinedCredentialType', nodeCredentialType: 'stripeApi', options: {}, sendHeaders: true,
        headerParameters: { parameters: [{ name: 'Stripe-Version', value: STRIPE_VERSION }] }, ...p }
    : cred ? { authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth', options: {}, ...p }
    : { options: {}, ...p },
  ...(cred === 'stripe' ? { credentials: { stripeApi: STRIPE_CRED } } : cred ? { credentials: { httpHeaderAuth: cred } } : {}),
  ...extra,
});
const paginate = max => ({ pagination: { pagination: {
  paginationMode: 'updateAParameterInEachRequest',
  parameters: { parameters: [{ type: 'qs', name: 'offset', value: '={{ $pageCount * 100 }}' }] },
  paginationCompleteWhen: 'other', completeExpression: '={{ ($response.body.entities || []).length < 100 }}',
  limitPagesFetched: true, maxRequests: max } } });
const batching = ms => ({ batching: { batch: { batchSize: 1, batchInterval: ms } } });
const wait = (name, pos, p) => ({ id: id(), name, type: 'n8n-nodes-base.wait', typeVersion: 1.1, position: pos, webhookId: id(), parameters: p });
const ntfy = (name, pos, expr) => http(name, pos, null,
  { method: 'POST', url: 'https://ntfy.sh/', sendBody: true, specifyBody: 'json', jsonBody: expr }, { ...retry, onError: 'continueRegularOutput' });
const RESUME = (dec) => `$execution.resumeUrl + ($execution.resumeUrl.includes('?') ? '&' : '?') + 'decyzja=${dec}&token=' + $json.token`;

function connect(pairs) {
  const c = {};
  for (const [a, b] of pairs) { c[a] ??= { main: [[]] }; c[a].main[0].push({ node: b, type: 'main', index: 0 }); }
  return c;
}
async function upsert(wf) {
  const existing = (await api('GET', '/workflows?limit=250')).data.find(w => w.name === wf.name);
  if (existing?.active) await api('POST', `/workflows/${existing.id}/deactivate`);
  let res = existing ? await api('PUT', `/workflows/${existing.id}`, wf) : await api('POST', '/workflows', wf);
  if (existing?.active) res = await api('POST', `/workflows/${existing.id}/activate`);
  console.log(`${wf.name}: ${res.id} | aktywny: ${res.active} | wezly: ${res.nodes.length}`);
}
const settings = { executionOrder: 'v1', errorWorkflow: ERR_WF, timezone: 'Europe/Warsaw', saveDataErrorExecution: 'all', saveDataSuccessExecution: 'all' };

// ── 1) Partia miesięczna -> KSeF ────────────────────────────────────────────
const partia = {
  name: 'Partia miesieczna -> KSeF',
  nodes: [
    { id: id(), name: 'Dni 1-15 o 9:00', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, 0],
      parameters: { rule: { interval: [{ field: 'cronExpression', expression: '0 9 1-15 * *' }] } } },
    codeNode('Parametry', [220, 0], 'p0-parametry.js'),
    // Etap A (górna gałąź — wykonuje się pierwsza)
    http('Stripe: platnosci', [440, -200], 'stripe', {
      url: 'https://api.stripe.com/v1/charges', sendQuery: true, queryParameters: { parameters: [
        { name: 'limit', value: '100' }, { name: 'created[gte]', value: '={{ $json.since }}' }, { name: 'expand[]', value: 'data.customer' }] },
    }, retry),
    http('inFakt: historia', [660, -200], INFAKT_CRED, {
      url: 'https://api.infakt.pl/api/v3/invoices.json', sendQuery: true, queryParameters: { parameters: [
        { name: 'limit', value: '100' }, { name: 'fields', value: 'number,status,client_id,currency,gross_price,sale_date' },
        { name: 'q[invoice_date_gteq]', value: "={{ $('Parametry').first().json.historySince }}" }] },
      options: paginate(20),
    }, { ...retry, executeOnce: true }),
    codeNode('Do wystawienia', [880, -200], 'p1-do-wystawienia.js'),
    http('Szkic przez workflow Stripe', [1100, -200], null, {
      method: 'POST', url: STRIPE_HOOK, sendBody: true, specifyBody: 'json',
      jsonBody: '={{ JSON.stringify({ type: $json.type, data: $json.data, partia: true }) }}',
      options: batching(15000),             // po jednej co 15 s — bez równoległych wykonań
    }, { onError: 'continueRegularOutput' }),
    // Etap B (dolna gałąź)
    wait('Czekaj 3 min', [440, 200], { resume: 'timeInterval', amount: 3, unit: 'minutes' }),
    http('inFakt: szkice', [660, 200], INFAKT_CRED, {
      url: 'https://api.infakt.pl/api/v3/invoices.json', sendQuery: true, queryParameters: { parameters: [
        { name: 'limit', value: '100' }, { name: 'q[status_eq]', value: 'draft' },
        { name: 'fields', value: 'uuid,number,status,currency,gross_price,sale_date' }] },
      options: paginate(10),
    }, { ...retry, executeOnce: true }),
    codeNode('Szkice do wysylki', [880, 200], 'p2-szkice.js'),
    ntfy('ntfy: prosba', [1100, 200], `={{ JSON.stringify({ topic: '${TOPIC}', title: 'Faktury do KSeF', message: $json.summary,
      tags: ['outbox_tray'], priority: $json.priority, actions: [
        { action: 'http', label: 'Wyslij do KSeF', url: ${RESUME('tak')}, method: 'GET', clear: true },
        { action: 'http', label: 'Jeszcze nie', url: ${RESUME('nie')}, method: 'GET', clear: true } ] }) }}`),
    wait('Czekaj na decyzje', [1320, 200], { resume: 'webhook', limitWaitTime: true, limitType: 'afterTimeInterval', resumeAmount: 23, resumeUnit: 'hours', options: {} }),
    codeNode('Decyzja', [1540, 200], 'p3-decyzja.js'),
    http('inFakt: odczyt przed zmiana', [1760, 200], INFAKT_CRED, {
      url: '=https://api.infakt.pl/api/v3/invoices/{{ $json.uuid }}.json', sendQuery: true,
      queryParameters: { parameters: [{ name: 'fields', value: 'uuid,number,status,sale_date,ksef_number' }] },
      options: batching(1000),
    }, { ...retry, onError: 'continueRegularOutput' }),
    codeNode('Tylko szkice', [1980, 200], 'p4-tylko-szkice.js'),
    http('inFakt: zatwierdz (daty)', [2200, 200], INFAKT_CRED, {
      method: 'PUT', url: '=https://api.infakt.pl/api/v3/invoices/{{ $json.uuid }}.json',
      sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify($json.body) }}', options: batching(1500),
    }, { onError: 'continueRegularOutput' }),
    { id: id(), name: 'Tylko udane', type: 'n8n-nodes-base.code', typeVersion: 2, position: [2420, 200],
      parameters: { jsCode: "// Do KSeF tylko faktury, które inFakt przyjął po zmianie (mają uuid, bez błędu).\nreturn $input.all().filter(i => i.json && i.json.uuid && !i.json.error);" } },
    http('inFakt: wyslij do KSeF', [2640, 200], INFAKT_CRED, {
      method: 'POST', url: '=https://api.infakt.pl/api/v3/invoices/{{ $json.uuid }}/send_to_ksef.json', options: batching(2000),
    }, { onError: 'continueRegularOutput' }),
    wait('Czekaj 5 min', [2860, 200], { resume: 'timeInterval', amount: 5, unit: 'minutes' }),
    http('inFakt: status KSeF', [3080, 200], INFAKT_CRED, {
      url: '=https://api.infakt.pl/api/v3/invoices/{{ $json.invoice_uuid || $json.uuid }}.json', sendQuery: true,
      queryParameters: { parameters: [{ name: 'fields', value: 'uuid,number,status,sale_date,paid_date,left_to_pay,ksef_number,ksef_data' }] },
      options: batching(1000),
    }, { ...retry, onError: 'continueRegularOutput' }),
    // Zapłata osobnym wywołaniem (PUT ignoruje status). Tylko z numerem KSeF. Bez retry: drugi POST mógłby zdublować wpłatę.
    { ...codeNode('Do oznaczenia', [3300, 200], 'p6-do-oznaczenia.js'), alwaysOutputData: true },
    { id: id(), name: 'Cos do oznaczenia?', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [3520, 200],
      parameters: { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
        conditions: [{ id: id(), leftValue: '={{ !!$json.uuid }}', rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }],
        combinator: 'and' }, options: {} } },
    http('inFakt: oznacz oplacona', [3740, 100], INFAKT_CRED, {
      method: 'POST', url: '=https://api.infakt.pl/api/v3/invoices/{{ $json.uuid }}/paid.json',
      sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify({ paid_date: $json.paid_date }) }}',
      options: { ...batching(2000), response: { response: { fullResponse: true, neverError: true } } },
    }, { onError: 'continueRegularOutput' }),
    wait('Czekaj 30 s', [3960, 100], { resume: 'timeInterval', amount: 30, unit: 'seconds' }),
    codeNode('Po oznaczeniu', [4180, 100], 'p7-po-oznaczeniu.js'),
    http('inFakt: odczyt koncowy', [4400, 100], INFAKT_CRED, {
      url: '=https://api.infakt.pl/api/v3/invoices/{{ $json.uuid }}.json', sendQuery: true,
      queryParameters: { parameters: [{ name: 'fields', value: 'uuid,number,status,paid_date,left_to_pay' }] },
      options: batching(1000),
    }, { ...retry, onError: 'continueRegularOutput' }),
    { ...codeNode('Podsumowanie', [4620, 200], 'p5-podsumowanie.js'), executeOnce: true },
    ntfy('ntfy: wynik', [4840, 200], `={{ JSON.stringify({ topic: '${TOPIC}', title: 'KSeF: wynik wysylki', message: $json.message,
      tags: [$json.alarm ? 'rotating_light' : 'white_check_mark'], priority: $json.alarm ? 5 : 3 }) }}`),
  ],
  settings,
};
partia.connections = connect([
  ['Dni 1-15 o 9:00', 'Parametry'],
  ['Parametry', 'Stripe: platnosci'], ['Stripe: platnosci', 'inFakt: historia'], ['inFakt: historia', 'Do wystawienia'],
  ['Do wystawienia', 'Szkic przez workflow Stripe'],
  ['Parametry', 'Czekaj 3 min'], ['Czekaj 3 min', 'inFakt: szkice'], ['inFakt: szkice', 'Szkice do wysylki'],
  ['Szkice do wysylki', 'ntfy: prosba'], ['ntfy: prosba', 'Czekaj na decyzje'], ['Czekaj na decyzje', 'Decyzja'],
  ['Decyzja', 'inFakt: odczyt przed zmiana'], ['inFakt: odczyt przed zmiana', 'Tylko szkice'],
  ['Tylko szkice', 'inFakt: zatwierdz (daty)'], ['inFakt: zatwierdz (daty)', 'Tylko udane'],
  ['Tylko udane', 'inFakt: wyslij do KSeF'], ['inFakt: wyslij do KSeF', 'Czekaj 5 min'], ['Czekaj 5 min', 'inFakt: status KSeF'],
  ['inFakt: status KSeF', 'Do oznaczenia'], ['Do oznaczenia', 'Cos do oznaczenia?'],
  ['inFakt: oznacz oplacona', 'Czekaj 30 s'], ['Czekaj 30 s', 'Po oznaczeniu'], ['Po oznaczeniu', 'inFakt: odczyt koncowy'],
  ['inFakt: odczyt koncowy', 'Podsumowanie'], ['Podsumowanie', 'ntfy: wynik'],
]);
// IF: prawda -> oznaczanie zapłaty, fałsz (nic do oznaczenia) -> prosto do podsumowania
partia.connections['Cos do oznaczenia?'] = { main: [
  [{ node: 'inFakt: oznacz oplacona', type: 'main', index: 0 }],
  [{ node: 'Podsumowanie', type: 'main', index: 0 }],
] };

// ── 2) Koszty: potwierdzenia płatności ─────────────────────────────────────
const koszty = {
  name: 'Koszty: potwierdzenia platnosci',
  nodes: [
    { id: id(), name: '1. dnia o 9:00', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, 0],
      parameters: { rule: { interval: [{ field: 'cronExpression', expression: '0 9 1 * *' }] } } },
    http('inFakt: koszty', [220, 0], COSTS_CRED, {
      url: 'https://api.infakt.pl/api/v3/documents/costs.json', sendQuery: true, queryParameters: { parameters: [
        { name: 'limit', value: '100' }, { name: 'q[issue_date_gteq]', value: '={{ $now.minus({ days: 60 }).toISODate() }}' }] },
      options: paginate(10),
    }, { ...retry, executeOnce: true }),
    codeNode('Do uzupelnienia', [440, 0], 'k1-potwierdzenia.js'),
    ntfy('ntfy: przypomnienie', [660, 0], `={{ JSON.stringify({ topic: '${TOPIC}', title: 'Koszty: potwierdzenia platnosci',
      message: $json.message, tags: ['receipt'], priority: 3 }) }}`),
    // Limit 20 faktur kosztowych za poprzedni miesiąc (od 27.11, bo pakiet u księgowej ma limit); kursy NBP od 10 dni przed miesiącem do jego końca
    http('NBP: kursy', [440, 220], null, {
      url: "={{ 'https://api.nbp.pl/api/exchangerates/tables/A/' + $now.setZone('Europe/Warsaw').minus({ months: 1 }).startOf('month').minus({ days: 10 }).toISODate() + '/' + $now.setZone('Europe/Warsaw').minus({ months: 1 }).endOf('month').toISODate() + '/?format=json' }}",
    }, { ...retry, executeOnce: true, onError: 'continueRegularOutput' }),
    { ...codeNode('Limit kosztow', [660, 220], 'k2-limit.js'), executeOnce: true },
    ntfy('ntfy: limit', [880, 220], `={{ JSON.stringify({ topic: '${TOPIC}', title: $json.title,
      message: $json.message, tags: ['receipt'], priority: $json.priority }) }}`),
  ],
  settings,
};
koszty.connections = connect([['1. dnia o 9:00', 'inFakt: koszty'], ['inFakt: koszty', 'Do uzupelnienia'], ['Do uzupelnienia', 'ntfy: przypomnienie'],
  ['inFakt: koszty', 'NBP: kursy'], ['NBP: kursy', 'Limit kosztow'], ['Limit kosztow', 'ntfy: limit']]);

// TYLKO=koszty -> nie ruszamy workflow partii (KSeF)
if (process.env.TYLKO !== 'koszty') await upsert(partia);
await upsert(koszty);
