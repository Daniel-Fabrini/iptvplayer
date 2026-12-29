#!/usr/bin/env python3
"""
Builds the bundled football crests of the Sports hub from the owner's game data (tactico-fc-app), without touching
that repository: it only READS from --src and WRITES into --out (apps/mobile/public/crests by default).

    python3 scripts/build-crests.py --src ../tactico-fc-app [--nba <folder>] [--mlb <sheet>] [--out apps/mobile/public/crests]

Needs Python 3 and Pillow (WebP support). Output:
  teams/<file>.webp   every club crest of data/art.js "c", at most 128 px on the long side, WebP with alpha;
  comps/<file>.webp   every competition logo of data/art.js "l" (file or embedded image), same size;
  basketball/<file>.webp  the NBA team logos the owner supplied (scripts/crests-nba.json), only with --nba <folder of
                      their images>: each image is a product mock-up (caption, watermark, the round logo on the right);
                      the circle is fitted to its right / top / bottom edges, cut out square, everything outside it made
                      transparent (an anti-aliased mask 1.5 px inside the edge, so no white halo), then sized as above.
                      Without --nba the files already there are kept and indexed;
  baseball/<file>.webp  the MLB team logos (scripts/crests-mlb.json), only with --mlb <the owner's sheet of all 30>:
                      each grid cell is cut out, the white around the logo made transparent (flood fill from the cell's
                      border: white the logo encloses stays), its anti-aliased edge turned into alpha (no white fringe),
                      the small "TM" marks dropped, then trimmed, squared and sized as above (never enlarged);
  index.json          the name index the app loads lazily: per team [full name, short name, ISO country, division
                      (0 = first, -1 = none), Brazilian state, file, (aliases)]; "leagues": per league of the owner's sets
                      (nba, mlb…) its sport and its teams in the same form (matched for that sport's events only); per competition [key, ISO country, division,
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


# ------------------------------------------------------------------ cut-outs from a white sheet (numpy only)

def label(mask):
    """4-connected components of a boolean mask: (labels, sizes; label 0 = outside the mask)."""
    h, w = mask.shape
    lab = np.zeros((h, w), np.int32)
    sizes = [0]
    for y0, x0 in zip(*np.nonzero(mask)):
        if lab[y0, x0]:
            continue
        n = len(sizes)
        sizes.append(0)
        lab[y0, x0] = n
        stack = [(y0, x0)]
        while stack:
            y, x = stack.pop()
            sizes[n] += 1
            for yy, xx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
                if 0 <= yy < h and 0 <= xx < w and mask[yy, xx] and not lab[yy, xx]:
                    lab[yy, xx] = n
                    stack.append((yy, xx))
    return lab, sizes


def reach_border(mask):
    """The parts of a mask connected to the image's border."""
    lab, _ = label(mask)
    edge = set(np.unique(np.r_[lab[0], lab[-1], lab[:, 0], lab[:, -1]])) - {0}
    return np.isin(lab, list(edge))


def shift_max(a, r):
    """Maximum over the (2r+1)² neighbourhood (a dilation for booleans)."""
    h, w = a.shape
    p = np.pad(a, r, mode='edge')
    out = a.copy()
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            out = np.maximum(out, p[r + dy:r + dy + h, r + dx:r + dx + w])
    return out


def edge_alpha(rgb, keep, paper=255.0):
    """RGBA from a logo on a light ground: `keep` opaque, the rest transparent; on its outer edge (pixels touching the
    ground) the anti-aliasing becomes alpha — coverage from how far the pixel is from the ground towards the logo's own
    colour nearby, and that colour taken back out of the blend — so no fringe of the ground shows on a dark plate."""
    a = rgb.astype(float)
    paper = np.asarray(paper, float)           # a grey level or an RGB paper colour (a cream card)
    dark = (paper - a).max(axis=2) if paper.ndim else paper - a.min(axis=2)
    band = keep & shift_max(~keep, 1)
    local = shift_max(np.where(keep & ~band, dark, 0), 2)
    local = np.where(local > 0, local, shift_max(np.where(keep, dark, 0), 2))
    alpha = np.where(keep, 1.0, 0.0)
    cov = np.clip(dark / np.maximum(local, 1), 0, 1)
    alpha[band] = cov[band]
    colour = a.copy()
    k = band & (alpha > 0.02)
    colour[k] = paper - (paper - a[k]) / alpha[k][:, None]
    out = np.dstack([np.clip(colour, 0, 255), alpha * 255]).round().astype(np.uint8)
    return Image.fromarray(out, 'RGBA')


