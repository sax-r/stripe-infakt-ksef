// Test logiki „Partii miesięcznej” i przypomnień o kosztach (bez sieci): LUXON=<ścieżka> node partia/test-partia.mjs
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { DateTime, Settings } = require(process.env.LUXON || 'luxon');
Settings.now = () => Date.parse('2026-11-01T08:00:00Z');          // „dziś” = 1.11.2026, 9:00 PL
const code = f => fs.readFileSync(new URL('./nodes/' + f, import.meta.url), 'utf8');
const run = (file, input, refs = {}) => new Function('$input', '$', 'DateTime', code(file))(
  { first: () => input[0], all: () => input }, n => ({ first: () => refs[n], all: () => refs['all:' + n] || [refs[n]] }), DateTime);
let fails = 0; const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fails++; };
const thr = (f, re) => { try { f(); return false; } catch (e) { return re.test(e.message); } };
const ts = iso => Math.floor(Date.parse(iso) / 1000);

const P = run('p0-parametry.js', [{ json: {} }])[0].json;
ok(P.today === '2026-11-01' && P.firstOfMonth === '2026-11-01' && P.day === 1, 'parametry: dziś 1.11, granica miesiąca 1.11 (UTC)');

// blokada przed 1.11
Settings.now = () => Date.parse('2026-10-13T07:00:00Z');
ok(run('p0-parametry.js', [{ json: {} }]).length === 0, 'blokada: 13.10 partia nic nie robi (start dopiero 1.11)');
Settings.now = () => Date.parse('2026-11-01T08:00:00Z');

// Etap A
const ch = (id, created, amount, cur, cid, extra = {}) => ({ id, status: 'succeeded', paid: true, captured: true, livemode: true,
  amount_refunded: 0, created: ts(created), amount_captured: amount, currency: cur, customer: { metadata: cid ? { infakt_client_id: String(cid) } : {} }, ...extra });
const page = { has_more: false, data: [
  ch('ch_a', '2026-10-14T10:00:00Z', 4999, 'gbp', 31907204),          // październik, brak faktury -> do wystawienia
  ch('ch_b', '2026-10-09T14:00:00Z', 1999, 'gbp', 22222222),          // ma szkic 3/10 -> pomijamy
  ch('ch_c', '2026-10-31T23:30:00Z', 8999, 'usd', 36524346),          // 31.10 UTC (1.11 w PL) -> październik, do wystawienia
  ch('ch_d', '2026-11-01T07:00:00Z', 3000, 'usd', 31325654),          // listopad -> nie teraz
  ch('ch_e', '2026-10-02T10:00:00Z', 1499, 'gbp', 34539028),          // przed START (05.10) -> pomijamy
  ch('ch_f', '2026-10-20T10:00:00Z', 2000, 'usd', null),              // niesparowany -> idzie (alarm w workflow Stripe)
  ch('ch_g', '2026-10-21T10:00:00Z', 2500, 'usd', 99, { amount_refunded: 2500 }),   // zwrot -> pomijamy
] };
const hist = [{ json: { entities: [{ number: '3/10/2026', status: 'draft', client_id: 22222222, currency: 'GBP', gross_price: 1999, sale_date: '2026-10-09' }] } }];
const A = run('p1-do-wystawienia.js', hist, { Parametry: { json: P }, 'Stripe: platnosci': { json: page } }).map(i => i.json);
ok(A.map(a => a.data.object.id).join() === 'ch_a,ch_c,ch_f', 'etap A: październik bez faktury (w tym 31.10 UTC i niesparowany), bez szkicu/listopada/sprzed startu/zwrotu');
ok(A.every(a => a.partia === true && a.type === 'charge.succeeded'), 'etap A: zgłoszenia z partia:true');
ok(thr(() => run('p1-do-wystawienia.js', hist, { Parametry: { json: P }, 'Stripe: platnosci': { json: { has_more: true, data: [] } } }), /ponad 100/), 'etap A: >100 płatności -> alarm zamiast cichego pominięcia');

