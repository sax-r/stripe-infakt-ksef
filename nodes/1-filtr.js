// Webhook ze Stripe traktujemy tylko jako sygnał "sprawdź płatność X". Nic z jego treści nie trafia
// na fakturę — dane bierzemy ze świeżego odczytu ze Stripe (klucz tylko do odczytu), więc
// podrobione zgłoszenie nie wystawi faktury.
const body = $input.first().json.body || {};
const obj = (body.data && body.data.object) || {};
const chargeId = String(obj.id || '');

if (body.type !== 'charge.succeeded' || !/^(ch|py)_[A-Za-z0-9]+$/.test(chargeId)) return [];

// partia: true = wywołanie z „Partii miesięcznej” (tworzy szkic także w trybie „sprawdzanie”).
// Podrobienie tej flagi da najwyżej szkic dla prawdziwej, opłaconej płatności — dane i tak ze Stripe API.
return [{ json: { charge_id: chargeId, partia: body.partia === true } }];
