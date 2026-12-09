// Etap B: szkice w inFakt ze sprzedażą w poprzednich miesiącach -> prośba o zatwierdzenie wysyłki do KSeF.
// Bez nazw klientów w ntfy (publiczny serwer) — numer szkicu, data sprzedaży, kwota.
const P = $('Parametry').first().json;
const drafts = $input.all().flatMap(i => Array.isArray(i.json.entities) ? i.json.entities : [])
  .filter(d => d.status === 'draft' && d.uuid && d.sale_date && d.sale_date < P.firstOfMonth)
  .sort((a, b) => a.sale_date.localeCompare(b.sale_date) || String(a.number).localeCompare(String(b.number)));
if (!drafts.length) return [];

const sums = {};
for (const d of drafts) sums[d.currency] = (sums[d.currency] || 0) + Number(d.gross_price);
const lines = drafts.map(d => `${d.number || 'szkic'} · sprz. ${d.sale_date} · ${(d.gross_price / 100).toFixed(2)} ${d.currency}`);
const late = P.day >= 12;
const summary = [
  `Szkice do wyslania do KSeF: ${drafts.length}${late ? ` — TERMIN 15. (dzis ${P.day}.)` : ''}`,
  'Suma: ' + Object.entries(sums).map(([c, v]) => (v / 100).toFixed(2) + ' ' + c).join(' + '),
  ...lines.slice(0, 40),
  lines.length > 40 ? `... i jeszcze ${lines.length - 40}` : '',
  'Przejrzyj szkice w inFakt (poprawki / usuniecie = wykluczenie).',
  'Po "Wyslij": data wystawienia = dzis, KSeF, potem oplacona z data platnosci.',
].filter(Boolean).join('\n');
const token = Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 12)).join('');
return [{ json: { token, summary, priority: late ? 5 : 4, count: drafts.length,
  drafts: drafts.map(d => ({ uuid: d.uuid, number: d.number, sale_date: d.sale_date })) } }];