// Etap B
const drafts = [{ json: { entities: [
  { uuid: 'u1', number: '3/10/2026', status: 'draft', currency: 'GBP', gross_price: 1999, sale_date: '2026-10-09' },
  { uuid: 'u2', number: '1/11/2026', status: 'draft', currency: 'USD', gross_price: 3000, sale_date: '2026-11-01' },  // bieżący miesiąc -> nie
  { uuid: 'u3', number: '2/11/2026', status: 'draft', currency: 'USD', gross_price: 8999, sale_date: '2026-10-31' },
] } }];
const B = run('p2-szkice.js', drafts, { Parametry: { json: P } })[0].json;
ok(B.count === 2 && B.drafts.map(d => d.uuid).join() === 'u1,u3', 'etap B: tylko szkice ze sprzedażą przed bieżącym miesiącem');
ok(/Suma: 19\.99 GBP \+ 89\.99 USD/.test(B.summary) && !/Klient F|Klient E/.test(B.summary) && B.priority === 4, 'etap B: sumy, bez nazw klientów, zwykły priorytet');
ok(run('p2-szkice.js', drafts, { Parametry: { json: { ...P, day: 13 } } })[0].json.priority === 5, 'etap B: od 12. dnia wysoki priorytet (termin 15.)');
ok(run('p2-szkice.js', [{ json: { entities: [] } }], { Parametry: { json: P } }).length === 0, 'etap B: brak szkiców -> nic nie wysyła');

const Pr = { 'Szkice do wysylki': { json: B } };
ok(run('p3-decyzja.js', [{ json: { query: { decyzja: 'tak', token: B.token } } }], Pr).length === 2, 'decyzja: tak + token -> wszystkie szkice (limit zdjęty)');
ok(run('p3-decyzja.js', [{ json: { query: { decyzja: 'tak', token: 'x' } } }], Pr).length === 0, 'decyzja: obcy token -> nic');
ok(run('p3-decyzja.js', [{ json: { query: { decyzja: 'nie', token: B.token } } }], Pr).length === 0, 'decyzja: Jeszcze nie -> nic');
ok(run('p3-decyzja.js', [{ json: B }], Pr).length === 0, 'decyzja: wygasło -> nic');

const T = run('p4-tylko-szkice.js', [
  { json: { uuid: 'u1', number: '3/10/2026', status: 'draft', sale_date: '2026-10-09', ksef_number: null } },
  { json: { uuid: 'u3', number: '2/11/2026', status: 'sent', sale_date: '2026-10-31', ksef_number: 'X' } },     // już wysłana ręcznie
  { json: { error: { message: '404' } } },
]).map(i => i.json);
ok(T.length === 1 && T[0].uuid === 'u1', 'bezpiecznik: zmieniamy tylko nadal szkice bez numeru KSeF');
ok(T[0].body.invoice.invoice_date === '2026-11-01' && T[0].body.invoice.payment_date === '2026-11-01' &&
   !('status' in T[0].body.invoice) && !('paid_date' in T[0].body.invoice), 'zmiana: tylko daty (wystawienie = termin = dziś), bez statusu');

// po KSeF: kogo oznaczyć jako opłaconą
const ks = [
  { uuid: 'u1', number: '3/11/2026', status: 'sent', sale_date: '2026-10-09', ksef_number: '734-01', left_to_pay: 1999 },
  { uuid: 'u4', number: '4/11/2026', status: 'draft', sale_date: '2026-10-12', ksef_number: null, ksef_data: { status: 'error', status_description: 'Zly NIP' } },
  { uuid: 'u5', number: '5/11/2026', status: 'draft', sale_date: '2026-10-13', ksef_number: null, ksef_data: { status: 'sent' } },
  { uuid: 'u6', number: '6/11/2026', status: 'paid', paid_date: '2026-10-14', sale_date: '2026-10-14', ksef_number: '734-06', left_to_pay: 1400 },
  { uuid: 'u7', number: '7/11/2026', status: 'sent', sale_date: '2026-10-15', ksef_number: '734-07', left_to_pay: 6000 },
];
const D = run('p6-do-oznaczenia.js', ks.map(json => ({ json }))).map(i => i.json);
ok(D.map(d => d.uuid).join() === 'u1,u7' && D[0].paid_date === '2026-10-09', 'oznaczanie: tylko z numerem KSeF i nieopłacone, data zapłaty = data sprzedaży');
ok(run('p6-do-oznaczenia.js', [{ json: ks[1] }]).length === 0, 'oznaczanie: odrzucona przez KSeF -> nie oznaczamy');

