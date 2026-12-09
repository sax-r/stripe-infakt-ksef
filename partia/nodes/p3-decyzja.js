// Po kliknięciu w ntfy. Wysyłka TYLKO przy decyzja=tak i zgodnym tokenie.
// LIMIT: pierwsza partia = 1 faktura (sprawdzić numer KSeF), potem null = wszystkie.
const LIMIT = null;   // 11.11: pierwsza (10/11) przeszła KSeF, więc limit zdjęty
const q = ($input.first().json && $input.first().json.query) || {};
const prep = $('Szkice do wysylki').first().json;
if (q.token !== prep.token || q.decyzja !== 'tak') return [];
const list = LIMIT ? prep.drafts.slice(0, LIMIT) : prep.drafts;
return list.map(d => ({ json: { uuid: d.uuid, number: d.number } }));
