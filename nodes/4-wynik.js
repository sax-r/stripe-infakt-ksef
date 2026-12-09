// Wynik zadania asynchronicznego inFakt: 201 = faktura jest, wszystko inne = błąd (alarm).
// Do alarmu tylko kod i nazwy pól z błędami (bez wartości — mogą zawierać dane klienta).
const r = $input.first().json;
const d = $('Przygotuj dane').first().json;

if (r.processing_code !== 201 || !r.invoice_uuid) {
  const fields = Object.keys(r.invoice_errors || {}).join(', ') || 'brak szczegolow';
  throw new Error('inFakt NIE wystawil faktury (kod ' + (r.processing_code || '?') + ', pola: ' + fields +
    ') | platnosc ' + d.charge_id + '. Szczegoly w wykonaniu n8n.');
}

return [{ json: { uuid: r.invoice_uuid } }];