const P7 = run('p7-po-oznaczeniu.js', [], { 'all:Do oznaczenia': D.map(json => ({ json })), 'all:inFakt: oznacz oplacona': [{ json: { statusCode: 204 } }, { json: { statusCode: 422 } }] })
  .map(i => i.json);
ok(P7.length === 2 && P7[0].uuid === 'u1' && P7[0].paid_status === 204 && P7[1].paid_status === 422, 'po oznaczeniu: uuid z listy + kod odpowiedzi');

const S = run('p5-podsumowanie.js', [], {
  'all:Decyzja': [{}, {}, {}, {}, {}, {}],
  'all:inFakt: status KSeF': ks.map(json => ({ json })),
  'all:Po oznaczeniu': P7.map(json => ({ json })),
  'all:inFakt: odczyt koncowy': [{ json: { uuid: 'u1', status: 'paid', paid_date: '2026-10-09', left_to_pay: 1999 } }, { json: { uuid: 'u7', status: 'sent', paid_date: null, left_to_pay: 6000 } }],
})[0].json;
ok(/przyjete 3\/6/.test(S.message) && /ODRZUCONE 1/.test(S.message) && /w toku 1/.test(S.message) && /nieruszone 1/.test(S.message),
   'podsumowanie: przyjęte / w toku / odrzucone / nieruszone');
ok(/Oplacone: 2\/3/.test(S.message) && /NIEOPLACONA 7\/11\/2026.*2026-10-15.*422/.test(S.message) && S.alarm, 'podsumowanie: nieopłacona po oznaczeniu -> alarm z datą i kodem');
ok(/w toku 5\/11\/2026: .*oznacz recznie/.test(S.message), 'podsumowanie: w toku -> do ręcznego oznaczenia');
const S2 = run('p5-podsumowanie.js', [], { 'all:Decyzja': [{}], 'all:inFakt: status KSeF': [{ json: ks[3] }] })[0].json;
ok(/przyjete 1\/1/.test(S2.message) && /Oplacone: 1\/1/.test(S2.message) && !S2.alarm, 'podsumowanie: bez oznaczania (już opłacona), bez węzłów gałęzi -> OK bez alarmu');

// Koszty
const K = run('k1-potwierdzenia.js', [{ json: { entities: [
  { kind: 'cost', issue_date: '2026-10-03', seller_name: 'Anthropic', gross_price: 2000, currency: 'USD', statuses: [{ symbol: 'unpaid' }] },
  { kind: 'cost', issue_date: '2026-10-05', seller_name: 'Make', gross_price: 1059, currency: 'USD', statuses: [{ symbol: 'paid' }] },
  { kind: 'cost', issue_date: '2026-10-06', seller_name: 'Orange', gross_price: 9900, currency: 'PLN', statuses: [{ symbol: 'to_clarify' }] },
  { kind: 'cost', issue_date: '2026-10-07', seller_name: 'OVH', gross_price: 5000, currency: 'PLN', statuses: [{ symbol: 'unpaid' }] },
  { kind: 'cost', issue_date: '2026-07-01', seller_name: 'Stary', gross_price: 100, currency: 'USD', statuses: [] },
] } }])[0].json;
ok(K.count === 2 && /Anthropic.*brak potwierdzenia/.test(K.message) && /Orange.*DO WYJASNIENIA/.test(K.message) && !/Make|OVH|Stary/.test(K.message),
   'koszty: zagraniczne bez zapłaty + „do wyjaśnienia”; bez opłaconych, krajowych i starszych niż 60 dni');

