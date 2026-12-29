#!/usr/bin/env python3
"""
Builds the bundled football crests of the Sports hub from the owner's game data (tactico-fc-app), without touching
that repository: it only READS from --src and WRITES into --out (apps/mobile/public/crests by default).

    python3 scripts/build-crests.py --src ../tactico-fc-app [--nba <folder>] [--out apps/mobile/public/crests]

Needs Python 3 and Pillow (WebP support). Output:
  teams/<file>.webp   every club crest of data/art.js "c", at most 128 px on the long side, WebP with alpha;
  comps/<file>.webp   every competition logo of data/art.js "l" (file or embedded image), same size;
  basketball/<file>.webp  the NBA team logos the owner supplied (scripts/crests-nba.json), only with --nba <folder of
                      their images>: each image is a product mock-up (caption, watermark, the round logo on the right);
                      the circle is fitted to its right / top / bottom edges, cut out square, everything outside it made
                      transparent (an anti-aliased mask 1.5 px inside the edge, so no white halo), then sized as above.
                      Without --nba the files already there are kept and indexed;
  index.json          the name index the app loads lazily: per team [full name, short name, ISO country, division
                      (0 = first, -1 = none), Brazilian state, file, (aliases)]; "basketball": the NBA teams in the same
                      form (matched for basketball events only); per competition [key, ISO country, division,
                      state, file, names...]. Matching keys are computed by the app (core teamNameKey), so the
                      normalisation lives in one place.
The crests are the clubs' and competitions' own marks (trademarks of their owners), shown only to identify the
teams; the owner chose to bundle them. Run again when the game's data changes; the output is deterministic.
"""
import argparse
import base64
import io
import json
import os
import re
import subprocess
import sys

import numpy as np
from PIL import Image, ImageDraw

MAX_PX = 128
QUALITY = 70
ALPHA_QUALITY = 80

# FIFA codes used by the game → ISO 3166-1 alpha-2 (England and Scotland are GB).
FIFA_ISO = {
    'BRA': 'BR', 'POR': 'PT', 'ENG': 'GB', 'SCO': 'GB', 'WAL': 'GB', 'NIR': 'GB', 'ESP': 'ES', 'ITA': 'IT', 'TUR': 'TR', 'NED': 'NL', 'GER': 'DE',
    'FRA': 'FR', 'KSA': 'SA', 'BEL': 'BE', 'USA': 'US', 'ARG': 'AR', 'COL': 'CO', 'JPN': 'JP', 'EGY': 'EG', 'PER': 'PE', 'MEX': 'MX', 'IDN': 'ID',
    'URU': 'UY', 'CHI': 'CL', 'ECU': 'EC', 'BOL': 'BO', 'CHN': 'CN', 'CZE': 'CZ', 'UKR': 'UA', 'MAR': 'MA', 'VEN': 'VE', 'GRE': 'GR', 'SRB': 'RS',
    'PAR': 'PY', 'KOR': 'KR', 'AUS': 'AU', 'AUT': 'AT', 'SUI': 'CH', 'DEN': 'DK', 'CRO': 'HR', 'TUN': 'TN', 'ALG': 'DZ', 'CRC': 'CR', 'HON': 'HN',
    'RSA': 'ZA', 'NZL': 'NZ', 'TAN': 'TZ', 'GUA': 'GT', 'PAN': 'PA', 'CAN': 'CA', 'NCL': 'NC', 'FIJ': 'FJ', 'TAH': 'PF', 'COD': 'CD', 'SUD': 'SD',
    'ANG': 'AO', 'CIV': 'CI', 'SLV': 'SV', 'JAM': 'JM', 'PNG': 'PG', 'SOL': 'SB', 'VAN': 'VU', 'QAT': 'QA', 'UAE': 'AE',
}

