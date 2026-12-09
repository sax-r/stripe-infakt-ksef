// Podsumowanie po wysyłce: status KSeF każdej faktury (odczyt po ~5 min) + czy inFakt oznaczył ją jako opłaconą.
// Bez nazw klientów (ntfy jest publiczny) — tylko numery faktur.
const all = n => { try { return $(n).all().map(i => i && i.json).filter(Boolean); } catch (e) { return []; } };
const chosen = (() => { try { return $('Decyzja').all().filter(Boolean).length; } catch (e) { return 0; } })();
const res = all('inFakt: status KSeF').filter(f => f.uuid);
const marked = all('Po oznaczeniu');                       // { uuid, number, paid_date, paid_status }
const finalRead = all('inFakt: odczyt koncowy').filter(f => f.uuid);
const ok = res.filter(f => f.ksef_number);
const err = res.filter(f => !f.ksef_number && f.ksef_data && f.ksef_data.status === 'error');
const wait = res.filter(f => !f.ksef_number && !(f.ksef_data && f.ksef_data.status === 'error'));
const lost = chosen - res.length;
// inFakt API zawsze zwraca paid_price 0 / left_to_pay = brutto (także dla opłaconych) — liczy się status + data
const isPaid = f => f && f.status === 'paid' && !!f.paid_date;
const paidNow = new Set(finalRead.filter(isPaid).map(f => f.uuid));
const alreadyPaid = new Set(res.filter(isPaid).map(f => f.uuid));
const notPaid = ok.filter(f => !paidNow.has(f.uuid) && !alreadyPaid.has(f.uuid))
  .map(f => ({ ...f, info: marked.find(m => m.uuid === f.uuid) }));
const lines = [
  `KSeF: przyjete ${ok.length}/${chosen}` + (wait.length ? `, w toku ${wait.length}` : '') + (err.length ? `, ODRZUCONE ${err.length}` : '') +
    (lost > 0 ? `, nieruszone ${lost} (nie szkic albo blad zmiany)` : ''),
  `Oplacone: ${ok.length - notPaid.length}/${ok.length}`,
  ...ok.map(f => `OK ${f.number} -> ${f.ksef_number}`),
  ...err.map(f => `BLAD ${f.number}: ${String((f.ksef_data || {}).status_description || '').slice(0, 120)}`),
  ...wait.map(f => `w toku ${f.number}: po nadaniu numeru KSeF oznacz recznie jako oplacona (data zaplaty = data sprzedazy ${f.sale_date || '?'})`),
  ...notPaid.map(f => `NIEOPLACONA ${f.number}: oznacz recznie, data zaplaty ${f.sale_date || '?'}` +
    (f.info && f.info.paid_status ? ` (inFakt ${f.info.paid_status})` : '')),
];
return [{ json: { message: lines.join('\n'), alarm: err.length > 0 || lost > 0 || wait.length > 0 || notPaid.length > 0 } }];
