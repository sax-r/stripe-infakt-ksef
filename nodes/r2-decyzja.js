// Po kliknięciu w ntfy (albo po 24 h bez odpowiedzi). Szkic powstaje TYLKO przy decyzja=tak
// i zgodnym tokenie z tej samej prośby. Wszystko inne kończy wykonanie bez zmian w inFakt.
const q = ($input.first().json && $input.first().json.query) || {};
const prep = $('Przygotuj szkic').first().json;

if (q.token !== prep.token) return [];          // wygasło (brak kliknięcia) albo obcy link
if (q.decyzja !== 'tak') return [];             // „Odrzuć”
return [{ json: prep.payload }];
