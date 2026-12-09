// Tylko produkcja (send_to_ksef): po 2 min sprawdzamy status KSeF. Szkice kończą tutaj.
if (!$('Zbuduj fakture').first().json.send_to_ksef) return [];
return [{ json: { uuid: $('Wynik').first().json.uuid } }];
