// Etap A: płatności Stripe z poprzednich miesięcy (UTC), które nie mają jeszcze faktury ani szkicu w inFakt.
// Każda pójdzie do workflow Stripe z partia:true (ten sam kod co na żywo: parowanie, nazwa, uwagi, kontrole).
const P = $('Parametry').first().json;
const page = $('Stripe: platnosci').first().json;
if (page.has_more) throw new Error('Partia: ponad 100 platnosci w 90 dniach — dodaj stronicowanie, nic nie wystawiono');
const charges = page.data || [];
const inv = $input.all().flatMap(i => Array.isArray(i.json.entities) ? i.json.entities : []);
const dayUTC = t => new Date(t * 1000).toISOString().slice(0, 10);
const diff = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;

const out = [];
for (const c of charges) {
  if (c.status !== 'succeeded' || !c.paid || !c.captured || !c.livemode || c.amount_refunded) continue;
  const sale = dayUTC(c.created);
  if (sale >= P.firstOfMonth || sale < P.start) continue;
  const cust = (c.customer && typeof c.customer === 'object') ? c.customer : {};
  const cid = Number((cust.metadata || {}).infakt_client_id) || null;
  const cur = String(c.currency).toUpperCase();
  const done = cid && inv.some(x => Number(x.client_id) === cid && x.currency === cur &&
    Number(x.gross_price) === c.amount_captured && x.sale_date && diff(x.sale_date, sale) <= 1);
  if (done) continue;
  out.push({ json: { type: 'charge.succeeded', data: { object: { id: c.id } }, partia: true, _sale: sale } });
}
return out;      // pusta lista = nic nowego (etap B i tak ruszy z drugiej gałęzi)