def square_png(rgba, margin=2):
    """Trimmed to what is visible, centred on a transparent square; PNG bytes."""
    box = rgba.getchannel('A').point(lambda v: 255 if v > 8 else 0).getbbox()
    rgba = rgba.crop(box)
    side = max(rgba.size) + 2 * margin
    sq = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    sq.paste(rgba, ((side - rgba.width) // 2, (side - rgba.height) // 2))
    out = io.BytesIO()
    sq.save(out, 'PNG')
    return out.getvalue()


def cut_sheet_logo(sheet, box, white=245, marks='default', tm_area=60, tm_side=13, paper=None, inset=0, specks=False):
    """One logo of a white sheet: the white connected to the cell's border is the ground (white enclosed by the logo is
    the logo's); small separate marks ("TM") below the logo's middle or right of it are dropped ("right": only right of
    it; "none": keep every piece)."""
    rgb = np.asarray(sheet.crop(box).convert('RGB')).astype(int)
    if inset:
        rgb = rgb[inset:-inset, inset:-inset]
    keep = ~reach_border(rgb.min(axis=2) >= white)
    if specks:
        # Specks a card's border shading leaves: pieces at the crop's edge, or of a few pixels, besides the logo.
        lab, sizes = label(keep)
        if len(sizes) > 1:
            main = int(np.argmax(sizes))
            h, w = keep.shape
            for i, n in enumerate(sizes):
                if not i or i == main:
                    continue
                yy, xx = np.nonzero(lab == i)
                if n <= 10 or yy.min() == 0 or xx.min() == 0 or yy.max() == h - 1 or xx.max() == w - 1:
                    keep[lab == i] = False
    lab, sizes = label(keep)
    main = int(np.argmax(sizes))
    ys, xs = np.nonzero(lab == main)
    mid_y, right = (ys.min() + ys.max()) / 2, xs.max()
    for i, n in enumerate(sizes):
        if not i or i == main or marks == 'none' or n > tm_area:
            continue
        yy, xx = np.nonzero(lab == i)
        if max(np.ptp(xx), np.ptp(yy)) + 1 > tm_side:
            continue
        lower, beyond = yy.mean() >= mid_y, xx.mean() > right - 4
        if beyond or (marks == 'default' and lower):
            keep[lab == i] = False
    if paper is not None:
        return square_png(edge_alpha(rgb, keep, paper))
    return square_png(edge_alpha(rgb, keep))


# ------------------------------------------------------------------ cut-outs from coloured tiles (posters)

def seg_dist(px, a, b):
    """Distance of colours (…, 3) to the colour segment a → b, and the nearest colour on it."""
    ab = b - a
    t = np.clip(((px - a) * ab).sum(-1) / max(float((ab * ab).sum()), 1.0), 0, 1)
    near = a + t[..., None] * ab
    return np.linalg.norm(px - near, axis=-1), near


def cut_tile_logo(tile, thresh=38, inset=3, corner=8, marks='default', hull=False, shadow_corner='bl', ground=None, thin=True, crumbs=0):
    """One logo of a poster of coloured tiles, each with a long flat shadow: the tile's colour (its top-left corner) and
    the shadow's darker shade (the corner the shadow reaches) — and every blend between them, a little darker still —
    connected to the tile's border are the ground; the logo's outline stops the flood. Small separate marks ("®", "™",
    fine print) below / right of the logo are dropped ("none": keep every piece). `hull`: also keep what the logo's
    outline encloses on each row (a logo whose own colour matches the tile inside it). Its edge turns into alpha against
    the ground colour next to it (no coloured fringe)."""
    a = np.asarray(tile.convert('RGB')).astype(float)[inset:-inset, inset:-inset]
    if ground:
        # The ground's colours given (a patterned background: its light and dark shade), a little past both ends.
        bg, sh = np.array(ground[0], float), np.array(ground[1], float)
        bg, sh = bg + (bg - sh) * 0.25, sh + (sh - bg) * 0.25
    else:
        bg = np.median(a[:corner, :corner].reshape(-1, 3), axis=0)
        sc = {'bl': a[-corner:, :corner], 'br': a[-corner:, -corner:]}[shadow_corner]
        sh = np.median(sc.reshape(-1, 3), axis=0)
        if np.linalg.norm(sh - bg) < 6 or sh.sum() > bg.sum():
            sh = bg * 0.8
        sh = bg + (sh - bg) * 1.25
    d, ground = seg_dist(a, bg, sh)
    is_ground = d < thresh
    if thin:
        # The shadow's own edge (JPEG ringing) leaves thin lines of colours near the ground's: thin and near → ground.
        # (Off for small logos with thin lettering on a plain card: their strokes are thin and near too.)
        near = ~is_ground & (d < thresh * 2.2)
        core = near & ~shift_max(~near, 1)
        is_ground |= near & ~shift_max(core, 1)
    keep = ~reach_border(is_ground)
    if crumbs:
        # Specks of the ground's JPEG noise: tiny pieces whose colour stays close to it.
        lab, sizes = label(keep)
        for i, n in enumerate(sizes):
            if i and n <= crumbs and d[lab == i].max() < thresh * 2.5:
                keep[lab == i] = False

    def marks_out(mask, peel):
        # Small separate pieces ("®", "™", fine print) below / right of the logo; `peel`: looked for one pixel in, so a
        # mark touching the logo's outline comes apart (it is then removed with that pixel around it).
        probe = mask & ~shift_max(~mask, 1) if peel else mask
        lab, sizes = label(probe)
        if len(sizes) < 2:
            return mask
        main = int(np.argmax(sizes))
        ys, xs = np.nonzero(lab == main)
        bottom, right, mid_y = ys.max(), xs.max(), (ys.min() + ys.max()) / 2
        box = (ys.min() - 4, xs.min() - 4, ys.max() + 4, xs.max() + 4)
        out = mask.copy()
        for i, n in enumerate(sizes):
            if not i or i == main:
                continue
            yy, xx = np.nonzero(lab == i)
            small = n < 0.03 * sizes[main] and max(np.ptp(xx), np.ptp(yy)) + 1 <= 14
            below = yy.min() > bottom - 2 and np.ptp(yy) + 1 <= 10          # fine print under the logo
            # the next tile's edge, or a thin line the shadow left: at the crop's border, or a hairline — outside the
            # logo's own box (a small part of the logo — the Capitals' stars and lettering — stays)
            outside = yy.max() < box[0] or xx.max() < box[1] or yy.min() > box[2] or xx.min() > box[3]
            edge = outside and (yy.min() == 0 or xx.min() == 0 or yy.max() == mask.shape[0] - 1 or xx.max() == mask.shape[1] - 1)
            hairline = outside and n < 0.05 * sizes[main] and min(np.ptp(xx), np.ptp(yy)) + 1 <= 3
            if below or edge or hairline or (small and (yy.mean() >= mid_y or xx.mean() > right - 4)):
                piece = lab == i
                out &= ~(shift_max(piece, 1) if peel else piece)
        return out
    if marks != 'none':
        keep = marks_out(keep, False)
        keep = marks_out(keep, True)
        lab, sizes = label(keep)          # crumbs the marks left behind
        big = max(sizes[1:], default=0)
        for i, n in enumerate(sizes):
            if i and n < 0.004 * big:
                keep[lab == i] = False
    if hull:
        for y in range(keep.shape[0]):
            row = np.nonzero(keep[y])[0]
            if len(row):
                keep[y, row.min():row.max() + 1] = True
    # Edge: coverage from how far a pixel is from the ground towards the logo's colour nearby; that colour taken back.
    band = keep & shift_max(~keep, 1)
    local = shift_max(np.where(keep & ~band, d, 0), 2)
    local = np.where(local > 0, local, shift_max(np.where(keep, d, 0), 2))
    alpha = np.where(keep, 1.0, 0.0)
    alpha[band] = np.clip(d[band] / np.maximum(local[band], 1), 0, 1)
    colour = a.copy()
    k = band & (alpha > 0.02)
    colour[k] = ground[k] + (a[k] - ground[k]) / alpha[k][:, None]
    out = np.dstack([np.clip(colour, 0, 255), alpha * 255]).round().astype(np.uint8)
    return square_png(Image.fromarray(out, 'RGBA'))


def tile_colour(tile, inset=3, corner=8):
    """A poster tile's own colour (its top-left corner, where no shadow runs), as #rrggbb."""
    a = np.asarray(tile.convert('RGB')).astype(float)[inset:inset + corner, inset:inset + corner]
    return '#%02x%02x%02x' % tuple(int(v) for v in np.median(a.reshape(-1, 3), axis=0))


def mostly_white(path, share=0.6):
    """Whether most of a logo's visible pixels are near-white (it would vanish on the light badge plate)."""
    a = np.asarray(Image.open(path).convert('RGBA')).astype(int)
    vis = a[..., 3] > 128
    return bool(vis.any()) and float((vis & (a[..., :3].min(axis=2) > 215)).sum()) / float(vis.sum()) >= share


def card_tile(crop, radius=0.18, ss=4):
    """A logo too small and text-heavy to cut out cleanly, kept on its card's own colour: squared (the card colour —
    its top-left corner — fills the rest) with rounded corners; PNG bytes."""
    rgb = crop.convert('RGB')
    a = np.asarray(rgb).astype(float)
    colour = tuple(int(v) for v in np.median(a[:4, :4].reshape(-1, 3), axis=0))
    side = max(rgb.size)
    sq = Image.new('RGB', (side, side), colour)
    sq.paste(rgb, ((side - rgb.width) // 2, (side - rgb.height) // 2))
    mask = Image.new('L', (side * ss, side * ss), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, side * ss - 1, side * ss - 1), radius=int(side * ss * radius), fill=255)
    out = sq.convert('RGBA')
    out.putalpha(mask.resize((side, side), Image.LANCZOS))
    buf = io.BytesIO()
    out.save(buf, 'PNG')
    return buf.getvalue()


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
    ap.add_argument('--mlb', help='the owner\'s sheet of the 30 MLB logos laid out as in scripts/crests-mlb.json (read only)')
    ap.add_argument('--nhl', help='the owner\'s poster of the 32 NHL logos laid out as in scripts/crests-nhl.json (read only)')
    ap.add_argument('--nfl', help='the owner\'s poster of the 32 NFL logos laid out as in scripts/crests-nfl.json (read only)')
    ap.add_argument('--nbb', help='the owner\'s image of the 20 NBB logos laid out as in scripts/crests-nbb.json (read only)')
    ap.add_argument('--superliga-f', dest='slf', help='the owner\'s Superliga Feminina poster (scripts/crests-superliga-f.json; read only)')
    ap.add_argument('--superliga-m', dest='slm', help='the owner\'s Superliga Masculina poster (scripts/crests-superliga-m.json; read only)')
    ap.add_argument('--superliga-b', dest='slb', help='the owner\'s Superliga B poster (scripts/crests-superliga-b.json; read only)')
    ap.add_argument('--out', default=os.path.join(os.path.dirname(__file__), '..', 'apps', 'mobile', 'public', 'crests'))
    a = ap.parse_args()
    src, out = os.path.abspath(a.src), os.path.abspath(a.out)
    if out.startswith(src + os.sep) or (a.nba and out.startswith(os.path.abspath(a.nba) + os.sep)) \
            or any(f and out.startswith(os.path.dirname(os.path.abspath(f)) + os.sep) for f in (a.mlb, a.nhl, a.nfl, a.nbb, a.slf, a.slm, a.slb)):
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

    # League logos the owner supplied, one set per league (its manifest names the league, its sport and its folder;
    # matched for that sport's events only): cut out of their images when the set's flag is given; indexed whenever
    # their files are there.
    here = os.path.dirname(os.path.abspath(__file__))
    leagues = {}
    plates = {}
    for manifest_file, source in (('crests-nba.json', a.nba), ('crests-mlb.json', a.mlb), ('crests-nhl.json', a.nhl), ('crests-nfl.json', a.nfl), ('crests-nbb.json', a.nbb),
                                  ('crests-superliga-f.json', a.slf), ('crests-superliga-m.json', a.slm), ('crests-superliga-b.json', a.slb)):
        manifest = json.load(open(os.path.join(here, manifest_file), encoding='utf-8'))
        folder = manifest['folder']
        os.makedirs(os.path.join(out, folder), exist_ok=True)
        sheet = Image.open(source).convert('RGB') if source and any(k in manifest for k in ('grid', 'tiles', 'spots', 'cards')) else None
        rows = []
        # Plate colours already in the index (a run without this set's source keeps them).
        known_plates = {}
        try:
            old = json.load(open(os.path.join(out, 'index.json'), encoding='utf-8')).get('leagues', {}).get(manifest['league'], {})
            known_plates = {r[5]: r[7] for r in old.get('teams', []) if len(r) > 7}
        except (OSError, ValueError):
            pass
        for t in manifest['teams']:
            file = f"{folder}/{t['file']}.webp"
            if source and sheet is None:
                save_crest(cut_round_logo(open(os.path.join(source, t['source']), 'rb').read()), os.path.join(out, file))
            elif sheet is not None and 'cards' in manifest:
                # A poster of cards (logo above its caption): the logo's part of the card, cut out on the card's paper
                # colour — or, when too small and text-heavy to cut out cleanly ("mode": "tile"), on its card colour.
                g = manifest['cards']
                r, c = t['card']
                (x0, x1), (y0, _), (ix, top, bottom) = g['xs'][c - 1], g['ys'][r - 1], g['logo']
                bottom = t.get('bottom', bottom)          # a card whose caption runs on two lines starts higher
                if t.get('mode') == 'tile':
                    logo = card_tile(sheet.crop((x0 + g.get('tile_inset', 2), y0 + top, x1 - g.get('tile_inset', 2), y0 + bottom)))
                else:
                    logo = cut_sheet_logo(sheet, (x0 + ix, y0 + top, x1 - ix, y0 + bottom), g.get('white', 232), 'none', paper=g.get('paper'), specks=True)
                save_crest(logo, os.path.join(out, file))
            elif sheet is not None and 'spots' in manifest:
                g = manifest['spots']
                (x, y), (hx, hy) = t['at'], g['half']
                y += g.get('dy', 0)
                save_crest(cut_tile_logo(sheet.crop((x - hx, y - hy, x + hx, y + hy)), **{**g.get('cut', {}), **t.get('cut', {})}), os.path.join(out, file))
            elif sheet is not None and 'tiles' in manifest:
                g = manifest['tiles']
                r, c = t['tile']
                tile = sheet.crop((g['xs'][c - 1], g['ys'][r - 1], g['xs'][c], g['ys'][r]))
                if t.get('mode') == 'tile':      # too small and text-heavy to cut out cleanly: kept on its tile
                    i = g.get('tile_inset', 2)
                    logo = card_tile(tile.crop((i, i, tile.width - i, tile.height - i)))
                else:
                    logo = cut_tile_logo(tile, **{**g.get('cut', {}), **t.get('cut', {})})
                save_crest(logo, os.path.join(out, file))
                plates[file] = tile_colour(tile)
            elif sheet is not None:
                g = manifest['grid']
                x, y = g['cols'][t['cell'][1] - 1], g['rows'][t['cell'][0] - 1]
                hx, hy = g['half']
                logo = cut_sheet_logo(sheet, (x - hx, y - hy, x + hx, y + hy), g.get('white', 245), t.get('marks', 'default'))
                save_crest(logo, os.path.join(out, file))
            if source and t.get('opaque'):
                # White the logo encloses must have stayed: read the written file back and check its probe points.
                written = Image.open(os.path.join(out, file)).convert('RGBA')
                for fx, fy in t['opaque']:
                    alpha = written.getpixel((int(fx * written.width), int(fy * written.height)))[3]
                    if alpha < 200:
                        sys.exit(f"{t['name']}: the point ({fx}, {fy}) inside the logo came out transparent (alpha {alpha})")
            if os.path.exists(os.path.join(out, file)):
                total += os.path.getsize(os.path.join(out, file))
                row = [t['name'], t['short'], t['country'], 0, '', file, t['aliases']]
                if t.get('plate') == 'tile' and (plates.get(file) or known_plates.get(file)):
                    row.append(plates.get(file) or known_plates.get(file))     # white parts that matter (a wordmark): its tile colour
                elif t.get('mode') != 'tile' and mostly_white(os.path.join(out, file)):     # a tile has its own background
                    # A mostly white logo would vanish on the light badge plate: drawn on its poster tile's colour
                    # (Maple Leafs on navy, Jets on green), or on the dark plate when it came from a white sheet.
                    row.append(plates.get(file) or known_plates.get(file) or 'dark')
                rows.append(row)
        leagues[manifest['league']] = {'sport': manifest['sport'], 'teams': rows}

    try:
        rev = subprocess.run(['git', '-C', src, 'rev-parse', '--short', 'HEAD'], capture_output=True, text=True).stdout.strip()
    except OSError:
        rev = ''
    unknown = [n for n in TEAM_ALIASES if not any(t[0] == n for t in teams)]
    if unknown:
        print('aliases for teams not in the set:', ', '.join(unknown))
    index = {'v': 2, 'source': f'tactico-fc-app {rev}'.strip(), 'date': db.get('date', ''), 'teams': teams, 'comps': comps, 'leagues': leagues}
    with open(os.path.join(out, 'index.json'), 'w', encoding='utf-8') as f:
        json.dump(index, f, ensure_ascii=False, separators=(',', ':'))
    total += os.path.getsize(os.path.join(out, 'index.json'))
    league_counts = ', '.join(f"{len(v['teams'])} {k}" for k, v in leagues.items())
    print(f'{len(teams)} team crests, {len(comps)} competition logos, league logos: {league_counts}; {total / 1e6:.2f} MB written to {out}'
          + (f'; {len(missing)} teams without a crest file' if missing else ''))


if __name__ == '__main__':
    main()
