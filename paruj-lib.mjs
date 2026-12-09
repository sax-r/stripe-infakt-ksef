// Logika parowania klientów Stripe z kartami inFakt (czysta logika, bez sieci).
//
// Główny dowód: moje faktury w inFakt. Dla każdej płatności Stripe szukamy faktur z tą samą kwotą
// i walutą, z datą sprzedaży ±TOL_DAYS od dnia płatności. Klient Stripe -> karta, na którą wskazują
// WSZYSTKIE jego dopasowane płatności (część wspólna kandydatów). Zapas: kraj, kod pocztowy, domena, nazwisko.

export const TOL_DAYS = 3;
const DAY = 86400000;

export const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/ł/g, 'l').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const pc = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const FREE = /^(gmail|googlemail|outlook|hotmail|yahoo|icloud|me|aol|live|msn|proton|protonmail|wp|vp|o2|onet|interia)\./;
export const cardName = c => c ? (c.company_name || [c.first_name, c.last_name].filter(Boolean).join(' ')) : '';

// dzień płatności w czasie Warszawy (YYYY-MM-DD)
export function warsawDay(unix) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(new Date(unix * 1000));
}
const dayDiff = (a, b) => Math.abs(Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / DAY;

// Zapasowa ocena po danych (gdy brak historii albo remis).
export function nameScore(cust, card) {
  const a = cust.address || {};
  const country = String(a.country || '').toUpperCase();
  const cc = String(card.country || '').toUpperCase();
  if (country && cc && country !== cc) return { s: -1, why: 'inny kraj' };
  let s = 0; const why = [];
  const email = String(cust.email || '').toLowerCase();
  if (email && email === String(card.email || '').toLowerCase()) { s += 6; why.push('email'); }
  if (a.postal_code && pc(a.postal_code) === pc(card.postal_code)) { s += 5; why.push('kod'); }
  const hay = norm([card.company_name, card.first_name, card.last_name, card.web_site, card.email].join(' '));
  const domain = email.split('@')[1] || '';
  if (domain && !FREE.test(domain)) {
    const root = norm(domain.split('.')[0]).replace(/ /g, '');
    if (root.length >= 4 && hay.replace(/ /g, '').includes(root)) { s += 4; why.push('domena'); }
  }
  const tokens = norm(cust.name).split(' ').filter(t => t.length >= 3 && !['mrs', 'lmft', 'phd'].includes(t));
  const hit = tokens.filter(t => hay.split(' ').includes(t));
  if (hit.length) { s += 2 + hit.length; why.push('nazwa:' + hit.join('+')); }
  if (a.city && norm(a.city) === norm(card.city)) { s += 1; why.push('miasto'); }
  return { s, why: why.join(', ') };
}

/**
 * @param charges  [{ customer, amount, currency (lower/upper), created (unix) }]  — tylko udane, live
 * @param invoices [{ number, client_id, currency, gross_price, sale_date }]      — faktury inFakt
 * @param cards    [{ id, company_name, country, ... }]                            — karty klientów inFakt
 * @param customers{ [cus_id]: { name, email, address, metadata } }
 */
export function pair({ charges, invoices, cards, customers }) {
  const cardById = new Map(cards.map(c => [Number(c.id), c]));
  const byCustomer = new Map();
  for (const ch of charges) {
    if (!byCustomer.has(ch.customer)) byCustomer.set(ch.customer, []);
    byCustomer.get(ch.customer).push(ch);
  }

  const rows = [];
  for (const [cid, list] of byCustomer) {
    const cust = customers[cid] || {};
    // kandydaci per płatność
    const perPayment = list.map(ch => {
      const day = warsawDay(ch.created);
      const cur = String(ch.currency).toUpperCase();
      const hits = invoices.filter(inv => String(inv.currency).toUpperCase() === cur &&
        Number(inv.gross_price) === Number(ch.amount) && inv.sale_date && dayDiff(inv.sale_date, day) <= TOL_DAYS);
      return { day, amount: ch.amount, cur, hits, ids: new Set(hits.map(h => Number(h.client_id))) };
    });
    const matched = perPayment.filter(p => p.ids.size);
    let inter = null;
    for (const p of matched) inter = inter ? new Set([...inter].filter(x => p.ids.has(x))) : new Set(p.ids);
    const interIds = inter ? [...inter].filter(id => cardById.has(id)) : [];

    let chosen = null, pewnosc = 'BRAK', dlaczego = '', alternatywa = '';
    const evidence = (id) => matched.filter(p => p.ids.has(id))
      .map(p => (p.hits.find(h => Number(h.client_id) === id) || {}).number).filter(Boolean);

    if (interIds.length === 1) {
      chosen = interIds[0];
      const ev = evidence(chosen);
      const unique = matched.some(p => p.ids.size === 1);
      pewnosc = (matched.length >= 2 || unique) ? 'PEWNE' : 'DO SPRAWDZENIA';
      dlaczego = `faktury ${matched.length}/${list.length} płatności: ${ev.slice(0, 4).join(', ')}`;
    } else if (interIds.length > 1) {
      // remis w historii (np. kilku klientów po 14,99) -> rozstrzyga nazwa/kraj/kod
      const ranked = interIds.map(id => ({ id, ...nameScore(cust, cardById.get(id)) })).sort((x, y) => y.s - x.s);
      chosen = ranked[0].id;
      const clear = ranked[0].s > 0 && (ranked.length < 2 || ranked[0].s - ranked[1].s >= 2);
      pewnosc = clear ? 'PEWNE' : 'DO SPRAWDZENIA';
      dlaczego = `historia: ${interIds.length} karty pasują, rozstrzyga ${ranked[0].why || 'nic'}`;
      alternatywa = ranked.slice(1, 3).map(r => `${r.id} ${cardName(cardById.get(r.id))}`).join('; ');
    } else if (matched.length) {
      // sprzeczność: płatności wskazują różne karty
      const votes = new Map();
      for (const p of matched) for (const id of p.ids) votes.set(id, (votes.get(id) || 0) + 1);
      const top = [...votes].sort((a, b) => b[1] - a[1]);
      chosen = top[0][0];
      pewnosc = 'DO SPRAWDZENIA';
      dlaczego = `sprzeczne: ${top.slice(0, 3).map(([id, n]) => `${id}×${n}`).join(', ')} (z ${matched.length} dopasowanych)`;
      alternatywa = top.slice(1, 3).map(([id]) => `${id} ${cardName(cardById.get(id))}`).join('; ');
    } else {
      // brak historii — tylko dane klienta
      const ranked = cards.map(card => ({ id: Number(card.id), ...nameScore(cust, card) })).filter(x => x.s > 0)
        .sort((x, y) => y.s - x.s);
      if (ranked[0]) {
        chosen = ranked[0].id;
        pewnosc = 'DO SPRAWDZENIA';                 // bez faktur nigdy nie "PEWNE"
        dlaczego = 'brak faktur w historii; ' + ranked[0].why;
        alternatywa = ranked.slice(1, 3).map(r => `${r.id} ${cardName(cardById.get(r.id))}`).join('; ');
      }
    }

    const card = chosen != null ? cardById.get(chosen) : null;
    rows.push({
      stripe_customer: cid,
      stripe_nazwa: String(cust.name || '').replace(/\s+/g, ' ').trim(),
      stripe_email: cust.email || '',
      stripe_kraj: (cust.address || {}).country || '',
      platnosci: list.length,
      obecne_infakt_client_id: (cust.metadata || {}).infakt_client_id || '',
      infakt_client_id: card ? Number(card.id) : null,
      infakt_nazwa: cardName(card),
      infakt_kraj: card ? card.country : '',
      dlaczego, alternatywa, pewnosc,
      zatwierdzone: false,
    });
  }
  const order = ['BRAK', 'DO SPRAWDZENIA', 'PEWNE'];
  return rows.sort((a, b) => order.indexOf(a.pewnosc) - order.indexOf(b.pewnosc));
}