# How guides name each competition of the game (pt-PT / pt-BR / es / en). A name shared by two competitions ("Série A"
# in Brazil and Italy, "Serie B") is resolved by the app only with a country context.
COMP_NAMES = {
    'L:BRA:0': ['Brasileirão', 'Brasileirão Série A', 'Campeonato Brasileiro', 'Campeonato Brasileiro Série A', 'Brasileirão Betano', 'Série A'],
    'L:BRA:1': ['Brasileirão Série B', 'Campeonato Brasileiro Série B', 'Série B'],
    'L:BRA:2': ['Brasileirão Série C', 'Campeonato Brasileiro Série C', 'Série C'],
    'L:BRA:3': ['Brasileirão Série D', 'Campeonato Brasileiro Série D', 'Série D'],
    'C:BRA': ['Copa do Brasil', 'Copa Betano do Brasil'],
    'LIB': ['Libertadores', 'Copa Libertadores', 'CONMEBOL Libertadores', 'Copa Libertadores da América'],
    'SUL': ['Sul-Americana', 'Copa Sul-Americana', 'CONMEBOL Sul-Americana', 'Sudamericana', 'Copa Sudamericana'],
    'RCP': ['Recopa Sul-Americana', 'Recopa Sudamericana', 'CONMEBOL Recopa'],
    'INT': ['Copa Intercontinental', 'Intercontinental', 'FIFA Intercontinental Cup'],
    'UCL': ['UEFA Champions League', 'Champions League', 'Liga dos Campeões', 'Liga de Campeones', 'Champions'],
    'UEL': ['UEFA Europa League', 'Europa League', 'Liga Europa'],
    'UECL': ['UEFA Conference League', 'Conference League', 'Liga Conferência', 'Liga Conferencia'],
    'ACL': ['AFC Champions League', 'AFC Champions League Elite', 'Liga dos Campeões da Ásia', 'Liga de Campeones de Asia'],
    'i:wc': ['Copa do Mundo', 'Copa do Mundo FIFA', 'World Cup', 'FIFA World Cup', 'Copa del Mundo'],
    'i:copa': ['Copa América'],
    'i:euro': ['Eurocopa', 'Euro', 'UEFA Euro', 'Europeu'],
    'i:afcon': ['Copa Africana de Nações', 'Taça das Nações Africanas', 'Africa Cup of Nations', 'AFCON', 'Copa Africana de Naciones'],
    'i:ofc': ['OFC Nations Cup', 'Copa das Nações da OFC'],
    'C:ENG': ['FA Cup', 'Copa da Inglaterra', 'Taça de Inglaterra'],
    'C:ESP': ['Copa del Rey', 'Copa do Rei', 'Taça do Rei'],
    'C:ITA': ['Coppa Italia', 'Copa da Itália', 'Taça de Itália'],
    'C:GER': ['DFB-Pokal', 'Copa da Alemanha', 'Taça da Alemanha'],
    'C:FRA': ['Coupe de France', 'Copa da França', 'Taça de França'],
    'C:POR': ['Taça de Portugal'],
    'C:KSA': ["King's Cup", 'Copa do Rei Saudita'],
    'C:NED': ['KNVB Beker', 'Copa da Holanda', 'Taça dos Países Baixos'],
    'C:BEL': ['Copa da Bélgica', 'Taça da Bélgica', 'Beker van België'],
    'C:SCO': ['Scottish Cup', 'Copa da Escócia', 'Taça da Escócia'],
    'C:TUR': ['Copa da Turquia', 'Taça da Turquia', 'Türkiye Kupası'],
    'S:POR': ['Supertaça Cândido de Oliveira'],
    'S:GER': ['DFL-Supercup', 'Supercopa da Alemanha'],
    'S:NED': ['Johan Cruijff Schaal', 'Supercopa da Holanda'],
    'S:TUR': ['Supercopa da Turquia'],
    'L:POR:0': ['Liga Portugal', 'Liga Portugal Betclic', 'Primeira Liga', 'I Liga', 'Campeonato Português'],
    'L:POR:1': ['Liga Portugal 2', 'Liga Portugal 2 Meu Super', 'II Liga', 'Segunda Liga'],
    'L:POR:2': ['Liga 3'],
    'L:ENG:0': ['Premier League', 'Campeonato Inglês', 'English Premier League'],
    'L:ENG:1': ['Championship', 'EFL Championship', 'Sky Bet Championship'],
    'L:ESP:0': ['LaLiga', 'La Liga', 'LaLiga EA Sports', 'Campeonato Espanhol'],
    'L:ESP:1': ['LaLiga 2', 'LaLiga Hypermotion'],
    'L:ITA:0': ['Serie A', 'Campeonato Italiano', 'Serie A Enilive'],
    'L:ITA:1': ['Serie B'],
    'L:GER:0': ['Bundesliga', 'Campeonato Alemão'],
    'L:GER:1': ['2. Bundesliga'],
    'L:FRA:0': ['Ligue 1', 'Campeonato Francês'],
    'L:FRA:1': ['Ligue 2'],
    'L:NED:0': ['Eredivisie', 'Campeonato Holandês'],
    'L:NED:1': ['Eerste Divisie', 'Keuken Kampioen Divisie'],
    'L:BEL:0': ['Pro League', 'Jupiler Pro League', 'Campeonato Belga'],
    'L:BEL:1': ['Challenger Pro League'],
    'L:TUR:0': ['Süper Lig', 'Campeonato Turco'],
    'L:TUR:1': ['1. Lig'],
    'L:KSA:0': ['Saudi Pro League', 'Roshn Saudi League', 'Campeonato Saudita'],
    'L:KSA:1': ['Saudi First Division'],
    'L:SCO:0': ['Scottish Premiership', 'Campeonato Escocês'],
    'L:SCO:1': ['Scottish Championship'],
    'L:USA:0': ['MLS', 'Major League Soccer'],
    'L:MEX:0': ['Liga MX', 'Campeonato Mexicano'],
    'L:ARG:0': ['Liga Profesional', 'Liga Profesional de Fútbol', 'Campeonato Argentino'],
    'L:URU:0': ['Campeonato Uruguaio', 'Liga AUF'],
    'L:COL:0': ['Liga BetPlay', 'Campeonato Colombiano'],
    'L:CHI:0': ['Campeonato Chileno'],
    'L:PAR:0': ['Campeonato Paraguaio'],
    'L:PER:0': ['Liga 1', 'Campeonato Peruano'],
    'L:ECU:0': ['LigaPro', 'Campeonato Equatoriano'],
    'L:BOL:0': ['Campeonato Boliviano'],
    'L:VEN:0': ['Liga FUTVE', 'Campeonato Venezuelano'],
    'L:JPN:0': ['J1 League', 'J.League'],
    'L:KOR:0': ['K League 1'],
    'L:CHN:0': ['Chinese Super League', 'Super Liga Chinesa'],
    'L:AUS:0': ['A-League', 'A-League Men'],
    'L:AUT:0': ['Austrian Bundesliga', 'Bundesliga Austríaca'],
    'L:CRO:0': ['HNL', 'SuperSport HNL'],
    'L:CZE:0': ['Chance Liga'],
    'L:DEN:0': ['Danish Superliga', 'Superliga Dinamarquesa'],
    'L:EGY:0': ['Egyptian Premier League', 'Campeonato Egípcio'],
    'L:GRE:0': ['Super League Greece', 'Campeonato Grego'],
    'L:IDN:0': ['Liga 1'],
    'L:MAR:0': ['Botola Pro'],
    'L:SRB:0': ['Serbian SuperLiga', 'Superliga Sérvia'],
    'L:SUI:0': ['Swiss Super League', 'Super League Suíça'],
    'L:UKR:0': ['Ukrainian Premier League', 'Premier Liga Ucraniana'],
}
# Other names guides use for some clubs (en / es / pt spellings the game does not use). Only exact team names of the
# game are listed; each alias is matched like a full name (and must stay unique).
TEAM_ALIASES = {
    'Bayern de Munique': ['Bayern Munich', 'Bayern München', 'FC Bayern München', 'Bayern de Munich'],
    'Inter de Milão': ['Inter Milan', 'Internazionale', 'Inter de Milan', 'FC Internazionale Milano'],
    'Atlético de Madrid': ['Atletico Madrid', 'Atlético Madrid', 'Club Atlético de Madrid'],
    'FC Barcelona': ['Barça'],
    'Bragantino': ['Red Bull Bragantino', 'RB Bragantino'],
    'Tottenham Hotspur': ['Spurs'],
    'Wolverhampton Wanderers': ['Wolves'],
    'Athletic Bilbao': ['Athletic Club', 'Athletic de Bilbao'],
    'Borussia Dortmund': ['BVB'],
    'Real Betis Balompié': ['Real Betis'],
    'Olympique Marseille': ['Olympique de Marseille'],
    'Olympique Lyon': ['Olympique Lyonnais'],
}
# State championships' nicknames (E:<UF>), besides "Campeonato <Paulista>" from the logo's name.
STATE_NICKNAMES = {'SP': ['Paulistão'], 'RJ': ['Cariocão', 'Carioca'], 'RS': ['Gauchão'], 'BA': ['Baianão'], 'GO': ['Goianão'], 'PE': ['Pernambucano'],
                   'MG': ['Mineiro'], 'CE': ['Cearense'], 'PR': ['Paranaense'], 'SC': ['Catarinense']}


