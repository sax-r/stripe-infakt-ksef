// Ręczna faktura (spoza Stripe) — przygotowanie szkicu do mojego zatwierdzenia.
// Wejście (POST na webhook): { client_id, sale_date 'RRRR-MM-DD', currency, gross (grosze/pensy/centy),
//   payment_method?: 'transfer'|'card'|..., service_name?: '...', notes?: '...' }
// Brakujące pola uzupełniamy z ostatniej faktury tego klienta w inFakt. Zawsze SZKIC, nigdy KSeF.
const THANKS = 'Thank you for choosing Bielecki Consulting.';
const REVERSE_CHARGE = 'Reverse charge / odwrotne obciążenie.';
const DAYS_TO_PAY = 14;
const CURRENCIES = ['PLN', 'GBP', 'USD', 'AUD', 'EUR', 'CAD', 'NZD', 'CHF', 'SEK', 'NOK', 'DKK', 'CZK'];
const PM = ['transfer', 'card', 'cash', 'paypal', 'other'];

const req = $('Webhook reczna').first().json.body || {};
const card = $('inFakt: karta').first().json;           // pełna odpowiedź HTTP (neverError)
const today = DateTime.now().setZone('Europe/Warsaw').toISODate();

const clientId = Number(req.client_id);
const gross = Number(req.gross);
const currency = String(req.currency || '').toUpperCase();
const saleDate = String(req.sale_date || '');
if (!Number.isInteger(clientId) || clientId <= 0) throw new Error('Reczna faktura: zle client_id');
if (!Number.isInteger(gross) || gross <= 0) throw new Error('Reczna faktura: kwota (gross) w groszach, liczba calkowita > 0');
if (!CURRENCIES.includes(currency)) throw new Error('Reczna faktura: waluta ' + currency + ' poza lista');
if (!/^\d{4}-\d{2}-\d{2}$/.test(saleDate) || saleDate > today ||
    saleDate < DateTime.now().minus({ days: 400 }).toISODate()) throw new Error('Reczna faktura: zla data sprzedazy ' + saleDate);
if (card.statusCode === 404) throw new Error('Reczna faktura: karta klienta ' + clientId + ' nie istnieje w inFakt');
if (card.statusCode !== 200) throw new Error('Reczna faktura: inFakt API ' + card.statusCode + ' przy karcie klienta');

const c = card.body || {};
const domestic = String(c.country || '').toUpperCase() === 'PL';
const history = $('inFakt: historia').all()
  .flatMap(i => Array.isArray(i.json.entities) ? i.json.entities : [])
  .filter(inv => Number(inv.client_id) === clientId)
  .sort((a, b) => String(b.invoice_date || '').localeCompare(String(a.invoice_date || '')));

// duplikat: ta sama karta + waluta + kwota + data sprzedaży
const dup = history.find(inv => inv.currency === currency && Number(inv.gross_price) === gross && inv.sale_date === saleDate);
if (dup) throw new Error('Reczna faktura: juz istnieje ' + (dup.number || 'szkic') + ' (ta sama kwota i data sprzedazy) — nic nie tworze');

const single = history.filter(inv => Array.isArray(inv.services) && inv.services.length === 1);
const sameAmount = single.find(inv => inv.currency === currency && Number(inv.services[0].gross_price) === gross);
const last = history[0];
const serviceName = String(req.service_name || (sameAmount && sameAmount.services[0].name) ||
  (single[0] && single[0].services[0].name) || '').trim().slice(0, 250);
if (!serviceName) throw new Error('Reczna faktura: brak nazwy pozycji (podaj service_name — klient bez historii)');

let notes = String(req.notes != null ? req.notes : ((last && last.notes) || (domestic ? '' : THANKS))).trim();
if (!domestic && !(/reverse charge/i.test(notes) && /odwrotne obci/i.test(notes))) {
  notes = notes.replace(/^\s*reverse charge\.?\s*$/im, '').trim();
  notes = (notes ? notes + '\n' : '') + REVERSE_CHARGE;
}
const payment_method = PM.includes(req.payment_method) ? req.payment_method : ((last && last.payment_method) || 'transfer');

const invoice = {
  client_id: clientId,
  invoice_date: today,
  sale_date: saleDate,
  payment_date: DateTime.fromISO(today).plus({ days: DAYS_TO_PAY }).toISODate(),
  payment_method,
  currency,
  notes,
  services: [{ name: serviceName, quantity: 1, gross_price: gross, tax_symbol: domestic ? '23' : 'np' }],
};
if (!domestic) invoice.sale_type = 'service';
if (currency !== 'PLN') invoice.vat_exchange_date_kind = 'vat';

// jednorazowy token do przycisku zatwierdzenia (sprawdzany po powrocie z oczekiwania)
const token = Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 12)).join('');
const PMN = { transfer: 'przelew', card: 'karta', cash: 'gotowka', paypal: 'PayPal', other: 'inny' };
const summary = [
  `Klient: ${c.company_name || clientId}`,
  `Pozycja: ${serviceName}`,
  `Kwota: ${(gross / 100).toFixed(2)} ${currency} · ${domestic ? '23%' : 'np'}`,
  `Sprzedaz: ${saleDate} · wystawienie: ${today} · ${PMN[payment_method] || payment_method}`,
  `Uwagi: ${notes.replace(/\n/g, ' / ')}`,
  'Powstanie SZKIC (bez KSeF). Waznosc prosby: 24 h.',
].join('\n');

return [{ json: { payload: { invoice, send_to_ksef: false }, token, summary } }];
