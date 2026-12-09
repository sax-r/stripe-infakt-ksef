// Limit faktur kosztowych u księgowej (1. dnia o 9:00, za poprzedni miesiąc). Tylko odczyt.
// Gdy dokumentów > LIMIT: lista tych, które opłaca się odrzucić/usunąć w inFakt, zanim dam znać księgowej.
// Liczenie jak księgowa (sprawdzone na X/2026 = 24): kind cost + document_scan (też odrzucone), bez dowodów
// wewnętrznych (różnice kursowe) i Funduszu Pracy.
// Wejście: $input = tabele NBP A (zakres dat), $('inFakt: koszty') = strony listy kosztów.

// ── stałe do zmiany ──
const LIMIT = 20;            // faktur kosztowych w cenie
const OPLATA_NETTO = 5;      // zł netto za każdą kolejną (VAT od opłaty odliczasz)
const PIT = 0.12;            // 0.32 po przekroczeniu progu
const ZDROWOTNA = 0.09;
// ─────────────────────
const ULGA = PIT + ZDROWOTNA;                       // ile wraca z każdej złotówki kosztu
const KOSZT = OPLATA_NETTO * (1 - ULGA);            // realny koszt dodatkowej faktury (~3,95 zł)
const zl = v => v.toFixed(2).replace('.', ',');

const today = DateTime.now().setZone('Europe/Warsaw');
const mies = today.minus({ months: 1 });
const od = mies.startOf('month').toISODate(), doo = mies.endOf('month').toISODate();
const etykieta = mies.toFormat('MM/yyyy');

// kursy NBP: [{ effectiveDate, rates: [{ code, mid }] }] — HTTP node może je rozbić na itemy
const tabele = $input.all().flatMap(i => Array.isArray(i.json) ? i.json : (i.json.rates ? [i.json] : []))
  .filter(t => t.effectiveDate).sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate));
const kurs = (waluta, data) => {
  if (waluta === 'PLN') return { mid: 1 };
  const t = tabele.filter(t => t.effectiveDate < data).pop();   // dzień roboczy PRZED datą faktury
  const r = t && (t.rates || []).find(r => r.code === waluta);
  return r ? { mid: r.mid, data: t.effectiveDate } : null;
};

const wszystkie = $('inFakt: koszty').all().flatMap(i => Array.isArray(i.json.entities) ? i.json.entities : []);
const sym = c => (c.statuses || []).map(s => (s && typeof s === 'object') ? s.symbol : s);
const docs = wszystkie.filter(c => ['cost', 'document_scan'].includes(c.kind) && c.issue_date >= od && c.issue_date <= doo);
const odrzucone = docs.filter(c => sym(c).includes('cost_rejected'));
const aktywne = docs.filter(c => !sym(c).includes('cost_rejected'));
const ile = docs.length;
const nadwyzka = Math.max(0, ile - LIMIT);

// duplikaty: ten sam sprzedawca + kwota + waluta (albo flaga inFakt „duplicated”) — odrzucenie = pełne 3,95 zł
const klucz = c => [c.seller_tax_code || (c.seller_name || '').toLowerCase(), c.gross_price, c.currency].join('|');
const grupy = {};
for (const c of aktywne) (grupy[klucz(c)] ??= []).push(c);
const duplikaty = new Set();
for (const g of Object.values(grupy)) if (g.length > 1) g.slice(1).forEach(c => duplikaty.add(c));
for (const c of aktywne) if (c.duplicated) duplikaty.add(c);

const nazwa = c => (c.seller_name || c.number || 'plik').replace(/"/g, '').slice(0, 40);
const kandydaci = [];
const bezKursu = [];
for (const c of aktywne) {
  const netto = (c.net_price || 0) / 100, vat = (c.tax_price || 0) / 100, waluta = c.currency || 'PLN';
  if (duplikaty.has(c)) {
    kandydaci.push({ zysk: KOSZT, txt: `${c.issue_date} ${nazwa(c)} ${zl((c.gross_price || 0) / 100)} ${waluta} brutto: chyba DUPLIKAT, usun (oszczedzasz ${zl(KOSZT)} zl)` });
    continue;
  }
  if (netto <= 0) continue;                         // korekty zostają
  const k = kurs(waluta, c.issue_date);
  if (!k) { bezKursu.push(`${c.issue_date} ${nazwa(c)} ${waluta}`); continue; }
  const nettoPln = netto * k.mid, vatPln = vat * k.mid;
  const oszcz = nettoPln * ULGA + vatPln;
  if (oszcz >= KOSZT) continue;
  const ile_w = waluta === 'PLN' ? `${zl(netto)} zl` : `${zl(netto)} ${waluta} (${zl(nettoPln)} zl)`;
  kandydaci.push({ zysk: KOSZT - oszcz,
    txt: `${c.issue_date} ${nazwa(c)} ${ile_w} netto: zyskasz ${zl(oszcz)} zl, zaplacisz ${zl(KOSZT)} zl, wiec usun` });
}
kandydaci.sort((a, b) => b.zysk - a.zysk);
const wybrane = kandydaci.slice(0, nadwyzka);
const razem = wybrane.reduce((s, k) => s + k.zysk, 0);

const lines = [`Koszty ${etykieta}: ${ile} dok. (limit ${LIMIT}` + (nadwyzka ? `, nadwyzka ${nadwyzka} = ${zl(nadwyzka * OPLATA_NETTO)} zl netto)` : ', OK)') +
  (odrzucone.length ? `, w tym odrzucone: ${odrzucone.length}` : '') + '.'];
if (nadwyzka) {
  if (wybrane.length) {
    lines.push('', 'Do usuniecia w inFakt:', ...wybrane.map(k => '- ' + k.txt),
      '', `Razem zostaje Ci ~${zl(razem)} zl. Usun, ZANIM dasz znac ksiegowej.`);
  } else lines.push('', 'Nic nie oplaca sie usuwac - kazda faktura daje wiecej niz kosztuje.');
  if (odrzucone.length) lines.push('Uwaga: w X/2026 ksiegowa liczyla tez odrzucone pliki - pewniej usunac niz odrzucic.');
}
if (bezKursu.length) lines.push('', 'Brak kursu NBP (sprawdz recznie): ' + bezKursu.join('; '));

return [{ json: { message: lines.join('\n'), count: ile, nadwyzka, priority: wybrane.length ? 4 : 2,
  title: nadwyzka ? `Koszty ${etykieta}: ${ile}/${LIMIT} - przekroczony limit` : `Koszty ${etykieta}: ${ile}/${LIMIT}` } }];
