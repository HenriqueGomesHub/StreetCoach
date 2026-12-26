# Natural Earth (public domain) -> compact Mercator rings, one entry per ISO code
import json,math,subprocess
fs=json.load(open('ne_10m_admin_0_map_subunits.json'))['features']
fix={'Crimea':'UA','N. Cyprus':'CY','Cyprus U.N. Buffer Zone':'CY','Dhekelia':'CY','Akrotiri':'CY','Somaliland':'SO','S. Georgia':'GS','S. Sandwich Is.':'GS'}
for f in fs:
    p=f['properties'];c=fix.get(p['NAME']) or p['ISO_A2_EH']
    c=c.split('-')[0] or c
    if c=='AX': c='FI'
    if c in('-99',''): c=p['ISO_A2'] if p['ISO_A2']!='-99' else 'X'+p['SU_A3']
    f['properties']={'c':c,'n':p['ADMIN'] if c==p['ISO_A2_EH'] else p['NAME']}
fs=[f for f in fs if f['properties']['c']!='AQ']
json.dump({'type':'FeatureCollection','features':fs},open('/tmp/in.json','w'))
subprocess.run('npx mapshaper /tmp/in.json -snap -dissolve c copy-fields=n -simplify 25% keep-shapes weighted -clean -o /tmp/out.json format=geojson'.split(),check=True)
S=262144
def m(lng,lat):
    lat=max(-84,min(84,lat));return round((lng+180)/360*S),round((1-math.asinh(math.tan(math.radians(lat)))/math.pi)/2*S)
pool={c['code']:c['name'] for c in json.load(open('/home/claude/henriquegomeshub/metabook-app/content/pool.json')) if c['in_pool']}
res=[];pts=0
def enc(ring):
    o=[];px=py=0
    for q in ring:
        x,y=m(*q[:2])
        if o and x==px and y==py: continue
        o+= [x-px,y-py];px,py=x,y
    return o
def area(r): return abs(sum(a[0]*b[1]-b[0]*a[1] for a,b in zip(r,r[1:])))/2
for f in json.load(open('/tmp/out.json'))['features']:
    g=f['geometry']
    if not g: print('lost',f['properties']);continue
    P=g['coordinates'] if g['type']=='MultiPolygon' else [g['coordinates']]
    P.sort(key=lambda p:-area(p[0]))
    rings=[enc(r) for p in P for r in p]
    big=[m(*q[:2]) for q in P[0][0]]
    a=sum(p[0]*q[1]-q[0]*p[1] for p,q in zip(big,big[1:])) or 1
    cx=sum((p[0]+q[0])*(p[0]*q[1]-q[0]*p[1]) for p,q in zip(big,big[1:]))/(3*a);cy=sum((p[1]+q[1])*(p[0]*q[1]-q[0]*p[1]) for p,q in zip(big,big[1:]))/(3*a)
    if not(0<cx<S and 0<cy<S): cx,cy=big[0]
    rings=[r for r in rings if len(r)>=6] or [enc(P[0][0])+[1,0,0,1]]
    pts+=sum(map(len,rings))//2
    c=f['properties']['c'];res.append([c,pool.get(c,f['properties']['n']),round(cx),round(cy),max(1,round(math.sqrt(abs(a)/2))),rings])
print(len(res),'countries',pts,'pts; missing',set(pool)-{r[0] for r in res})
json.dump([[r[0],r[1],r[5]] for r in res],open('dist/data/map.json','w'),ensure_ascii=False,separators=(',',':'))
