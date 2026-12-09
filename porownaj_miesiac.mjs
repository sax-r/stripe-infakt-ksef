// TYLKO ODCZYT: które płatności Stripe z danego miesiąca nie mają faktury w inFakt.
// Użycie: node porownaj_miesiac.mjs 2026-09
// Klucze: ~/.secrets/infakt_read_key (api:invoices:read), ~/.secrets/stripe_read_key (Charges+Customers Read)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { warsawDay } from './paruj-lib.mjs';

const MONTH = process.argv[2] || '2026-09';
const TOL = 5;                                   // dni tolerancji daty sprzedaży
const sec = f => fs.readFileSync(path.join(os.homedir(), '.secrets', f), 'utf8').trim();
const STRIPE = sec('stripe_read_key'), INFAKT = sec('infakt_read_key');

async function getJson(url, headers) {
  const r = await fetch(url, { headers });
  if (!r.ok) throw new Error(`${r.status} ${url.split('?')[0]}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}
const stripe = p => getJson('https://api.stripe.com/v1/' + p, { Authorization: 'Bearer ' + STRIPE });
const infakt = p => getJson('https://api.infakt.pl/api/v3/' + p, { 'X-inFakt-ApiKey': INFAKT });
const dayDiff = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;

// płatności z miesiąca (czas Warszawy), z zapasem 2 dni na granice strefy
const [y, m] = MONTH.split('-').map(Number);
const from = Math.floor(Date.UTC(y, m - 1, 1) / 1000) - 2 * 86400;
const to = Math.floor(Date.UTC(y, m, 1) / 1000) + 2 * 86400;
const charges = [];
let after = '';
for (;;) {
  const p = await stripe(`charges?limit=100&created[gte]=${from}&created[lt]=${to}${after ? '&starting_after=' + after : ''}`);
  charges.push(...p.data);
  if (!p.has_more) break;
  after = p.data[p.data.length - 1].id;
}
const inMonth = charges.filter(c => c.paid && c.captured && c.livemode && warsawDay(c.created).startsWith(MONTH));

const customers = {};
for (const cid of new Set(inMonth.map(c => c.customer).filter(Boolean))) customers[cid] = await stripe('customers/' + cid);

// faktury inFakt wystawione od początku poprzedniego miesiąca
const invFrom = new Date(Date.UTC(y, m - 2, 20)).toISOString().slice(0, 10);
const invoices = [];
for (let off = 0; ; off += 100) {
  const p = await infakt(`invoices.json?limit=100&offset=${off}&fields=number,client_id,currency,gross_price,sale_date,invoice_date,status,services(name)&q[invoice_date_gteq]=${invFrom}`);
  invoices.push(...(p.entities || []));
  if ((p.entities || []).length < 100) break;
}
const cards = {};
for (let off = 0; ; off += 100) {
  const p = await infakt(`clients.json?limit=100&offset=${off}&fields=id,company_name,first_name,last_name,country`);
  for (const c of p.entities || []) cards[c.id] = c.company_name || [c.first_name, c.last_name].filter(Boolean).join(' ');
  if ((p.entities || []).length < 100) break;
}

const used = new Set();
const rows = inMonth.sort((a, b) => a.created - b.created).map(c => {
  const cust = customers[c.customer] || {};
  const cardId = Number((cust.metadata || {}).infakt_client_id) || null;
  const day = warsawDay(c.created);
  const cur = c.currency.toUpperCase();
  const amount = c.amount_captured;
  const hit = invoices.find(inv => !used.has(inv.number) && Number(inv.client_id) === cardId &&
    String(inv.currency).toUpperCase() === cur && Number(inv.gross_price) === amount &&
    inv.sale_date && dayDiff(inv.sale_date, day) <= TOL);
  if (hit) used.add(hit.number);
  return {
    data: day, kwota: (amount / 100).toFixed(2) + ' ' + cur, zwrot: c.amount_refunded ? (c.amount_refunded / 100).toFixed(2) : '',
    klient_stripe: String(cust.name || c.billing_details?.name || '').replace(/\s+/g, ' ').trim() || '(bez klienta)',
    karta: cardId ? `${cardId} ${cards[cardId] || '?'}` : 'NIESPAROWANY',
    faktura: hit ? `${hit.number} (${hit.status})` : 'BRAK',
    charge: c.id,
  };
});
fs.writeFileSync(`porownanie-${MONTH}.json`, JSON.stringify(rows, null, 2));

const missing = rows.filter(r => r.faktura === 'BRAK');
console.log(`${MONTH}: płatności ${rows.length} | z fakturą ${rows.length - missing.length} | BRAK faktury ${missing.length}\n`);
console.log('| data | kwota | klient (karta inFakt) | faktura |');
console.log('|---|---|---|---|');
for (const r of rows) console.log(`| ${r.data} | ${r.kwota}${r.zwrot ? ' (zwrot ' + r.zwrot + ')' : ''} | ${r.karta} | ${r.faktura} |`);
