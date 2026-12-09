// Bezpiecznik: świeży odczyt każdej faktury tuż przed zmianą. Dalej idą WYŁĄCZNIE nadal szkice bez numeru KSeF
// (gdybym w międzyczasie wysłał coś ręcznie, nie ruszamy tego). Data wystawienia = dziś (dzień wysyłki),
// termin = też dziś (faktura i tak jest już zapłacona). Zapłatę oznaczamy osobno po KSeF (PUT ignoruje status/paid_date).
const today = DateTime.now().setZone('Europe/Warsaw').toISODate();
return $input.all()
  .map(i => i.json)
  .filter(f => f && f.uuid && f.status === 'draft' && !f.ksef_number && f.sale_date)
  .map(f => ({ json: { uuid: f.uuid, number: f.number,
    body: { invoice: { invoice_date: today, payment_date: today } } } }));
