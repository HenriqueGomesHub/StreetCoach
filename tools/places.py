"""Adds `pl` to regional clues: the places the guide names (parks, towns, roads), which the short
quiz text leaves out. Names only, taken from the guide's own sentence."""
import glob, json, re, random, sys
SRC = sys.argv[1]
STOP = set('''Generation Gen Google Street View Trekker You The This These Those It In On At A An If As For And But Or Note Some Most Many
North South East West Northern Southern Eastern Western Central Northeast Northwest Southeast Southwest Plonk Maps Note Remember However While
January February March April May June July August September October November December Shitcam Tripod Coverage Official Unofficial Latin Cyrillic Arabic
English French Spanish Portuguese German Dutch Russian Chinese Japanese Italian Here There They Their When Where Within Outside Inside Both Each Every
Be Do Not No Also Only Just Very Another Other One Two Three Four Additionally Similarly Unlike Like Typically Generally Usually Often Sometimes Rarely
Europe Asia Africa America Oceania European Asian African American Since Due Because Although Along Around Near Between Towards Further Compared
Look Pay Keep Use Using Make Take See Seeing Found Click Image Images Map Toyota Hilux Nissan Ford Chevrolet Mitsubishi Honda Suzuki Hyundai Kia Isuzu
Furthermore Moreover Meanwhile Cheers Irrigated Cattle Instead Contrarily XXX YYY GeoHints Geoguessr GeoGuessr Recognition Pronunciation Advisory Saltire Crossing Ahead Protected Unprotected Warning ATV Low Cam Bad Tag Replica Letters
National Park Parks Region Regions Province Provinces State States County Counties District Districts Island Islands City Road Highway Lake River Mount Mountain Mountains'''.split())
WORD = r"[A-ZÀ-ÖØ-Þ][\w'’\-]+"
NAME = re.compile(rf"(?:{WORD})(?:\s+(?:(?:of|de|del|da|do|du|la|le|el|al|the|and)\s+)?{WORD})*|\b[A-Z]{{1,3}}-?\d{{1,4}}\b")
import collections
def clean(s): return re.sub(r'\s+', ' ', re.sub(r'\[([^\]]*)\]\([^)]*\)', r'\1', re.sub(r'[*_`]+', '', s or ''))).strip()
data = json.load(open('dist/data/countries.json'))
docs = [d for d in (json.load(open(p)) for p in glob.glob(f'{SRC}/content/clues/*.json')) if isinstance(d, dict) and 'country' in d]
# a word the guides also write in lower case is an ordinary word, not a place
LOWER = collections.Counter(w for d in docs for k in d['clues'] for t in k['text'] for w in re.findall(r"\b[a-z][\w'’\-]+", clean(t)))
common = lambda w: LOWER[w.lower()] >= 3 or w in STOP or w.rstrip('s') in STOP
count = 0
for doc in docs:
    code = doc['country'].upper()
    if code not in data: continue
    own = set(re.findall(r'\w+', doc['name']))
    for k in doc['clues']:
        clue = data[code]['clues'].get(k['id'])
        if clue: clue.pop('pl', None)
        if not clue or not clue.get('st') or clue.get('g'): continue
        text = clean(' '.join(t for t in k['text'] if 'click on the image' not in t))
        names = []
        for m in NAME.finditer(text):
          for part in re.split(r'\s+(?:and|Sometimes|Rarely|Occasionally)\s+', m.group()):
            words = part.split()
            # leading and trailing filler ("The", "National Park" alone) is not a name
            while words and (words[0] in STOP and (len(words) == 1 or words[0] in ('The','In','On','At','A','An','Some','Most','Many','This','These','Both','Along','Near','Around','Outside','Inside','Within','Unlike','Like','And','Since','While','Although','However','When','Where','If','As','For','But','Or','Also','Only'))): words = words[1:]
            if not words: continue
            while words and words[-1] in ('Letters',): words = words[:-1]
            while words and (words[0].endswith('ly') or words[0] in STOP and len(words) > 1 and common(words[0]) and words[0] not in ('North','South','East','West','Northern','Southern','Eastern','Western','Central','Lake','Mount','National')): words = words[1:]
            if not words or all(common(w) or w in own or w.rstrip('ns') in own for w in words): continue
            if len(words) == 1 and (words[0].isupper() and len(words[0]) > 3 and not re.search(r'\d', words[0]) or len(words[0]) < 3): continue
            name = ' '.join(words)
            if re.search(r'XXX|YYY|ZZZ', name) or name.lower() in clue['t'].lower(): continue
            if name not in names: names.append(name)
        if names: clue['pl'] = names[:4]; count += 1
json.dump(data, open('dist/data/countries.json', 'w'), ensure_ascii=False, separators=(',', ':'))
print(count)
