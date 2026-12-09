// Test „Koszty bez PDF: przypomnienie” (bez sieci): LUXON=<ścieżka do luxon> node koszty/test-bez-pdf.mjs
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { DateTime } = require(process.env.LUXON || 'luxon');
const code = fs.readFileSync(new URL('./nodes/b2-przypomnij.js', import.meta.url), 'utf8');
const run = (msgs, st) => new Function('$input', 'DateTime', '$getWorkflowStaticData', code)(
  { all: () => msgs.map(json => ({ json })) }, DateTime, () => st);
let fails = 0; const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fails++; };

const now = Date.now();
const msg = (id, from, subject) => ({ id, internalDate: String(now - 3600e3),
  payload: { headers: [{ name: 'From', value: from }, { name: 'Subject', value: subject }] } });
const msgs = [
  msg('a', 'Hostinger <team@info.hostinger.com>', 'Payment successful'),
  msg('b', 'Hostinger <team@info.hostinger.com>', 'Your services auto-renew soon'),
  msg('c', 'Hostinger <team@user.hostinger.com>', 'Payment failed - action needed'),
  msg('d', 'WordPress.com <help@wordpress.com>', 'WordPress.com Receipt #121384795'),
  msg('e', 'Stripe <notifications@stripe.com>', 'A new Bielecki Consulting tax invoice is available'),
  msg('f', 'Stripe <notifications@stripe.com>', 'Payment of £14.99 from Jan Kowalski for Bielecki Consulting'),
  msg('g', 'CleanTalk <welcome@cleantalk.org>', '1 296 Spam Attacks Were Blocked for x.com'),
  msg('h', 'Ja <prywatny@example.com>', 'Fwd: Your Elementor receipt #123'),
  msg('i', 'Fake <team@hostinger.com.evil.io>', 'Payment successful'),
  msg('j', 'WP Rocket <messaging@wp-rocket.me>', 'Your WP Rocket renewal (discount inside!)'),
];
const st = {};
const out = run(msgs, st);
const body = out[0]?.json.body || '';
ok(out.length === 1 && /\(4\)/.test(out[0].json.title), `jedno powiadomienie z 4 pozycjami (${out[0]?.json.title})`);
ok(/Hostinger.*Payment successful/.test(body) && /hpanel/.test(body), 'Hostinger: płatność + link do panelu');
ok(/WordPress\.com/.test(body) && /Stripe \(prowizje\)/.test(body) && /Elementor/.test(body), 'WordPress, prowizje Stripe, Elementor z prywatnego Gmaila');
ok(!/soon|failed|Kowalski|Spam|evil|discount/.test(body), 'bez przypomnień o odnowieniu, nieudanych, wpłat klientów, raportów, podróbek, reklam');
ok(run(msgs, st).length === 0, 'drugi przebieg: bez powtórek');
console.log(fails ? `\n${fails} FAIL` : '\nwszystko OK'); process.exit(fails ? 1 : 0);
