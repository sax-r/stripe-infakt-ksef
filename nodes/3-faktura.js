// Karta klienta z inFakt (po infakt_client_id ze Stripe) + treść faktury.
// SZKICE = true  -> szkic w inFakt (przeglądam raz w tygodniu, klikam "opłacona" + KSeF).
// SZKICE = false -> pełny automat: faktura od razu opłacona i wysłana do KSeF
//                   (dopiero po ~2 miesiącach szkiców bez ręcznych poprawek).
const SZKICE = true;
const FALLBACK_NAME = 'Subscription';           // tylko gdy nie ma nic lepszego
const THANKS = 'Thank you for choosing Bielecki Consulting.';
const REVERSE_CHARGE = 'Reverse charge / odwrotne obciążenie.';   // obowiązkowo na fakturach zagranicznych (np)
const DAYS_TO_PAY = 14;                                            // termin jak na moich fakturach

const r = $input.first().json;                     // pełna odpowiedź HTTP (neverError)
const d = $('Przygotuj dane').first().json;

if (r.statusCode === 404) {
  throw new Error('infakt_client_id ' + d.infakt_client_id + ' nie istnieje w inFakt (platnosc ' + d.charge_id +
    '). Popraw metadata klienta w Stripe, potem Resend.');
}
if (r.statusCode !== 200) throw new Error('inFakt API ' + r.statusCode + ' przy odczycie karty klienta (platnosc ' + d.charge_id + ')');

const card = r.body || {};
const cardCountry = String(card.country || '').toUpperCase();
// Ochrona przed literówką w ID: kraj karty w inFakt musi zgadzać się z krajem płatności.
if (d.country && cardCountry && d.country !== cardCountry) {
  throw new Error('Kraj sie nie zgadza: karta inFakt ' + d.infakt_client_id + ' = ' + cardCountry + ', platnosc ' +
    d.charge_id + ' = ' + d.country + '. Sprawdz infakt_client_id w Stripe, potem Resend.');
}

const domestic = cardCountry ? cardCountry === 'PL' : d.domestic;   // PL 23%, reszta np

// ── Nazwa pozycji ──────────────────────────────────────────────────────────
// 1) faktura tego klienta w inFakt z tą samą kwotą i walutą -> nazwa, której już użyłem
// 2) produkt ze Stripe (sesja Checkout / Payment Link albo faktura Stripe subskrypcji)
// 3) ostatnia faktura tego klienta w inFakt  4) "Subscription"
const ok200 = (node) => { try { const j = $(node).first().json; return j && j.statusCode === 200 ? j.body : null; } catch (e) { return null; } };
const uniq = a => [...new Set(a.map(x => String(x || '').replace(/\s+/g, ' ').trim()).filter(Boolean))];

function stripeName() {
  const cs = ok200('Stripe: sesja checkout');
  const sess = cs && Array.isArray(cs.data) ? cs.data[0] : null;
  const fromSession = uniq(((sess && sess.line_items && sess.line_items.data) || []).map(l => l.description));
  if (fromSession.length) return fromSession.join(', ');
  const ip = ok200('Stripe: faktura Stripe');
  const pay = ip && Array.isArray(ip.data) ? ip.data[0] : null;
  const inv = pay && pay.invoice && typeof pay.invoice === 'object' ? pay.invoice : null;
  const lines = (inv && inv.lines && inv.lines.data) || [];
  const fromInvoice = uniq(lines
    .map(l => String(l.description || ''))
    .filter(t => t && !/^(remaining|unused) time/i.test(t))
    .map(t => { const m = t.match(/^\s*\d+\s*[×x]\s*(.+?)\s*\(at\s/i); return m ? m[1] : t; }));
  return fromInvoice.join(', ');
}

const history = $('inFakt: ostatnie faktury').all()
  .flatMap(i => Array.isArray(i.json.entities) ? i.json.entities : [])
  .filter(inv => Number(inv.client_id) === Number(d.infakt_client_id) && Array.isArray(inv.services) && inv.services.length === 1)
  .filter(inv => inv.sale_date !== d.day || Number(inv.gross_price) !== d.amount)   // nie z samej siebie
  .sort((a, b) => String(b.invoice_date || '').localeCompare(String(a.invoice_date || '')));
const sameAmount = history.find(inv => inv.currency === d.currency && Number(inv.services[0].gross_price) === d.amount);

let serviceName, nameSource;
const fromStripe = stripeName();
if (sameAmount) { serviceName = sameAmount.services[0].name; nameSource = 'inFakt ' + (sameAmount.number || ''); }
else if (fromStripe) { serviceName = fromStripe; nameSource = 'Stripe'; }
else if (history[0]) { serviceName = history[0].services[0].name; nameSource = 'inFakt ' + (history[0].number || '') + ' (inna kwota)'; }
else { serviceName = FALLBACK_NAME; nameSource = 'domyslna'; }
serviceName = String(serviceName).slice(0, 250);

// ── Uwagi: jak na ostatniej fakturze tego klienta; zagranica zawsze z "Reverse charge" ──
const lastNotes = String((history[0] && history[0].notes) || '').trim();
let notes = lastNotes || (domestic ? '' : THANKS);
// Zawsze oba człony (EN + PL). Stare uwagi z samym „Reverse Charge.” -> usuń je i dopisz pełną linię.
if (!domestic && !(/reverse charge/i.test(notes) && /odwrotne obci/i.test(notes))) {
  notes = notes.replace(/^\s*reverse charge\.?\s*$/im, '').trim();
  notes = (notes ? notes + '\n' : '') + REVERSE_CHARGE;
}

const today = DateTime.now().setZone('Europe/Warsaw').toISODate();
const invoice = {
  client_id: Number(d.infakt_client_id),
  invoice_date: today,
  sale_date: d.day,
  payment_date: DateTime.fromISO(today).plus({ days: DAYS_TO_PAY }).toISODate(),
  payment_method: d.payment_method,
  currency: d.currency,
  notes,
  services: [{
    name: serviceName,
    quantity: 1,
    gross_price: d.amount,                 // inFakt sam wylicza netto i VAT
    tax_symbol: domestic ? '23' : 'np',
  }],
};
if (!SZKICE) {
  invoice.status = 'paid';
  invoice.paid_date = d.paid_day || d.day;
}
if (!domestic) invoice.sale_type = 'service';
if (d.currency !== 'PLN') invoice.vat_exchange_date_kind = 'vat';

return [{ json: { invoice, send_to_ksef: !SZKICE, name_source: nameSource } }];
