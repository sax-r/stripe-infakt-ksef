// Lokalny test logiki węzłów Code (bez n8n): LUXON=<ścieżka do luxon> node test.mjs
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { DateTime } = require(process.env.LUXON || 'luxon');

const code = f => fs.readFileSync(new URL('./nodes/' + f, import.meta.url), 'utf8');
function run(file, inputItems, refs = {}, patch = s => s) {
  const $input = { first: () => inputItems[0], all: () => inputItems };
  const $ = name => ({ first: () => refs[name], all: () => (refs['all:' + name] || (refs[name] ? [refs[name]] : [])) });
  return new Function('$input', '$', 'DateTime', patch(code(file)))($input, $, DateTime);
}
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message) ? e.message : false; } };

const ts = s => Math.floor(DateTime.fromISO(s, { zone: 'Europe/Warsaw' }).toSeconds());
const charge = (o) => ({
  livemode: true, object: 'charge', status: 'succeeded', paid: true, captured: true, metadata: {},
  created: ts('2026-10-06T00:30'), amount: 1499, amount_captured: 1499, amount_refunded: 0, currency: 'gbp',
  payment_method_details: { type: 'card', card: { country: 'GB' } },
  billing_details: { email: 'jan.kowalski@example.com', name: 'Jan Kowalski', address: {} }, ...o,
});
const F = { Filtr: { json: { charge_id: 'ch_test' } } };
const prep = (ch, status = 200) => run('2-przygotuj.js', [{ json: { statusCode: status, body: ch } }], F);

let fails = 0;
const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fails++; };

// 1. filtr (webhook = tylko sygnał z ID)
const hook = (type, obj) => [{ json: { body: { type, data: { object: obj } } } }];
ok(run('1-filtr.js', hook('charge.succeeded', { id: 'ch_1Abc' }))[0].json.charge_id === 'ch_1Abc', 'filtr: charge.succeeded -> ID');
ok(run('1-filtr.js', hook('charge.succeeded', { id: 'py_9Xyz' })).length === 1, 'filtr: py_ przechodzi');
ok(run('1-filtr.js', hook('charge.refunded', { id: 'ch_1' })).length === 0, 'filtr: inne zdarzenie odrzucone');
ok(run('1-filtr.js', hook('charge.succeeded', { id: '../../x' })).length === 0, 'filtr: śmieciowe ID odrzucone');
ok(run('1-filtr.js', [{ json: {} }]).length === 0, 'filtr: pusty body odrzucony');

// 2. przygotuj
ok(prep({}, 404).length === 0, 'przygotuj: 404 ze Stripe -> cicho stop');
ok(throws(() => prep({}, 500), /Stripe API 500/), 'przygotuj: 500 ze Stripe -> alarm');
ok(prep(charge({ livemode: false })).length === 0, 'przygotuj: test-mode odrzucony');
ok(prep(charge({ created: ts('2026-10-04T23:59') })).length === 0, 'przygotuj: sprzed startu odrzucony');
ok(prep(charge({ status: 'failed', paid: false })).length === 0, 'przygotuj: nieudana odrzucona');
ok(prep(charge({ captured: false })).length === 0, 'przygotuj: nieprzechwycona autoryzacja odrzucona');
const refundMsg = throws(() => prep(charge({ amount_refunded: 500 })), /zwrot/);
ok(refundMsg && !/kowalski/i.test(refundMsg), 'przygotuj: zwrot -> alarm bez danych klienta');
ok(throws(() => prep(charge({ currency: 'jpy' })), /JPY/), 'przygotuj: waluta spoza listy -> alarm');

const bacs = prep(charge({ id: 'py_9', created: ts('2026-10-03T10:00'), balance_transaction: { created: ts('2026-10-07T09:00') },
  amount: 3999, amount_captured: 3999, payment_method_details: { type: 'bacs_debit' },
  customer: { email: 'Ewa.Z@Example.com ', name: 'Ewa  Zielinska', address: { country: 'GB', city: 'London', line1: 'Flat 1 Test Court', line2: '1 Example Road', postal_code: 'AB1 2CD' } } }))[0].json;
