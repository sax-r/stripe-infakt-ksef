// 1) Klient musi być sparowany: metadata infakt_client_id przy kliencie w Stripe.
// 2) Ochrona przed duplikatem: faktura (także szkic) dla tej samej karty klienta, z tą samą kwotą,
//    walutą i datą sprzedaży już jest -> kończymy po cichu. Dzięki temu "Resend" w Stripe jest bezpieczny.
//    (ID płatności nie trafia na fakturę — uwagi są jak na moich fakturach.)
const d = $('Przygotuj dane').first().json;

if (!/^\d+$/.test(d.infakt_client_id)) {
  throw new Error('Klient niesparowany: platnosc ' + d.charge_id + ' (kraj ' + (d.country || '?') + ', ' +
    (d.amount / 100).toFixed(2) + ' ' + d.currency + '). W Stripe przy kliencie tej platnosci dodaj metadata ' +
    'infakt_client_id = ID karty w inFakt, potem Resend.');
}

const invoices = $input.all().flatMap(i => Array.isArray(i.json.entities) ? i.json.entities : []);
const exists = invoices.some(inv =>
  Number(inv.client_id) === Number(d.infakt_client_id) &&
  inv.currency === d.currency &&
  Number(inv.gross_price) === d.amount &&
  inv.sale_date === d.day);

if (exists) return [];
return [{ json: d }];
