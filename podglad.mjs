// TYLKO ODCZYT: podgląd, jakie szkice wystawiłby workflow dla podanych płatności (ta sama logika co w n8n,
// kod węzłów z nodes/*.js). Niczego nie tworzy w inFakt.
// Użycie: node podglad.mjs porownanie-2026-09.json   (bierze pozycje z faktura === 'BRAK')
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { DateTime } = require(process.env.LUXON || 'luxon');

const sec = f => fs.readFileSync(path.join(os.homedir(), '.secrets', f), 'utf8').trim();
const STRIPE = sec('stripe_read_key'), INFAKT = sec('infakt_read_key');
const STRIPE_VERSION = '2025-03-31.basil';
const stripe = async p => { const r = await fetch('https://api.stripe.com/v1/' + p, { headers: { Authorization: 'Bearer ' + STRIPE, 'Stripe-Version': STRIPE_VERSION } }); return { statusCode: r.status, body: await r.json() }; };
const infakt = async p => { const r = await fetch('https://api.infakt.pl/api/v3/' + p, { headers: { 'X-inFakt-ApiKey': INFAKT } }); return { statusCode: r.status, body: await r.json() }; };

const code = f => fs.readFileSync(new URL('./nodes/' + f, import.meta.url), 'utf8');
function run(file, inputItems, refs, patch = s => s) {
  const $input = { first: () => inputItems[0], all: () => inputItems };
  const $ = name => ({ first: () => refs[name], all: () => (refs['all:' + name] || (refs[name] ? [refs[name]] : [])) });
  return new Function('$input', '$', 'DateTime', patch(code(file)))($input, $, DateTime);
}
const noStart = s => s.replace(/const START = '[^']+'/, "const START = '2000-01-01'");

const src = JSON.parse(fs.readFileSync(process.argv[2] || 'porownanie-2026-09.json', 'utf8')).filter(r => r.faktura === 'BRAK');

// historia faktur inFakt (400 dni) — jak węzeł "inFakt: ostatnie faktury"
const histPages = [];
const since = DateTime.now().minus({ days: 430 }).toISODate();
for (let off = 0; ; off += 100) {
  const p = await infakt(`invoices.json?limit=100&offset=${off}&fields=number,notes,client_id,currency,invoice_date,sale_date,gross_price,services(name,gross_price)&q[invoice_date_gteq]=${since}`);
  histPages.push({ json: p.body });
  if ((p.body.entities || []).length < 100) break;
}

const out = [];
for (const r of src) {
  const ch = await stripe(`charges/${r.charge}?expand[]=customer&expand[]=balance_transaction`);
  const prep = run('2-przygotuj.js', [{ json: ch }], { Filtr: { json: { charge_id: r.charge } } }, noStart);
  if (!prep.length) { out.push({ ...r, wynik: 'POMINIĘTA przez filtr' }); continue; }
  const d = prep[0].json;
  const P = { 'Przygotuj dane': { json: d } };
  let row = { data_platnosci: r.data, kwota: r.kwota, karta: r.karta };
  try {
    const dup = run('2b-duplikat.js', histPages, P);
    if (!dup.length) { out.push({ ...row, wynik: 'DUPLIKAT — już jest w inFakt' }); continue; }
    const pi = d.payment_intent || 'brak';
    const refs = {
      ...P,
      'Stripe: faktura Stripe': { json: await stripe(`invoice_payments?payment[type]=payment_intent&payment[payment_intent]=${pi}&expand[]=data.invoice`) },
      'Stripe: sesja checkout': { json: await stripe(`checkout/sessions?payment_intent=${pi}&expand[]=data.line_items`) },
      'all:inFakt: ostatnie faktury': histPages,
    };
    const card = await infakt(`clients/${d.infakt_client_id}.json?fields=id,company_name,country,nip`);
    const inv = run('3-faktura.js', [{ json: card }], refs)[0].json;
    const s = inv.invoice.services[0];
    const lines = (((refs['Stripe: sesja checkout'].json.body || {}).data || [])[0]?.line_items?.data || []).length;
    out.push({ ...row,
      pozycja: s.name, nazwa_z: inv.name_source, stawka: s.tax_symbol, sprzedaz: inv.invoice.sale_date,
      wystawienie: inv.invoice.invoice_date, termin: inv.invoice.payment_date, platnosc: inv.invoice.payment_method,
      uwagi: inv.invoice.notes.replace(/\n/g, ' / '), produktow_w_stripe: lines,
      stripe_api: `inv:${refs['Stripe: faktura Stripe'].json.statusCode} cs:${refs['Stripe: sesja checkout'].json.statusCode}`,
      wynik: 'SZKIC' });
  } catch (e) { out.push({ ...row, wynik: 'ALARM: ' + e.message.slice(0, 160) }); }
}
fs.writeFileSync('podglad-wynik.json', JSON.stringify(out, null, 2));
for (const o of out) console.log(JSON.stringify(o));