def read_js_object(path):
    """The JSON object a data/*.js file assigns ("const X = {...};")."""
    text = open(path, encoding='utf-8').read()
    return json.loads(text[text.index('{'):text.rindex('}') + 1])


def save_crest(data, out_path):
    """Downscales a crest to MAX_PX on its long side and writes it as WebP with alpha; returns its byte size."""
    im = Image.open(io.BytesIO(data)).convert('RGBA')
    im.thumbnail((MAX_PX, MAX_PX), Image.LANCZOS)
    im.save(out_path, 'WEBP', quality=QUALITY, method=6, alpha_quality=ALPHA_QUALITY)
    return os.path.getsize(out_path)


def fit_circle(rgb):
    """The round logo of an NBA mock-up image: a circle fitted (least squares) to the right edge of every row and the
    top / bottom edge of every column right of the caption (x >= 200), where the logo meets the white background."""
    a = np.asarray(rgb).astype(int)
    h, w, _ = a.shape
    ink = (a.min(axis=2) < 225) | ((a.max(axis=2) - a.min(axis=2)) > 30)
    pts = []
    for y in range(h):
        row = np.nonzero(ink[y, 200:])[0]
        if len(row):
            pts.append((200 + row.max(), y))
    for x in range(200, w):
        col = np.nonzero(ink[:, x])[0]
        if len(col):
            pts += [(x, col.min()), (x, col.max())]
    p = np.array(pts, float)
    m = np.c_[2 * p[:, 0], 2 * p[:, 1], np.ones(len(p))]
    cx, cy, c = np.linalg.lstsq(m, (p ** 2).sum(1), rcond=None)[0]
    r = float(np.sqrt(c + cx ** 2 + cy ** 2))
    misfit = float(np.percentile(np.abs(np.hypot(p[:, 0] - cx, p[:, 1] - cy) - r), 95))
    return float(cx), float(cy), r, misfit


