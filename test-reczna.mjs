// Test logiki ręcznej faktury (bez sieci): LUXON=<ścieżka> node test-reczna.mjs
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { DateTime } = require(process.env.LUXON || 'luxon');
const code = f => fs.readFileSync(new URL('./nodes/' + f, import.meta.url), 'utf8');
const run = (file, input, refs) => new Function('$input', '$', 'DateTime', code(file))(
  { first: () => input[0], all: () => input }, n => ({ first: () => refs[n], all: () => refs['all:' + n] || [refs[n]] }), DateTime);
let fails = 0; const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fails++; };
const thr = (f, re) => { try { f(); return false; } catch (e) { return re.test(e.message); } };

const hist = { entities: [
  { number: '23/09/2026', client_id: 11111111, currency: 'GBP', gross_price: 1999, invoice_date: '2026-09-14', sale_date: '2026-08-25', payment_method: 'card', notes: 'Reverse charge / odwrotne obciążenie.', services: [{ name: 'Website hosting', gross_price: 1999 }] },
] };
const refs = (body, card = { statusCode: 200, body: { id: 11111111, company_name: 'Firma Testowa Ltd', country: 'GB' } }) =>
  ({ 'Webhook reczna': { json: { body } }, 'inFakt: karta': { json: card }, 'all:inFakt: historia': [{ json: hist }] });
const przyklad = { client_id: 11111111, sale_date: '2026-09-25', currency: 'GBP', gross: 1999, payment_method: 'transfer' };

const r = run('r1-szkic.js', [{ json: hist }], refs(przyklad))[0].json;
const inv = r.payload.invoice;
ok(inv.client_id === 11111111 && inv.services[0].name === 'Website hosting' && inv.services[0].tax_symbol === 'np' && inv.services[0].gross_price === 1999, 'Przyklad: karta, nazwa z historii, np, 19,99');
ok(inv.payment_method === 'transfer' && inv.sale_date === '2026-09-25' && inv.invoice_date === DateTime.now().setZone('Europe/Warsaw').toISODate(), 'Przyklad: przelew, sprzedaż 25.09, wystawienie dziś');
ok(inv.notes === 'Reverse charge / odwrotne obciążenie.' && r.payload.send_to_ksef === false && !inv.status, 'Przyklad: uwagi RC, szkic, bez KSeF');
ok(r.token.length >= 20 && /Firma Testowa Ltd/.test(r.summary), 'token + podsumowanie do ntfy');
ok(thr(() => run('r1-szkic.js', [{ json: hist }], refs({ ...przyklad, sale_date: '2026-08-25' })), /juz istnieje 23\/09/), 'duplikat (25.08 już jest) -> stop');
ok(thr(() => run('r1-szkic.js', [{ json: hist }], refs(przyklad, { statusCode: 404, body: {} })), /nie istnieje/), 'zła karta -> stop');
ok(thr(() => run('r1-szkic.js', [{ json: hist }], refs({ ...przyklad, gross: 19.99 })), /grosz/), 'kwota nie w groszach -> stop');
ok(thr(() => run('r1-szkic.js', [{ json: hist }], refs({ ...przyklad, sale_date: '2099-01-01' })), /zla data/), 'data z przyszłości -> stop');

const P = { 'Przygotuj szkic': { json: r } };
ok(run('r2-decyzja.js', [{ json: { query: { decyzja: 'tak', token: r.token } } }], P).length === 1, 'decyzja: Zatwierdź + dobry token -> tworzy');
ok(run('r2-decyzja.js', [{ json: { query: { decyzja: 'tak', token: 'zly' } } }], P).length === 0, 'decyzja: obcy token -> nic');
ok(run('r2-decyzja.js', [{ json: { query: { decyzja: 'nie', token: r.token } } }], P).length === 0, 'decyzja: Odrzuć -> nic');
ok(run('r2-decyzja.js', [{ json: r }], P).length === 0, 'decyzja: wygasło (brak kliknięcia) -> nic');
console.log(fails ? `\n${fails} FAIL` : '\nWSZYSTKO OK'); process.exit(fails ? 1 : 0);
