// Status KSeF ~2 min po wystawieniu (tylko produkcja). error -> alarm; sent/success -> OK.
const inv = $input.first().json;
const k = inv.ksef_data || {};
const d = $('Przygotuj dane').first().json;

if (k.status === 'error') {
  throw new Error('KSeF ODRZUCIL fakture ' + (inv.number || '?') + ' (platnosc ' + d.charge_id + '): ' +
    String(k.status_description || '').slice(0, 200) + '. Faktura jest w inFakt, popraw i wyslij do KSeF recznie.');
}
if (!k.status) {
  throw new Error('Faktura ' + (inv.number || '?') + ' (platnosc ' + d.charge_id +
    ') nie ma statusu KSeF po 2 min. Sprawdz integracje KSeF w inFakt.');
}

return [{ json: { ksef: k.status } }];
