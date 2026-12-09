// Z listy plików archiwum Gmail→Nextcloud wybiera faktury kosztowe do wgrania do inFakt.
// Nazwa pliku w archiwum: RRRR-MM-DD_domena-nadawcy_temat-slug_oryginalna-nazwa.ext
// Wgrywamy TYLKO dostawców z białej listy (zagraniczni; polskie faktury przychodzą przez KSeF).
// Inne PDF-y wyglądające na faktury trafiają do cotygodniowej listy „do sprawdzenia" (bez wgrywania).

// Od tej daty (data maila). Starsze wgrałem ręcznie, nie ma sensu ich dublować.
const START = '2026-10-06';
const MAX_NA_RAZ = 10;              // bezpiecznik: więcej = coś nie tak, wgrywamy max 10 dziennie
const MAX_BAJTOW = 15 * 1024 * 1024; // limit inFakt

// domain = część z nazwy pliku (kropki → myślniki), dokładne dopasowanie.
// file   = wzór oryginalnej nazwy załącznika; subject = wzór slugu tematu (opcjonalnie).
// Maile ze Stripe'a (OpenRouter, Anthropic, Make…) mają 2 PDF-y: Invoice-… i Receipt-… — bierzemy tylko Invoice.
const OGOLNE = ['gmail-com', 'stripe-com']; // domeny wspólne dla wielu nadawców
const BIALA_LISTA = [
  { domain: ['openrouter-ai'], file: /^Invoice-.*\.pdf$/i },
  { domain: ['hetzner-com'], subject: /invoice/, file: /\.pdf$/i },
  { domain: ['zoom-us'], file: /\.pdf$/i },
  { domain: ['zohocorp-com'], subject: /invoice/, file: /\.pdf$/i },
  { domain: ['anthropic-com', 'mail-anthropic-com'], file: /^Invoice-.*\.pdf$/i },
  // Anthropic i Make (Celonis) przychodzą na prywatny Gmail i są przekierowywane → nadawca gmail-com
  // (albo stripe-com, jeśli przekierowanie zachowa nadawcę ze Stripe'a), więc tylko po temacie
  { domain: OGOLNE, subject: /^(fwd-)?your-receipt-from-(anthropic|celonis)/, file: /^Invoice-.*\.pdf$/i },
  { domain: ['make-com', 'celonis-com'], file: /^Invoice-.*\.pdf$/i },
];
const NIGDY = [/-pl$/, /^bielecki-consulting$/]; // polskie (KSeF) i własne maile
const WYGLADA_NA_FAKTURE = /invoice|receipt|faktur|rachun|billing|payment/i;

const st = $getWorkflowStaticData('global');
st.done ??= {};       // klucz → { date, uuid }
st.reviewed ??= {};   // pliki już pokazane w „do sprawdzenia"
st.week ??= { wgrane: [], potwierdzone: 0, do_sprawdzenia: [] };

const unslug = s => { try { return decodeURIComponent(s); } catch { return s; } };
const out = [];
const nowe_do_sprawdzenia = [];

for (const it of $input.all()) {
  const j = it.json;
  if (j.error || j.type !== 'file' || !j.path) continue;
  // węzeł Nextcloud oddaje href po ucięciu 19 znaków, zakodowany — bierzemy część od folderu archiwum
  const full = unslug(String(j.path));
  const at = full.indexOf('Archiwum-Gmail/');
  if (at < 0) continue;
  const rel = full.slice(at);
  const name = rel.split('/').pop();
  const m = name.match(/^(\d{4}-\d{2}-\d{2})_([a-z0-9-]+)_(.*)$/);
  if (!m) continue;
  const [, date, domain, rest] = m;
  if (date < START) continue;
  if (NIGDY.some(r => r.test(domain))) continue;
  // temat-slug nie zawiera "_" (same [a-z0-9-]); jego brak = sama oryginalna nazwa
  const us = rest.indexOf('_');
  const subject = us > 0 && /^[a-z0-9-]+$/.test(rest.slice(0, us)) ? rest.slice(0, us) : '';
  const orig = subject ? rest.slice(us + 1) : rest;
  // "_2" dodaje archiwum przy kolizji nazw — ten sam plik, ten sam klucz
  const origBase = orig.replace(/_\d+(\.[^.]+)$/, '$1');
  const key = `${domain}|${origBase}`;
  const size = Number(j.contentLength ?? j.size ?? 0);

  const reguly = BIALA_LISTA.filter(r => r.domain.includes(domain));
  const rule = reguly.find(r => r.file.test(origBase) && (!r.subject || r.subject.test(subject)));
  // znany dostawca, inny plik (Receipt, przypomnienie) → pomijamy; gmail-com/stripe-com są ogólne → znany tylko po temacie
  const znany = OGOLNE.includes(domain) ? reguly.some(r => r.subject.test(subject)) : reguly.length > 0;
  if (znany && !rule) continue;
  if (rule) {
    if (st.done[key]) continue;
    if (size > MAX_BAJTOW) { if (!st.reviewed[name]) nowe_do_sprawdzenia.push(`${name} (za duży dla inFakt)`); continue; }
    out.push({ json: {
      key, name, date, domain,
      url: 'https://cloud.example.com/remote.php/dav/files/n8n-archiwum/' + rel.split('/').map(encodeURIComponent).join('/'),
    } });
  } else if (/\.pdf$/i.test(orig) && WYGLADA_NA_FAKTURE.test(subject + ' ' + orig) && !st.reviewed[name]) {
    nowe_do_sprawdzenia.push(name);
  }
}

for (const n of nowe_do_sprawdzenia) {
  st.reviewed[n.replace(/ \(.*\)$/, '')] = 1;
  st.week.do_sprawdzenia.push(`${n.slice(0, 10)} ${n.split('_')[1] || ''}`.trim());
}

// ta sama faktura dwa razy w jednym przebiegu (np. przypomnienie z tym samym PDF-em)
const seen = new Set();
const unique = out.filter(o => !seen.has(o.json.key) && seen.add(o.json.key));
unique.sort((a, b) => a.json.name.localeCompare(b.json.name));

if (unique.length > MAX_NA_RAZ) {
  throw new Error(`${unique.length} faktur do wgrania naraz (limit ${MAX_NA_RAZ}). Sprawdź białą listę / START, nic nie wgrano.`);
}
if (!unique.length) return [{ json: { nic: true } }];
return unique;