ok(bacs.day === '2026-10-03' && bacs.paid_day === '2026-10-07', 'przygotuj: Bacs zlecony 03.10, wpływ 07.10 -> nie pominięty; sprzedaż 03.10 (UTC jak Stripe), zapłata 07.10');
ok(bacs.payment_method === 'transfer' && !bacs.domestic && bacs.email === 'ewa.z@example.com' && bacs.name === 'Ewa Zielinska', 'przygotuj: Bacs -> przelew, zagraniczny, dane znormalizowane');
ok(bacs.street === 'Flat 1 Test Court, 1 Example Road' && bacs.amount === 3999, 'przygotuj: ulica + amount_captured');
const us = prep(charge({ id: 'ch_us', currency: 'usd', amount: 27499, amount_captured: 27499, billing_details: { email: 'billing@klient-d.example', name: 'Anna Nowak', address: { country: 'US', postal_code: '03101' } } }))[0].json;
ok(us.post_code === '03101' && us.currency === 'USD' && !us.domestic && !us.eu, 'przygotuj: USD, ZIP z zerem');
const pl = prep(charge({ id: 'ch_pl', currency: 'pln', amount: 17079, amount_captured: 17079, payment_method_details: { type: 'card', card: { country: 'PL' } }, billing_details: { email: 'klient-pl@example.com', name: 'JAN TESTOWY', address: {} } }))[0].json;
ok(pl.domestic === true, 'przygotuj: PLN/karta PL -> krajowy');
const de = prep(charge({ id: 'ch_de', currency: 'eur', billing_details: { email: 'x@praxis.de', name: 'Praxis', address: { country: 'DE' } } }))[0].json;
ok(de.eu === true && !de.domestic, 'przygotuj: DE -> UE');

// UTC / Link
const wrzesien = prep(charge({ id: 'py_m', created: ts('2026-09-29T00:41'), payment_method_details: { type: 'link' } }));
ok(wrzesien.length === 0, 'przygotuj: wrzesień odrzucony przez START (05.10)');
const pazdziernik = run('2-przygotuj.js', [{ json: { statusCode: 200, body: charge({ id: 'py_m', created: ts('2026-10-29T00:41'), payment_method_details: { type: 'link' } }) } }], F)[0].json;
ok(pazdziernik.day === '2026-10-28' && pazdziernik.payment_method === 'card', 'przygotuj: 00:41 PL -> sprzedaż dzień wcześniej (UTC); Link -> karta');

// 2b. duplikat + parowanie
const withId = (d, id) => ({ ...d, infakt_client_id: id });
const dupPages = [{ json: { entities: [{ number: '1/10/2026', client_id: 13, currency: 'GBP', gross_price: 3999, sale_date: '2026-10-03' }] } }];
ok(run('2b-duplikat.js', dupPages, { 'Przygotuj dane': { json: withId(bacs, '13') } }).length === 0, 'duplikat: ta sama karta+kwota+waluta+data sprzedaży w inFakt -> stop');
ok(run('2b-duplikat.js', dupPages, { 'Przygotuj dane': { json: withId({ ...bacs, day: '2026-11-03' }, '13') } }).length === 1, 'duplikat: kolejny miesiąc subskrypcji -> dalej');
ok(run('2b-duplikat.js', dupPages, { 'Przygotuj dane': { json: withId(us, '21') } }).length === 1, 'duplikat: brak + sparowany -> dalej');
const unMsg = throws(() => run('2b-duplikat.js', dupPages, { 'Przygotuj dane': { json: us } }), /niesparowany/);
ok(unMsg && /US/.test(unMsg) && !/nowak/i.test(unMsg), 'parowanie: brak infakt_client_id -> alarm (kraj, kwota, bez danych klienta)');
ok(throws(() => run('2b-duplikat.js', dupPages, { 'Przygotuj dane': { json: withId(us, 'abc') } }), /niesparowany/), 'parowanie: śmieciowe ID -> alarm');
const metaId = prep(charge({ id: 'ch_m', customer: { email: 'a@b.c', name: 'A', metadata: { infakt_client_id: ' 42 ' }, address: { country: 'GB' } } }))[0].json;
ok(metaId.infakt_client_id === '42', 'przygotuj: infakt_client_id z metadata klienta Stripe');

