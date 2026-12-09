// Po KSeF: jako opłacone oznaczamy TYLKO faktury z numerem KSeF, jeszcze nieopłacone (odrzucone i „w toku” — nie).
// Data zapłaty = data sprzedaży = dzień płatności w Stripe / wpływu przelewu.
// Pusty wynik = jeden pusty element (alwaysOutputData), IF puszcza go prosto do podsumowania.
return $input.all()
  .map(i => i.json)
  .filter(f => f && f.uuid && f.ksef_number && f.status !== 'paid' && f.sale_date)
  .map(f => ({ json: { uuid: f.uuid, number: f.number, paid_date: f.sale_date } }));
