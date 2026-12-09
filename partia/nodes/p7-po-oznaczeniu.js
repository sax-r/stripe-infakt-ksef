// paid.json odpowiada 204 bez treści — uuid bierzemy z „Do oznaczenia” (ta sama kolejność), dokładamy kod odpowiedzi.
const res = $('inFakt: oznacz oplacona').all();
return $('Do oznaczenia').all()
  .filter(i => i.json && i.json.uuid)
  .map((i, n) => ({ json: { ...i.json, paid_status: res[n] && res[n].json ? res[n].json.statusCode : null } }));
