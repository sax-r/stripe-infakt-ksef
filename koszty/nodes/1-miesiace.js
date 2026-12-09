// Foldery archiwum do przejrzenia: bieżący i poprzedni miesiąc (faktura z 31. dnia przejdzie 1. dnia).
const ROOT = 'Archiwum-Gmail';
const now = DateTime.now().setZone('Europe/Warsaw');
return [now.minus({ months: 1 }), now].map(d => ({
  json: { path: `/${ROOT}/${d.toFormat('yyyy')}/${d.toFormat('MM')}`, folder: `${ROOT}/${d.toFormat('yyyy')}/${d.toFormat('MM')}` },
}));
