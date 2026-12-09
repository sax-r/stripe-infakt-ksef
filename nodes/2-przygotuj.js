// Świeży odczyt płatności ze Stripe (z klientem i transakcją salda) -> filtr + dane do faktury.
// W komunikatach błędów tylko ID płatności — alarmy idą przez publiczny ntfy.sh, dane klienta
// są w logu wykonania n8n.
const START = '2026-10-05';   // pierwsza data zapłaty (czas Warszawa) objęta automatem
const ONLY_LIVE = true;       // false = przepuszczaj też płatności testowe Stripe
const CURRENCIES = ['PLN', 'GBP', 'USD', 'AUD', 'EUR', 'CAD', 'NZD', 'CHF', 'SEK', 'NOK', 'DKK', 'CZK'];
const EU = ['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV',
  'LT', 'LU', 'MT', 'NL', 'RO', 'SK', 'SI', 'ES', 'SE'];

const r = $input.first().json;                     // pełna odpowiedź HTTP (neverError)
const id = $('Filtr').first().json.charge_id;
if (r.statusCode === 404) return [];               // nieistniejące ID (np. śmieciowe zgłoszenie)
if (r.statusCode !== 200) throw new Error('Stripe API ' + r.statusCode + ' przy odczycie platnosci ' + id);
const ch = r.body;

if (ch.object !== 'charge' || ch.status !== 'succeeded' || ch.paid !== true || ch.captured !== true) return [];
if (ONLY_LIVE && ch.livemode !== true) return [];

// Data zapłaty = wpływ na saldo Stripe (Bacs/ACH/SEPA: dni po zleceniu), karta: to samo co created.
const bt = (ch.balance_transaction && typeof ch.balance_transaction === 'object') ? ch.balance_transaction : null;
const paidTs = (bt && bt.created) || ch.created;
// Bramka startu po dniu wpływu (Warszawa) — Bacs zlecony przed startem, a opłacony po nim, też przejdzie.
if (DateTime.fromSeconds(paidTs, { zone: 'Europe/Warsaw' }).toISODate() < START) return [];
// Data sprzedaży = data płatności tak, jak pokazuje ją Stripe (UTC) — jak na moich fakturach
// (np. Klient E 01.09 00:40 czasu PL -> sprzedaż 31.08).
const day = DateTime.fromSeconds(ch.created, { zone: 'UTC' }).toISODate();

const currency = String(ch.currency || '').toUpperCase();
if (!CURRENCIES.includes(currency)) {
  throw new Error('Waluta ' + currency + ' poza obslugiwana lista (platnosc ' + id + '). Wystaw fakture recznie.');
}
if (ch.amount_refunded > 0) {
  throw new Error('Platnosc ' + id + ' ma zwrot (' + ch.amount_refunded + '). Wystaw fakture/korekte recznie.');
}

const cust = (ch.customer && typeof ch.customer === 'object' && !ch.customer.deleted) ? ch.customer : {};
const bd = ch.billing_details || {};
const pick = (...v) => v.find(x => x !== undefined && x !== null && String(x).trim() !== '');

const addrC = cust.address || {};
const addrB = bd.address || {};
const addr = (addrC.country || addrC.line1 || addrC.postal_code) ? addrC : addrB;

const email = String(pick(cust.email, bd.email, ch.receipt_email) || '').toLowerCase().trim();
const name = String(pick(cust.name, bd.name, email, 'Klient Stripe')).replace(/\s+/g, ' ').trim();

const pmd = ch.payment_method_details || {};
const cardCountry = pmd.card && pmd.card.country;
const country = String(pick(addr.country, cardCountry) || '').toUpperCase();
// Klient zagraniczny = zawsze firma, VAT "np". Krajowy = 23%.
const domestic = country ? country === 'PL' : currency === 'PLN';

const type = pmd.type || '';
const payment_method = (type === 'card' || type === 'link') ? 'card'   // Link = karta zapisana w Stripe
  : type === 'paypal' ? 'paypal'
  : /debit|bank_account/.test(type) ? 'transfer'
  : 'other';

// Parowanie: w Stripe przy kliencie metadata infakt_client_id = ID karty klienta w inFakt (wpisuję ręcznie, raz na klienta).
const infakt_client_id = String(((cust.metadata || {}).infakt_client_id) || '').trim();

return [{ json: {
  charge_id: ch.id,
  infakt_client_id,
  email,
  name,
  country,
  eu: EU.includes(country),
  city: addr.city || '',
  street: [addr.line1, addr.line2].filter(Boolean).join(', '),
  post_code: addr.postal_code || '',
  currency,
  amount: ch.amount_captured,        // jednostki groszowe waluty (pens, centy, grosze)
  domestic,
  payment_method,
  day,                               // data sprzedaży (UTC, jak w Stripe)
  paid_day: DateTime.fromSeconds(paidTs, { zone: 'Europe/Warsaw' }).toISODate(),   // data wpływu (Bacs: później)
  since: DateTime.fromISO(day).minus({ days: 3 }).toISODate(),     // okno kontroli duplikatu po wystawieniu
  history_since: DateTime.fromISO(day).minus({ days: 400 }).toISODate(),  // historia faktur (duplikat + nazwy pozycji)
  payment_intent: typeof ch.payment_intent === 'string' ? ch.payment_intent : ((ch.payment_intent || {}).id || ''),
} }];
