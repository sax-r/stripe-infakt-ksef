// Lokalny test węzłów Code (bez n8n): LUXON=<ścieżka do luxon> node koszty/test.mjs
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { DateTime, Settings } = require(process.env.LUXON || 'luxon');

const code = f => fs.readFileSync(new URL('./nodes/' + f, import.meta.url), 'utf8');
function run(file, items, refs = {}, st = {}) {
  const $input = { first: () => items[0], all: () => items };
  const $ = name => ({ all: () => refs[name] || [], first: () => (refs[name] || [])[0] });
  return new Function('$input', '$', 'DateTime', '$getWorkflowStaticData', code(file))($input, $, DateTime, () => st);
}
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };
let fails = 0;
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fails++; };

const f = (name, size = 50000) => ({ json: { path: 'files/n8n-archiwum/Archiwum-Gmail/2026/10/' + encodeURIComponent(name), type: 'file', contentLength: size } });
const listing = [
  { json: { error: 'folder not found' } },
  f('2026-10-05_openrouter-ai_your-receipt-from-openrouter-inc-2003-8762_Invoice-7QUL2GGX-0004.pdf'),
  f('2026-10-05_openrouter-ai_your-receipt-from-openrouter-inc-2003-8762_Receipt-2003-8762.pdf'),
  f('2026-10-09_openrouter-ai_your-receipt-from-openrouter-inc-2003-9999_Invoice-AAAA-0005.pdf'),
  f('2026-10-09_hetzner-com_hetzner-online-gmbh-invoice-000001_Hetzner_2026-10-01_R0001.pdf'),
  f('2026-10-12_hetzner-com_payment-reminder-k0000000001_Hetzner_2026-10-01_R0001.pdf'),
  f('2026-10-12_hetzner-com_hetzner-online-gmbh-invoice-000001_Hetzner_2026-10-01_R0001_2.pdf'),
  f('2026-10-10_infakt-pl_faktura-44048-09-2026_Faktura.pdf'),
  f('2026-10-10_bielecki-consulting_invoices_Invoice-123.pdf'),
  f('2026-10-10_evil-openrouter-ai_invoice_Invoice-X.pdf'),
  f('2026-10-11_vercel-com_your-invoice_invoice-55.pdf'),
  f('2026-10-11_zoom-us_payment-processed_zoom-big.pdf', 16 * 1024 * 1024),
  f('2026-10-11_sklep-klienta-pl_start_photo.jpeg'),
  { json: { path: '/Archiwum-Gmail/2026/10', type: 'folder' } },
];

// 1. wybór
const st = {};
const sel = run('2-wybierz.js', listing, {}, st).map(i => i.json);
const names = sel.map(s => s.name);
ok(sel.length === 2, `wybór: 2 pliki (jest ${sel.length}: ${names.join(', ')})`);
ok(!names.some(n => n.includes('2026-10-05')), 'wybór: sprzed START pominięte');
ok(!names.some(n => n.includes('Receipt')), 'wybór: Receipt pominięty, tylko Invoice');
ok(names.filter(n => n.includes('hetzner')).length === 1, 'wybór: Hetzner raz (przypomnienie i _2 = ten sam klucz)');
ok(!names.some(n => /infakt|bielecki|evil/.test(n)), 'wybór: PL, własne i podrobiona domena pominięte');
ok(sel[0].url.includes('/remote.php/dav/files/n8n-archiwum/Archiwum-Gmail/2026/10/') && !sel[0].url.includes(' '), 'wybór: URL WebDAV zakodowany');
ok(st.week.do_sprawdzenia.length === 3, `do sprawdzenia: vercel + za duży zoom + evil (jest ${JSON.stringify(st.week.do_sprawdzenia)})`);
const again = run('2-wybierz.js', listing, {}, st);
ok(st.week.do_sprawdzenia.length === 3, 'do sprawdzenia: bez powtórek przy kolejnym przebiegu');
ok(again.length === 2, 'drugi przebieg przed zapisem: te same 2');
{ // Anthropic przekierowany z prywatnego Gmaila
  const sg = {};
  const g = run('2-wybierz.js', [
    f('2026-10-26_gmail-com_your-receipt-from-anthropic-pbc-2772-5873-3141_Invoice-EK1HXWZ5-0025.pdf'),
    f('2026-10-26_gmail-com_your-receipt-from-anthropic-pbc-2772-5873-3141_Receipt-2772-5873-3141.pdf'),
    f('2026-10-26_gmail-com_invoice-from-someone_Invoice-X.pdf'),
    f('2026-11-03_gmail-com_fwd-your-receipt-from-celonis-inc-2138-4129_Invoice-KVYMS-0001.pdf'),
    f('2026-11-07_stripe-com_your-receipt-from-anthropic-ireland-limited-2002-8750_Invoice-9BF075-0001.pdf'),
    f('2026-11-07_stripe-com_your-receipt-from-anthropic-ireland-limited-2002-8750_Receipt-2002-8750.pdf'),
  ], {}, sg).map(i => i.json.name);
  ok(g.some(n => /celonis.*Invoice-KVYMS/.test(n)) && g.some(n => /stripe-com.*anthropic-ireland.*Invoice/.test(n)), 'przekierowane: Celonis i Anthropic Ireland (gmail/stripe), tylko Invoice');
  ok(g.length === 3 && g.some(n => /anthropic-pbc.*Invoice-EK1HXWZ5/.test(n)), 'gmail: Invoice z Anthropic PBC');
  ok(sg.week.do_sprawdzenia.length === 1, 'gmail: obca faktura z gmail.com -> do sprawdzenia, nie wgrywana');
}

