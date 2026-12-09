// Tryb automatu Stripe:
//  'szkice'      — szkic w inFakt od razu po płatności (stan obecny),
//  'sprawdzanie' — wersja B: przy płatności tylko kontrole i alarmy (niesparowany klient, zwrot, waluta, kraj),
//                  szkic powstaje dopiero z „Partii miesięcznej” (partia: true).
const TRYB = 'sprawdzanie';
if (TRYB === 'sprawdzanie' && !$('Filtr').first().json.partia) return [];
return $input.all();
