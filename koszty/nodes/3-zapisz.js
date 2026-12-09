// Zapisuje wgrane pliki (static data = ochrona przed duplikatem), zbiera błędy i buduje powiadomienie.
// Wejście: wyniki „inFakt: potwierdź" (1:1 z „Wybierz faktury") albo { nic: true }.
// Wyjście: 0 itemów (brak powiadomienia) albo 1 item { title, body, priority, tags } dla ntfy.
const st = $getWorkflowStaticData('global');
st.done ??= {};
st.week ??= { wgrane: [], potwierdzone: 0, do_sprawdzenia: [] };

const bledy = [];
const wgrane = [];
const input = $input.all();

if (!input[0]?.json?.nic) {
  const wyb = $('Wybierz faktury').all();
  const up = $('inFakt: wgraj plik').all();
  input.forEach((conf, i) => {
    const f = wyb[i].json;
    const r = up[i]?.json || {};
    const e = (r.body?.entities || [])[0] || {};
    const ok = Number(r.statusCode) >= 200 && Number(r.statusCode) < 300 && e.success === true && e.document_scan_uuid;
    if (!ok) {
      bledy.push(`${f.date} ${f.domain}: wgranie nieudane (HTTP ${r.statusCode ?? r.error?.message ?? '?'})`);
      return; // nie zapisujemy — jutro kolejna próba
    }
    // inFakt przyjął plik: zapisujemy od razu, nawet gdy potwierdzenie zawiedzie (inaczej jutro duplikat)
    st.done[f.key] = { date: f.date, uuid: e.document_scan_uuid };
    const c = conf.json;
    const potw = Number(c.statusCode) === 200 && (c.body?.uuid === e.document_scan_uuid || c.body?.kind === 'document_scan');
    wgrane.push(f.date + ' ' + f.domain);
    st.week.wgrane.push(f.date + ' ' + f.domain);
    if (potw) st.week.potwierdzone++;
    else bledy.push(`${f.date} ${f.domain}: wgrane (uuid ${e.document_scan_uuid}), ale inFakt nie potwierdził (HTTP ${c.statusCode})`);
  });
}

const now = DateTime.now().setZone('Europe/Warsaw');
const out = [];
if (bledy.length) {
  out.push({ json: {
    title: 'BLAD koszty -> inFakt', priority: 'high', tags: 'rotating_light',
    body: bledy.join('\n') + '\n\nNieudane wgrania workflow ponowi jutro. Sprawdz w inFakt -> Koszty -> Pliki.',
  } });
}
// podsumowanie tygodnia w poniedziałek (i reset licznika)
if (now.weekday === 1 && st.week.lastSummary !== now.toISODate()) {
  const w = st.week;
  const lines = [`Wgrane: ${w.wgrane.length}, potwierdzone w inFakt: ${w.potwierdzone}.`];
  if (w.wgrane.length) lines.push(...w.wgrane.map(s => '- ' + s));
  if (w.do_sprawdzenia.length) {
    lines.push('', `Do sprawdzenia (spoza bialej listy, NIE wgrane): ${w.do_sprawdzenia.length}`);
    lines.push(...w.do_sprawdzenia.slice(0, 15).map(s => '- ' + s));
  }
  out.push({ json: { title: 'Koszty -> inFakt: tydzien', priority: 'low', tags: 'receipt', body: lines.join('\n') } });
  st.week = { wgrane: [], potwierdzone: 0, do_sprawdzenia: [], lastSummary: now.toISODate() };
}
return out;
