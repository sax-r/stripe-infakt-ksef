// Płatności u dostawców, którzy NIE przysyłają faktury w PDF (trzeba ją pobrać z ich panelu).
// Wejście: wiadomości Gmail (format=metadata, nagłówki From/Subject/Date). Wyjście: jedno powiadomienie ntfy albo nic.
// Pamięta pokazane wiadomości (static data), więc każda płatność przypomina się raz.

// from = wzór adresu nadawcy, subject = temat potwierdzający płatność, panel = gdzie leży faktura.
const DOSTAWCY = [
  { nazwa: 'Hostinger', from: /@([a-z]+\.)?hostinger\.com>?$/i,
    subject: /payment successful|renewal is confirmed|all set to keep growing|we got your payment|thanks for your purchase|order (confirmation|received)/i,
    panel: 'https://hpanel.hostinger.com' },
  { nazwa: 'WordPress.com', from: /@wordpress\.com>?$/i, subject: /receipt/i, panel: 'https://wordpress.com/me/purchases' },
  { nazwa: 'Elementor', from: /@([a-z]+\.)?elementor\.com>?$/i,
    subject: /receipt|invoice|payment (received|successful|confirm)|renewed|renewal (is )?confirmed|order/i, panel: 'https://my.elementor.com' },
  { nazwa: 'CleanTalk', from: /@([a-z]+\.)?cleantalk\.org>?$/i,
    subject: /receipt|invoice|payment (received|successful|confirm)|renewed|renewal (is )?confirmed|order/i, panel: 'https://cleantalk.org/my' },
  { nazwa: 'WP Rocket', from: /@([a-z]+\.)?wp-rocket\.me>?$/i,
    subject: /receipt|invoice|payment (received|successful|confirm)|order confirm/i, panel: 'https://wp-rocket.me/account' },
  { nazwa: 'LinkedIn', from: /@([a-z]+\.)?linkedin\.com>?$/i, subject: /receipt|invoice/i, panel: 'https://www.linkedin.com/mypreferences/d/manage-purchases' },
  { nazwa: 'Stripe (prowizje)', from: /notifications@stripe\.com>?$/i, subject: /tax invoice is available/i,
    panel: 'https://dashboard.stripe.com/settings/documents' },
  // przekierowane z prywatnego Gmaila: dostawca musi być w temacie
  { nazwa: null, from: /prywatny@example.com>?$/i,
    subject: /(hostinger|elementor|cleantalk|wordpress|wp rocket|linkedin).*(receipt|invoice|payment|order|renew)/i, panel: '' },
];
const NIGDY = /failed|soon|reminder|expir|update your|action needed|discount|attacks|unsuccessful|declined/i;

const st = $getWorkflowStaticData('global');
st.pokazane ??= {};
// sprzątanie: pamięć 60 dni
const granica = Date.now() - 60 * 864e5;
for (const [k, t] of Object.entries(st.pokazane)) if (t < granica) delete st.pokazane[k];

const h = (m, n) => (m.payload?.headers || []).find(x => x.name.toLowerCase() === n)?.value || '';
const linie = [];
for (const it of $input.all()) {
  const m = it.json;
  if (!m.id || m.error || st.pokazane[m.id]) continue;
  const from = h(m, 'from').trim();
  const subject = h(m, 'subject');
  if (NIGDY.test(subject)) continue;
  const d = DOSTAWCY.find(x => x.from.test(from) && x.subject.test(subject));
  if (!d) continue;
  const nazwa = d.nazwa || (subject.match(/hostinger|elementor|cleantalk|wordpress|wp rocket|linkedin/i)?.[0] ?? 'Dostawca');
  const dzien = DateTime.fromMillis(Number(m.internalDate)).setZone('Europe/Warsaw').toFormat('dd.MM');
  linie.push(`${nazwa} ${dzien}: „${subject.slice(0, 70)}”${d.panel ? `\nFaktura: ${d.panel}` : ''}`);
  st.pokazane[m.id] = Number(m.internalDate) || Date.now();
}
if (!linie.length) return [];
return [{ json: {
  title: `Faktura do pobrania z panelu (${linie.length})`,
  body: linie.join('\n\n') + '\n\nPobierz PDF i wrzuć do inFakt -> Koszty (za granicą dołóż potwierdzenie z Revoluta).',
} }];
