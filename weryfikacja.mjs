// TYLKO ODCZYT: tabela kontrolna szkiców — płatność Stripe | szkic inFakt | poprzednia faktura klienta.
// Użycie: node weryfikacja.mjs 2026-10-12   (szkice wystawione od tej daty) -> weryfikacja.html + podsumowanie
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const FROM = process.argv[2] || '2026-10-12';
const sec = f => fs.readFileSync(path.join(os.homedir(), '.secrets', f), 'utf8').trim();
const S = sec('stripe_read_key'), I = sec('infakt_read_key');
const stripe = async p => (await fetch('https://api.stripe.com/v1/' + p, { headers: { Authorization: 'Bearer ' + S } })).json();
const infakt = async p => (await fetch('https://api.infakt.pl/api/v3/' + p, { headers: { 'X-inFakt-ApiKey': I } })).json();
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const PM = { card: 'Karta', transfer: 'Przelew', other: 'Inny', paypal: 'PayPal', cash: 'Gotówka' };

const all = [];
for (let off = 0; ; off += 100) {
  const p = await infakt(`invoices.json?limit=100&offset=${off}&fields=number,uuid,status,client_id,client_company_name,sale_date,invoice_date,payment_method,currency,gross_price,notes,services(name,gross_price,tax_symbol)&q[invoice_date_gteq]=2025-09-01`);
  all.push(...(p.entities || []));
  if ((p.entities || []).length < 100) break;
}
const drafts = all.filter(x => x.invoice_date >= FROM && x.status === 'draft')
  .sort((a, b) => parseInt(a.number) - parseInt(b.number));

// płatności Stripe z okresu szkiców (sprzedaż wrzesień–październik)
const charges = [];
let after = '';
const since = Math.floor(Date.parse('2026-08-25T00:00:00Z') / 1000);
for (;;) {
  const p = await stripe(`charges?limit=100&created[gte]=${since}&expand[]=data.customer${after ? '&starting_after=' + after : ''}`);
  charges.push(...p.data.filter(c => c.paid && c.livemode));
  if (!p.has_more) break;
  after = p.data[p.data.length - 1].id;
}
const utcDay = t => new Date(t * 1000).toISOString().slice(0, 10);

const rows = drafts.map(d => {
  const ch = charges.find(c => Number(c.customer?.metadata?.infakt_client_id) === Number(d.client_id) &&
    c.amount_captured === Number(d.gross_price) && c.currency.toUpperCase() === d.currency && utcDay(c.created) === d.sale_date);
  const prev = all.filter(x => Number(x.client_id) === Number(d.client_id) && x.status !== 'draft' && x.number !== d.number)
    .sort((a, b) => b.invoice_date.localeCompare(a.invoice_date))[0];
  const name = d.services.map(s => s.name).join(' + ');
  const prevName = prev ? prev.services.map(s => s.name).join(' + ') : '';
  const flags = [];
  if (!ch) flags.push('brak płatności w Stripe!');
  if (prev && prevName !== name) flags.push('inna nazwa niż ostatnio');
  if (prev && prev.payment_method !== d.payment_method) flags.push(`płatność: ostatnio ${PM[prev.payment_method] || prev.payment_method}`);
  if (prev && (prev.notes || '').trim() !== (d.notes || '').trim()) flags.push('inne uwagi niż ostatnio');
  if (d.services[0].tax_symbol === 'np' && !(/reverse charge/i.test(d.notes) && /odwrotne obci/i.test(d.notes))) flags.push('BRAK reverse charge');
  return { d, ch, prev, name, prevName, flags };
});

const td = s => `<td>${s}</td>`;
const html = `<!doctype html><meta charset="utf-8"><title>Kontrola szkiców</title>
<style>body{font:13px system-ui;margin:16px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:4px 6px;vertical-align:top}
th{background:#f3f3f3;text-align:left}.ok{color:#1a7f37}.warn{background:#fff4e5}small{color:#666}</style>
<h2>Szkice od ${FROM}: ${rows.length} (z uwagami: ${rows.filter(r => r.flags.length).length})</h2>
<table><tr><th>Szkic</th><th>Płatność w Stripe</th><th>Klient (karta inFakt)</th><th>Pozycja / kwota / stawka</th><th>Daty</th><th>Płatność</th><th>Uwagi na fakturze</th><th>Poprzednia faktura</th><th>Do sprawdzenia</th></tr>
${rows.map(({ d, ch, prev, name, prevName, flags }) => `<tr class="${flags.length ? 'warn' : ''}">
${td(`<b>${esc(d.number)}</b>`)}
${td(ch ? `${utcDay(ch.created)}<br>${(ch.amount_captured / 100).toFixed(2)} ${ch.currency.toUpperCase()}<br><small>${esc(ch.customer?.name || '')}<br>${esc(ch.description || '')}</small>` : '—')}
${td(esc(d.client_company_name))}
${td(`${esc(name)}<br><b>${(d.gross_price / 100).toFixed(2)} ${d.currency}</b> · ${esc(d.services[0].tax_symbol)}`)}
${td(`sprz. ${d.sale_date}<br>wyst. ${d.invoice_date}`)}
${td(PM[d.payment_method] || d.payment_method)}
${td(esc(d.notes).replace(/\n/g, '<br>'))}
${td(prev ? `${esc(prev.number)}<br><small>${esc(prevName)}<br>${PM[prev.payment_method] || prev.payment_method}</small>` : '<small>brak</small>')}
${td(flags.length ? esc(flags.join('; ')) : '<span class="ok">OK</span>')}</tr>`).join('')}
</table>`;
fs.writeFileSync('weryfikacja.html', html);
console.log(`Szkiców: ${rows.length}, z uwagami: ${rows.filter(r => r.flags.length).length}`);
for (const r of rows) if (r.flags.length) console.log(`${r.d.number} | ${r.d.client_company_name} | ${r.flags.join('; ')}`);