def cut_round_logo(data, inset=1.5, ss=4):
    """The round logo cut out of a mock-up image: square crop around the fitted circle, transparent outside it."""
    rgb = Image.open(io.BytesIO(data)).convert('RGB')
    cx, cy, r, misfit = fit_circle(rgb)
    if misfit > 2.5 or cx - r < 0 or cy - r < -1 or cx + r > rgb.width + 1 or cy + r > rgb.height + 1:
        raise ValueError(f'no clean circle (centre {cx:.0f},{cy:.0f} r {r:.0f}, misfit {misfit:.1f})')
    size = round(2 * r)
    box = (round(cx - r), round(cy - r), round(cx - r) + size, round(cy - r) + size)
    crop = rgb.crop(box).convert('RGBA')
    big = Image.new('L', (size * ss, size * ss), 0)
    ox, oy = (cx - box[0]) * ss, (cy - box[1]) * ss
    rr = (r - inset) * ss
    ImageDraw.Draw(big).ellipse((ox - rr, oy - rr, ox + rr, oy + rr), fill=255)
    crop.putalpha(big.resize((size, size), Image.LANCZOS))
    out = io.BytesIO()
    crop.save(out, 'PNG')
    return out.getvalue()


def slug(s):
    return re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')


def title_from_logo(file):
    """'e-sp_campeonato-paulista.webp' → 'Campeonato Paulista'."""
    name = os.path.basename(file).rsplit('.', 1)[0].split('_', 1)[-1]
    return ' '.join(w.capitalize() for w in name.split('-'))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--src', required=True, help='checkout of tactico-fc-app (read only)')
    ap.add_argument('--nba', help='folder of the owner\'s NBA logo images named in scripts/crests-nba.json (read only)')
    ap.add_argument('--out', default=os.path.join(os.path.dirname(__file__), '..', 'apps', 'mobile', 'public', 'crests'))
    a = ap.parse_args()
    src, out = os.path.abspath(a.src), os.path.abspath(a.out)
    if out.startswith(src + os.sep) or (a.nba and out.startswith(os.path.abspath(a.nba) + os.sep)):
        sys.exit('refusing to write inside a source folder')
    art = read_js_object(os.path.join(src, 'data', 'art.js'))
    db = read_js_object(os.path.join(src, 'data', 'db.js'))
    os.makedirs(os.path.join(out, 'teams'), exist_ok=True)
    os.makedirs(os.path.join(out, 'comps'), exist_ok=True)
    total = 0

    teams, missing = [], []
    for t in db['teams']:
        full, short, fifa, level, uf = t[0], t[1], t[6], t[7], t[8]
        rel = art['c'].get(full)
        if not rel or not os.path.exists(os.path.join(src, 'assets', rel)):
            missing.append(full)
            continue
        file = 'teams/' + os.path.basename(rel)
        total += save_crest(open(os.path.join(src, 'assets', rel), 'rb').read(), os.path.join(out, file))
        row = [full, short, FIFA_ISO.get(fifa, ''), level, uf or '', file]
        if full in TEAM_ALIASES:
            row.append(TEAM_ALIASES[full])
        teams.append(row)

    comps = []
    for key, value in sorted(art['l'].items()):
        if value.startswith('logos/'):
            data, title = open(os.path.join(src, 'assets', value), 'rb').read(), title_from_logo(value)
            file = 'comps/' + os.path.basename(value).rsplit('.', 1)[0] + '.webp'
        else:
            data, title = base64.b64decode(value), ''
            file = 'comps/' + slug(key) + '.webp'
        total += save_crest(data, os.path.join(out, file))
        parts = key.split(':')
        country, level, state = '', -1, ''
        if parts[0] == 'L' and len(parts) == 3:
            country, level = FIFA_ISO.get(parts[1], ''), int(parts[2])
        elif parts[0] in ('C', 'S') and len(parts) == 2:
            country = FIFA_ISO.get(parts[1], '')
        elif parts[0] == 'E' and len(parts) == 2:
            country, state = 'BR', parts[1]
        names = list(COMP_NAMES.get(key, []))
        if parts[0] == 'E':
            names = [title] + STATE_NICKNAMES.get(state, [])
        elif title and title not in names and key not in COMP_NAMES:
            names.append(title)
        if names:
            comps.append([key, country, level, state, file] + names)

    # NBA logos (basketball only): cut out of the owner's images with --nba; indexed whenever their files are there.
    nba = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'crests-nba.json'), encoding='utf-8'))['teams']
    os.makedirs(os.path.join(out, 'basketball'), exist_ok=True)
    basketball = []
    for t in nba:
        file = f"basketball/{t['file']}.webp"
        if a.nba:
            logo = cut_round_logo(open(os.path.join(a.nba, t['source']), 'rb').read())
            save_crest(logo, os.path.join(out, file))
        if os.path.exists(os.path.join(out, file)):
            total += os.path.getsize(os.path.join(out, file))
            basketball.append([t['name'], t['short'], t['country'], 0, '', file, t['aliases']])

    try:
        rev = subprocess.run(['git', '-C', src, 'rev-parse', '--short', 'HEAD'], capture_output=True, text=True).stdout.strip()
    except OSError:
        rev = ''
    unknown = [n for n in TEAM_ALIASES if not any(t[0] == n for t in teams)]
    if unknown:
        print('aliases for teams not in the set:', ', '.join(unknown))
    index = {'v': 1, 'source': f'tactico-fc-app {rev}'.strip(), 'date': db.get('date', ''), 'teams': teams, 'comps': comps, 'basketball': basketball}
    with open(os.path.join(out, 'index.json'), 'w', encoding='utf-8') as f:
        json.dump(index, f, ensure_ascii=False, separators=(',', ':'))
    total += os.path.getsize(os.path.join(out, 'index.json'))
    print(f'{len(teams)} team crests, {len(comps)} competition logos, {len(basketball)} NBA logos, {total / 1e6:.2f} MB written to {out}'
          + (f'; {len(missing)} teams without a crest file' if missing else ''))


if __name__ == '__main__':
    main()
