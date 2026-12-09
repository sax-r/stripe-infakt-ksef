// Przypomnienie: zagraniczne koszty z ostatnich 60 dni, do których trzeba dosłać potwierdzenie zapłaty (Revolut)
// albo które księgowa oznaczyła „Do wyjaśnienia”. Tylko odczyt kosztów z inFakt; nic nie zmienia.
const today = DateTime.now().setZone('Europe/Warsaw');
const since = today.minus({ days: 60 }).toISODate();
const costs = $input.all().flatMap(i => Array.isArray(i.json.entities) ? i.json.entities : []);
const sym = c => (c.statuses || []).map(s => (s && typeof s === 'object') ? s.symbol : s);

const need = costs.filter(c => c.issue_date && c.issue_date >= since && ['cost', 'document_scan'].includes(c.kind))
  .map(c => ({ c, st: sym(c) }))
  .filter(({ c, st }) => st.includes('to_clarify') ||
    (c.currency && c.currency !== 'PLN' && !st.includes('paid') && !st.includes('payment_not_applicable')))
  .sort((a, b) => a.c.issue_date.localeCompare(b.c.issue_date));
// Do 1.01.2027 włącznie (faktury za grudzień): przypomnienie o zdjęciach faktur za paliwo z telefonu.
// Od 2027 stacje mają wysyłać faktury do KSeF.
const paliwo = today.toISODate() <= '2027-01-01'
  ? 'Sprawdz w telefonie zdjecia faktur za paliwo z poprzedniego miesiaca i wrzuc je do inFakt.' : '';
if (!need.length) return paliwo ? [{ json: { message: paliwo, count: 0 } }] : [];

const lines = need.map(({ c, st }) => `${c.issue_date} · ${c.seller_name || c.number || 'plik ' + (c.uuid || '').slice(0, 6)} · ` +
  `${c.gross_price != null ? (c.gross_price / 100).toFixed(2) : '?'} ${c.currency || ''}` +
  (st.includes('to_clarify') ? ' · DO WYJASNIENIA' : ' · brak potwierdzenia zaplaty'));
const message = [`Koszty do uzupelnienia: ${need.length}`, ...lines.slice(0, 40),
  lines.length > 40 ? `... i jeszcze ${lines.length - 40}` : '',
  'Dolacz potwierdzenia z Revoluta w inFakt (Koszty).', paliwo && '\n' + paliwo].filter(Boolean).join('\n');
return [{ json: { message, count: need.length } }];
