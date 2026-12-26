import json,glob,re,collections,unicodedata
REG=collections.defaultdict(dict)
def norm(x): return re.sub(r'[^a-z0-9]+',' ',unicodedata.normalize('NFKD',x).encode('ascii','ignore').decode().lower()).strip()
for c,k,n,_ in json.load(open('dist/data/regions.json')): REG[c][norm(n)]=k
for f in glob.glob('/home/claude/henriquegomeshub/metabook-app/content/maps/*.json'):
    m=json.load(open(f))
    for st in m['states']: REG[m['country']].setdefault(norm(st['name']),st['code'])
AREA=re.compile(r'area code|phone|dialling|dialing|postcode|postal code|zip code',re.I)
def codes(cc,k):
    out=[]
    if k.get('regionCode'): out.append(k['regionCode'])
    out+=k.get('alsoRegions') or []
    for tok in re.split(r',| and |/|;',k.get('region') or ''):
        c=REG[cc].get(norm(tok))
        if c: out.append(c)
    valid=set(REG[cc].values());return sorted({c for c in out if c in valid})

R='/home/claude/henriquegomeshub/metabook-app/content/'
pool=[c for c in json.load(open(R+'pool.json')) if c['in_pool']]
out={};nspots=0;fam=collections.Counter()
def clean(s): return re.sub(r'\s+',' ',re.sub(r'\[([^\]]*)\]\([^)]*\)',r'\1',re.sub(r'[*_`]+','',s or ''))).strip()
for c in pool:
    code=c['code'];d=json.load(open(f'{R}clues/{code.lower()}.json'))
    clues={};spots={}
    for k in d['clues']:
        generic='more examples' in k['title'] or 'you can see here' in (k.get('summary') or '')
        used=False
        for l in k['locations']:
            p=l.get('pano')
            if not p or len(p)!=22 or p.startswith(('CIHM','AF1Q')): continue
            s=spots.setdefault(p,[p,round(l['lat'],6),round(l['lng'],6),[]])
            if len(s[3])<4: s[3].append([k['id'],round(l['heading']),round(l['pitch']),round(l.get('fov') or 60)])
            used=True
        text=clean(k.get('summary') or ' '.join(k['text']))
        if used or (not generic and text):
            clues[k['id']]=dict(f=k['family'],t=clean(k['title']),s='' if generic else text[:260],g=1 if generic else 0,like=sorted(set(k.get('sameAs',[]))|set(k['lookalikes'])),src=k['credit']['source'],u=k['credit']['url'],st=k['step'],rc=codes(code,k),dif=[[x['country'],clean(x['how'])] for x in (k.get('differs') or []) if x.get('how')],ac=1 if AREA.search(k['title']+' '+text) else 0,**({'r':k['region']} if k.get('region') else {}))
    try: f=json.load(open(f'{R}facts/{code.lower()}.json'))
    except FileNotFoundError: f={}
    notes=[dict(id=n['id'],f=n['subject'],s=clean(n['text']),d=1 if n.get('distinctive') else 0,u=n['source']) for n in f.get('notes',[]) if n.get('verified')]
    extra={k:f[k] for k in('drivingSide','languages','tld','callingCode') if f.get(k)}
    out[code]=dict(name=c['name'],cont=c['continent'],notes=notes,clues=clues,spots=list(spots.values()),**extra)
    nspots+=len(spots)
json.dump(out,open('dist/data/countries.json','w'),ensure_ascii=False,separators=(',',':'))
print(len(out),nspots,'no notes',[k for k,v in out.items() if not v['notes']],'no drive',sum('drivingSide' not in v for v in out.values()),'spots only generic',sum(all(v['clues'][x[0]]['g'] for x in s[3]) for v in out.values() for s in v['spots']))