ok(/paliwo/.test(K.message), 'koszty: przypomnienie o zdjęciach paliwa do końca roku');
const K0 = run('k1-potwierdzenia.js', [{ json: { entities: [] } }]);
ok(K0.length === 1 && K0[0].json.count === 0 && /paliwo/.test(K0[0].json.message), 'koszty: brak braków -> samo przypomnienie o paliwie');
Settings.now = () => Date.parse('2027-02-01T08:00:00Z');
ok(run('k1-potwierdzenia.js', [{ json: { entities: [] } }]).length === 0, 'koszty: od lutego 2027 bez paliwa i bez braków -> cisza');

// Limit kosztów (k2) — 1.12.2026 liczy listopad
Settings.now = () => Date.parse('2026-12-01T08:00:00Z');
const kc = (d, name, net, tax, cur = 'PLN', extra = {}) => ({ kind: 'cost', issue_date: d, seller_name: name, net_price: net,
  tax_price: tax, gross_price: net + tax, currency: cur, statuses: [{ symbol: 'cost_accounted' }], ...extra });
const nbp = [{ effectiveDate: '2026-11-02', rates: [{ code: 'EUR', mid: 4.2 }] }, { effectiveDate: '2026-11-03', rates: [{ code: 'EUR', mid: 5 }] }];
const duze = Array.from({ length: 18 }, (_, i) => kc(`2026-11-${String(i + 5).padStart(2, '0')}`, 'Duzy' + i, 50000, 11500));
const L = (ents) => run('k2-limit.js', nbp.map(t => ({ json: t })), { 'all:inFakt: koszty': [{ json: { entities: ents } }] })[0].json;
const L1 = L([...duze,
  kc('2026-11-20', 'Zabka', 400, 32),                       // 4 zł netto 8% -> 0,84+0,32=1,16 < 3,95
  kc('2026-11-03', 'Hetzner', 400, 0, 'EUR'),               // kurs z 2.11 (4,2): 16,80 zł -> 3,53 < 3,95
  kc('2026-11-21', 'Netia', 5284, 1215),                    // powyżej progu
  kc('2026-11-22', 'Netia', 5284, 1215),                    // duplikat
  { kind: 'internal_evidence', issue_date: '2026-11-04', net_price: 15, currency: 'PLN', statuses: [] },
  kc('2026-11-23', 'Odrz', 100, 23, 'PLN', { kind: 'document_scan', statuses: [{ symbol: 'cost_rejected' }] }),
  kc('2026-10-31', 'Pazdziernik', 100, 23)]);
ok(L1.count === 23 && L1.nadwyzka === 3, 'limit: 23 dok. (bez dowodu wewn. i października, z odrzuconym)');
ok(/Netia.*DUPLIKAT/.test(L1.message) && /Zabka 4,00 zl netto: zyskasz 1,16 zl, zaplacisz 3,95 zl, wiec usun/.test(L1.message) && /Hetzner 4,00 EUR \(16,80 zl\) netto: zyskasz 3,53/.test(L1.message),
   'limit: duplikat + Żabka 8% + Hetzner po kursie z dnia przed fakturą');
ok(L1.message.indexOf('DUPLIKAT') < L1.message.indexOf('Zabka') && L1.message.indexOf('Zabka') < L1.message.indexOf('Hetzner') && L1.priority === 4,
   'limit: kolejność od największego zysku, wysoki priorytet');
const L2 = L([...duze, kc('2026-11-20', 'Zabka', 400, 32)]);
ok(L2.nadwyzka === 0 && /19 dok\. \(limit 20, OK\)/.test(L2.message) && !/Do usuniecia/.test(L2.message) && L2.priority === 2, 'limit: 19/20 -> tylko informacja');
const L3 = L([...duze, ...duze.slice(0, 3).map((c, i) => ({ ...c, seller_name: 'Inny' + i }))]);
ok(L3.nadwyzka === 1 && /Nic nie oplaca/.test(L3.message), 'limit: ponad limit, ale nic poniżej progu');

console.log(fails ? `\n${fails} FAIL` : '\nWSZYSTKO OK'); process.exit(fails ? 1 : 0);
