// Kontrola po wystawieniu: czy nie powstały dwie faktury dla tej samej płatności
// (ta sama karta klienta, kwota, waluta, data sprzedaży — np. dwa równoległe zgłoszenia Stripe). Jeśli tak — alarm.
const d = $('Przygotuj dane').first().json;
const invoices = $input.all().flatMap(i => Array.isArray(i.json.entities) ? i.json.entities : []);
const same = invoices.filter(inv =>
  Number(inv.client_id) === Number(d.infakt_client_id) &&
  inv.currency === d.currency &&
  Number(inv.gross_price) === d.amount &&
  inv.sale_date === d.day);

if (same.length > 1) {
  throw new Error('DUPLIKAT: ' + same.length + ' faktury dla platnosci ' + d.charge_id + ' (' +
    same.map(i => i.number || 'szkic').join(', ') + '). Usun nadmiarowa w inFakt.');
}

return [{ json: { ok: true } }];