// 2. zapis: 1 OK + potwierdzony, 1 błąd uploadu
Settings.now = () => new Date('2026-10-14T09:30:00+02:00').valueOf(); // wtorek
const up = [
  { json: { statusCode: 201, body: { entities: [{ success: true, name: 'a.pdf', document_scan_uuid: 'u-1' }] } } },
  { json: { statusCode: 422, body: { error: 'x' } } },
];
const conf = [{ json: { statusCode: 200, body: { uuid: 'u-1', kind: 'document_scan' } } }, { json: { statusCode: 404, body: {} } }];
const refs = { 'Wybierz faktury': sel.map(json => ({ json })), 'inFakt: wgraj plik': up };
let n = run('3-zapisz.js', conf, refs, st);
ok(Object.keys(st.done).length === 1 && st.done[sel[0].key].uuid === 'u-1', 'zapis: tylko udany oznaczony');
ok(n.length === 1 && n[0].json.priority === 'high' && /wgranie nieudane/.test(n[0].json.body), 'zapis: alarm o nieudanym');
ok(st.week.wgrane.length === 1 && st.week.potwierdzone === 1, 'zapis: licznik tygodnia');
const third = run('2-wybierz.js', listing, {}, st).map(i => i.json.name);
ok(third.length === 1 && third[0] === sel[1].name, 'po zapisie: zostaje tylko nieudany do ponowienia');

// 3. wgrane, ale niepotwierdzone → oznaczone (bez duplikatu) + alarm
n = run('3-zapisz.js', [{ json: { statusCode: 500 } }],
  { 'Wybierz faktury': [{ json: sel[1] }], 'inFakt: wgraj plik': [{ json: { statusCode: 201, body: { entities: [{ success: true, document_scan_uuid: 'u-2' }] } } }] }, st);
ok(st.done[sel[1].key]?.uuid === 'u-2' && /nie potwierdzi/.test(n[0].json.body), 'niepotwierdzone: zapisane + alarm');

// 4. nic do wgrania, wtorek → cisza; poniedziałek → podsumowanie raz
ok(run('3-zapisz.js', [{ json: { nic: true } }], {}, st).length === 0, 'nic + wtorek: brak powiadomienia');
Settings.now = () => new Date('2026-10-19T09:30:00+02:00').valueOf();
n = run('3-zapisz.js', [{ json: { nic: true } }], {}, st);
ok(n.length === 1 && /Wgrane: 2, potwierdzone w inFakt: 1/.test(n[0].json.body) && /Do sprawdzenia/.test(n[0].json.body), 'poniedziałek: podsumowanie tygodnia');
ok(!/u-1|u-2/.test(n[0].json.body), 'podsumowanie bez UUID/danych');
ok(run('3-zapisz.js', [{ json: { nic: true } }], {}, st).length === 0, 'poniedziałek drugi raz: bez powtórki');

// 5. bezpiecznik
const many = Array.from({ length: 11 }, (_, i) => f(`2026-10-20_zoom-us_payment-processed_inv-${i}.pdf`));
ok(throws(() => run('2-wybierz.js', many, {}, {}), /11 faktur/), 'bezpiecznik: >10 naraz = błąd, nic nie wgrane');

// 6. miesiące
Settings.now = () => new Date('2026-01-03T09:30:00+01:00').valueOf();
const mies = run('1-miesiace.js', []).map(i => i.json.path);
ok(mies.join() === '/Archiwum-Gmail/2025/12,/Archiwum-Gmail/2026/01', 'miesiące: przełom roku ' + mies);

console.log(fails ? `\n${fails} FAIL` : '\nwszystko OK');
process.exit(fails ? 1 : 0);