// 3. faktura (wejście = karta klienta z inFakt)
const card = (country, status = 200) => [{ json: { statusCode: status, body: { id: 13, company_name: 'X Ltd', country } } }];
const P = d => ({ 'Przygotuj dane': { json: d } });
const invGb = run('3-faktura.js', card('GB'), P(withId(bacs, '13')))[0].json;
ok(invGb.invoice.client_id === 13 && invGb.invoice.services[0].tax_symbol === 'np' && invGb.invoice.sale_type === 'service' && invGb.invoice.vat_exchange_date_kind === 'vat', 'faktura: GB -> karta 13, np, usługa, kurs');
ok(!invGb.invoice.status && !invGb.invoice.paid_date && invGb.send_to_ksef === false && invGb.invoice.services[0].gross_price === 3999 && invGb.invoice.payment_method === 'transfer', 'faktura (SZKICE): szkic, bez KSeF');
ok(!('client_company_name' in invGb.invoice), 'faktura: dane klienta wyłącznie z karty inFakt');
const invProd = run('3-faktura.js', card('GB'), P(withId(bacs, '13')), s => s.replace('const SZKICE = true;', 'const SZKICE = false;'))[0].json;
ok(invProd.invoice.status === 'paid' && invProd.invoice.paid_date === '2026-10-07' && invProd.send_to_ksef === true, 'faktura (pełny automat): opłacona + KSeF, data zapłaty');
const invPl = run('3-faktura.js', card('PL'), P(withId(pl, '11')))[0].json;
ok(invPl.invoice.client_id === 11 && invPl.invoice.services[0].tax_symbol === '23' && !invPl.invoice.sale_type && !invPl.invoice.vat_exchange_date_kind, 'faktura: PL -> 23%');
ok(throws(() => run('3-faktura.js', card('PL'), P(withId(bacs, '11'))), /Kraj sie nie zgadza/), 'faktura: literówka w ID (karta PL, płatność GB) -> alarm');
ok(throws(() => run('3-faktura.js', card('GB', 404), P(withId(bacs, '999'))), /nie istnieje/), 'faktura: ID nieistniejące w inFakt -> alarm');
ok(throws(() => run('3-faktura.js', card('GB', 401), P(withId(bacs, '13'))), /inFakt API 401/), 'faktura: błąd API inFakt -> alarm');
const noCountry = withId({ ...us, country: '' }, '21');
ok(run('3-faktura.js', card('US'), P(noCountry))[0].json.invoice.services[0].tax_symbol === 'np', 'faktura: brak kraju w Stripe -> kraj z karty inFakt');

// 3b. nazwa pozycji
const H = (entities) => ({ 'all:inFakt: ostatnie faktury': [{ json: { entities } }] });
const hist = [
  { number: '7/09/2026', client_id: 13, currency: 'GBP', invoice_date: '2026-09-21', services: [{ name: 'Website care plan', gross_price: 3999 }] },
  { number: '3/08/2026', client_id: 13, currency: 'GBP', invoice_date: '2026-08-24', services: [{ name: 'Stary plan', gross_price: 2999 }] },
  { number: '9/09/2026', client_id: 99, currency: 'GBP', invoice_date: '2026-09-25', services: [{ name: 'Cudzy', gross_price: 3999 }] },
];
const sess = name => ({ 'Stripe: sesja checkout': { json: { statusCode: 200, body: { data: [{ line_items: { data: [{ description: name }] } }] } } } });
const stInv = desc => ({ 'Stripe: faktura Stripe': { json: { statusCode: 200, body: { data: [{ invoice: { lines: { data: desc.map(d => ({ description: d })) } } }] } } } });
const nm = (refs) => run('3-faktura.js', card('GB'), { ...P(withId(bacs, '13')), ...refs })[0].json;
let x = nm({ ...H(hist), ...sess('Website design') });
ok(x.invoice.services[0].name === 'Website care plan' && /7\/09/.test(x.name_source), 'nazwa: ta sama kwota u klienta w inFakt -> moja nazwa (wygrywa nad Stripe)');
x = nm({ ...H([hist[1], hist[2]]), ...sess('Website design – deposit') });
ok(x.invoice.services[0].name === 'Website design – deposit' && x.name_source === 'Stripe', 'nazwa: nowa kwota -> produkt ze Stripe (Payment Link)');
x = nm({ ...H([]), ...stInv(['1 × EyeSite Pro (at $49.98 / month)']) });
ok(x.invoice.services[0].name === 'EyeSite Pro', 'nazwa: nowy klient -> produkt z faktury Stripe (subskrypcja)');
x = nm({ ...H([]), ...stInv(['Remaining time on Plan B after 05 Oct 2026', '1 × Plan B (at £19.99 / month)']) });
ok(x.invoice.services[0].name === 'Plan B', 'nazwa: pomija linie proporcjonalne');
x = nm({ ...H([hist[1]]) });
ok(x.invoice.services[0].name === 'Stary plan' && /inna kwota/.test(x.name_source), 'nazwa: brak w Stripe -> ostatnia faktura klienta');
x = nm({ ...H([]), 'Stripe: sesja checkout': { json: { statusCode: 400, body: {} } } });
ok(x.invoice.services[0].name === 'Subscription' && x.name_source === 'domyslna', 'nazwa: nic nie ma -> Subscription');

