# Podgląd ostatniego wykonania workflow Stripe -> inFakt (tylko odczyt z n8n API).
# Użycie: N8N_API_KEY=... python sprawdz_wykonanie.py [ile=1]
import json, os, subprocess, sys

BASE = 'https://n8n.example.com/api/v1'
KEY = os.environ['N8N_API_KEY']
ARG = sys.argv[1] if len(sys.argv) > 1 else '1'

def get(path):
    # curl zamiast urllib: lokalny Python ma nieaktualny magazyn certyfikatów
    out = subprocess.run(['curl', '-s', '--max-time', '30', '-H', 'X-N8N-API-KEY: ' + KEY, BASE + path],
                         capture_output=True, check=True).stdout
    return json.loads(out)

ids = [ARG[3:]] if ARG.startswith('id=') else None
lst = [{'id': i, 'status': '?'} for i in ids] if ids else sorted(
    get(f'/executions?workflowId=WF_STRIPE_INFAKT&limit=20')['data'], key=lambda e: int(e['id']), reverse=True)[:int(ARG)]
for e in lst:
    d = get(f"/executions/{e['id']}?includeData=true")
    rd = d['data']['resultData']
    print(f"== wykonanie {e['id']} | {e['status']} | {e.get('startedAt')}")
    if rd.get('error'):
        print('   BLAD:', rd['error'].get('message'), '| wezel:', rd.get('lastNodeExecuted'))
    for name, runs in rd['runData'].items():
        r = runs[-1]
        out = (r.get('data') or {}).get('main') or [[]]
        items = out[0] if out and out[0] else []
        err = r['error'].get('message') if r.get('error') else ''
        j = items[0]['json'] if items else {}
        if 'statusCode' in j:
            short = f"HTTP {j.get('statusCode')}"
        elif name == 'Zbuduj fakture' and j:
            inv = j['invoice']
            short = {'client_id': inv['client_id'], 'pozycja': inv['services'][0]['name'], 'stawka': inv['services'][0]['tax_symbol'],
                     'kwota': inv['services'][0]['gross_price'], 'waluta': inv['currency'], 'sprzedaz': inv['sale_date'],
                     'termin': inv['payment_date'], 'uwagi': inv['notes'], 'nazwa_z': j.get('name_source'), 'ksef': j.get('send_to_ksef')}
        else:
            short = {k: j[k] for k in list(j)[:5] if k not in ('body', 'headers', 'entities', 'email', 'name', 'street', 'city', 'post_code')}
        print(f"   {name}: run={len(runs)} items={len(items)} {err} {str(short)[:400]}")
