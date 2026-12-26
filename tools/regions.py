# Natural Earth admin-1 (public domain) -> compact Mercator rings for pool countries
import json,math,subprocess
pool={c['code'] for c in json.load(open('/home/claude/henriquegomeshub/metabook-app/content/pool.json')) if c['in_pool']}
fs=json.load(open('ne_admin1.json'))['features'];keep=[]
for f in fs:
    p=f['properties'];cc=p.get('iso_a2')
    if cc not in pool or not f['geometry']: continue
    code=(p.get('iso_3166_2') or '').split('-',1)[-1] or p.get('postal') or p.get('adm1_code')
    name=p.get('name_en') or p.get('name') or code
    f['properties']={'c':cc,'k':code.rstrip('~'),'n':name};keep.append(f)
json.dump({'type':'FeatureCollection','features':keep},open('/tmp/a1.json','w'))
subprocess.run('npx mapshaper /tmp/a1.json -simplify 7% keep-shapes weighted -clean -o /tmp/a1o.json format=geojson'.split(),check=True)
S=262144
def m(lng,lat):
    lat=max(-84,min(84,lat));return round((lng+180)/360*S),round((1-math.asinh(math.tan(math.radians(lat)))/math.pi)/2*S)
def enc(ring):
    o=[];px=py=0
    for q in ring:
        x,y=m(*q[:2])
        if o and x==px and y==py: continue
        o+=[x-px,y-py];px,py=x,y
    return o
res=[];pts=0
for f in json.load(open('/tmp/a1o.json'))['features']:
    g=f['geometry']
    if not g: continue
    P=g['coordinates'] if g['type']=='MultiPolygon' else [g['coordinates']]
    rings=[e for e in (enc(p[0]) for p in P) if len(e)>=6]
    if not rings: continue
    pts+=sum(map(len,rings))//2;p=f['properties'];res.append([p['c'],p['k'],p['n'],rings])
json.dump(res,open('dist/data/regions.json','w'),ensure_ascii=False,separators=(',',':'))
import collections;print(len(res),'regions',pts,'pts',len({r[0] for r in res}),'countries; none:',sorted(pool-{r[0] for r in res}))
