// Wynik zadania asynchronicznego inFakt dla ręcznej faktury.
const r = $input.first().json;
if (r.processing_code !== 201 || !r.invoice_uuid) {
  const fields = Object.keys(r.invoice_errors || {}).join(', ') || 'brak szczegolow';
  throw new Error('Reczna faktura: inFakt NIE utworzyl szkicu (kod ' + (r.processing_code || '?') + ', pola: ' + fields + ')');
}
return [{ json: { uuid: r.invoice_uuid } }];
