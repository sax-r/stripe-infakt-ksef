// Parametry przebiegu „Partii miesięcznej” (codziennie 9:00 w dniach 1–15).
const START = '2026-10-05';           // płatności sprzed tej daty obsłużone wcześniej (backfill 12.10)
const PIERWSZA_PARTIA = '2026-11-01'; // wcześniej nic nie robi, partie ruszyły od listopada
const now = DateTime.now().setZone('Europe/Warsaw');
const today = now.toISODate();
if (today < PIERWSZA_PARTIA) return [];
// granica miesiąca w UTC — tak jak data sprzedaży (UTC, jak w Stripe)
const firstOfMonth = DateTime.utc().startOf('month').toISODate();
return [{ json: {
  today,
  day: now.day,
  firstOfMonth,
  start: START,
  since: Math.floor(DateTime.utc().minus({ days: 90 }).toSeconds()),   // okno płatności Stripe (Bacs/ACH później)
  historySince: DateTime.utc().minus({ days: 130 }).toISODate(),
} }];