// 3c. uwagi (reverse charge) + termin
x = nm({ ...H([]) });
ok(x.invoice.notes === 'Thank you for choosing Bielecki Consulting.\nReverse charge / odwrotne obciążenie.', 'uwagi: nowy klient zagraniczny -> podziękowanie + Reverse charge');
x = nm({ ...H([{ ...hist[0], notes: 'Thank you for choosing Bielecki Consulting.\nReverse charge / odwrotne obciążenie.' }]) });
ok(/Reverse charge \/ odwrotne obciążenie\.$/.test(x.invoice.notes) && (x.invoice.notes.match(/Reverse/g) || []).length === 1, 'uwagi: z ostatniej faktury klienta, bez dublowania');
x = nm({ ...H([{ ...hist[0], notes: 'Thanks!' }]) });
ok(x.invoice.notes === 'Thanks!\nReverse charge / odwrotne obciążenie.', 'uwagi: brak reverse charge w starych uwagach -> dopisane');
const plInv = run('3-faktura.js', card('PL'), { ...P(withId(pl, '11')), ...H([]) })[0].json.invoice;
ok(!/Reverse/.test(plInv.notes), 'uwagi: klient polski -> bez reverse charge');
ok(x.invoice.payment_date === DateTime.now().setZone('Europe/Warsaw').plus({ days: 14 }).toISODate(), 'termin płatności: +14 dni jak na moich fakturach');
ok(!/ch_|py_|Stripe:/.test(x.invoice.notes), 'uwagi: bez ID płatności Stripe na fakturze');

x = nm({ ...H([{ ...hist[0], notes: 'Reverse Charge.' }]) });
ok(x.invoice.notes === 'Reverse charge / odwrotne obciążenie.', 'uwagi: samo „Reverse Charge.” -> pełna linia EN+PL, bez dublowania');
x = nm({ ...H([{ ...hist[0], notes: 'Terms apply.\nreverse charge / odwrotne obciążenie' }]) });
ok(x.invoice.notes === 'Terms apply.\nreverse charge / odwrotne obciążenie', 'uwagi: oba człony już są -> bez zmian');

// 3d. tryb + flaga partii
ok(run('1-filtr.js', [{ json: { body: { type: 'charge.succeeded', data: { object: { id: 'ch_1A' } }, partia: true } } }])[0].json.partia === true, 'filtr: partia:true przechodzi jako flaga');
ok(run('1-filtr.js', hook('charge.succeeded', { id: 'ch_1A' }))[0].json.partia === false, 'filtr: zwykłe zdarzenie -> partia false');
const trybRun = (mode, partia) => run('3b-tryb.js', [{ json: { x: 1 } }], { Filtr: { json: { partia } } }, s => s.replace(/const TRYB = '[a-z]+';/, `const TRYB = '${mode}';`)).length;
ok(trybRun('szkice', false) === 1 && trybRun('sprawdzanie', false) === 0 && trybRun('sprawdzanie', true) === 1, 'tryb: szkice zawsze; sprawdzanie tylko z partii');

// 4. wynik
ok(run('4-wynik.js', [{ json: { processing_code: 201, invoice_uuid: 'u-1' } }], P(bacs))[0].json.uuid === 'u-1', 'wynik: 201 -> uuid');
const wMsg = throws(() => run('4-wynik.js', [{ json: { processing_code: 422, invoice_errors: { client_post_code: ['AB1 2CD zly format'] } } }], P(bacs)), /422/);
ok(wMsg && /client_post_code/.test(wMsg) && !/AB1/.test(wMsg), 'wynik: 422 -> alarm z nazwą pola, bez wartości');

// 5. kontrola duplikatu po wystawieniu
const k1 = { number: '5/10/2026', client_id: 13, currency: 'GBP', gross_price: 3999, sale_date: '2026-10-03' };
ok(run('5-kontrola.js', [{ json: { entities: [k1] } }], P(withId(bacs, '13'))).length === 1, 'kontrola: jedna faktura -> OK');
ok(throws(() => run('5-kontrola.js', [{ json: { entities: [k1, { ...k1, number: '6/10/2026' }] } }], P(withId(bacs, '13'))), /DUPLIKAT/), 'kontrola: dwie faktury -> alarm');

// 6. KSeF
ok(run('6-ksef.js', [{ json: { number: '5/10/2026', ksef_data: { status: 'sent' } } }], P(bacs))[0].json.ksef === 'sent', 'ksef: sent -> OK');
ok(throws(() => run('6-ksef.js', [{ json: { number: '5/10/2026', ksef_data: { status: 'error', status_description: 'zly NIP' } } }], P(bacs)), /KSeF ODRZUCIL/), 'ksef: error -> alarm');
ok(throws(() => run('6-ksef.js', [{ json: { number: '5/10/2026' } }], P(bacs)), /nie ma statusu KSeF/), 'ksef: brak statusu -> alarm');

console.log(fails ? `\n${fails} FAIL` : '\nWSZYSTKO OK');
process.exit(fails ? 1 : 0);
