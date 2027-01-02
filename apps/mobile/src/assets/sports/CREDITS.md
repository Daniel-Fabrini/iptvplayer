# Sports photographs (Sports hub, Module 6)

Bundled backgrounds of the Sports hub's event cards and hero, used only when the provider's guide has no image for an
event. Each licence was checked on the photo's own page (Flickr licence link and licence id) on 2026-12-28 (the
volleyball photo on 2026-12-29). Changes made for the app: cropped to 16:9, resized to 1024×576 and re-encoded as WebP
(the football and volleyball photos also very lightly smoothed). Sports without a photo of their own use `other.webp`. The CC BY photographs are credited in the app under Settings → Sobre → "Fotografias de desporto".

| File | Subject | Source | Author | Licence |
|---|---|---|---|---|
| `football.webp` | Stadium at night | [Soccer Stadium](https://www.flickr.com/photos/56192190@N05/5203688754/) | martha_chapa95 | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) |
| `basketball.webp` | Basketball hoop | [Details of basketball hoop](https://www.flickr.com/photos/155403590@N07/41512057630/) | Dejan Krsmanovic | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) |
| `motorsport.webp` | Race track in the rain | [GT Race 2 - British GT Championship](https://www.flickr.com/photos/79478905@N04/51373082581/) | 35mmMan | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) |
| `combat.webp` | Empty boxing ring | [Boxing Ring](https://www.flickr.com/photos/184367221@N07/48711412483/) | Richard Presley | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) |
| `volleyball.webp` | Indoor volleyball hall (warm-up) | [Warm-up](https://www.flickr.com/photos/45778851@N00/2328365920/) | Bugeater | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) |
| `tennis.webp` | Tennis net | [tennis](https://www.flickr.com/photos/34017702@N00/30515698/) | dcJohn | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) |
| `other.webp` | Athletics track | [Race to the Horizon](https://www.flickr.com/photos/35671753@N02/49778751582/) | Roy Harryman | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `americanfootball.webp` | American football field (yard lines) | [10 20 30](https://www.flickr.com/photos/giophotos/5064328494/) | Giovanni Arteaga | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) |
| `icehockey.webp` | Ice hockey goal | [Hockey](https://www.flickr.com/photos/mark6mauno/14830578064/) | mark6mauno | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) |
| `baseball.webp` | Baseball stadium at night (wide) | [\[mobile\] Richmond v. Charlotte, Top of the 5th](https://www.flickr.com/photos/andrewbain/1261633343/) | Taber Andrew Bain | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) |
| `handball.webp` | Handball arena (wide) | [Handball](https://www.flickr.com/photos/fimbrethil/7747992778/) | Fimb | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) |
| `futsal.webp` | Futsal court | [Futsal](https://www.flickr.com/photos/phalinn/250719601/) | Mohd Fazlin Mohd Effendy Ooi | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) |
| `rugby.webp` | Rugby posts in a valley | [Rugby inna nature](https://www.flickr.com/photos/robeagle/4986609018/) | Roberto Costanzo | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) |
| `golf.webp` | Golf green with the pin | [Pin on the green](https://www.flickr.com/photos/winecountrymedia/23118082990/) | WineCountry Media | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) |
| `cycling.webp` | Peloton in the distance | [Peloton](https://www.flickr.com/photos/tjc/133179738/) | TimothyJ | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) |
| `swimming.webp` | Pool lane lines | [Lane Lines 1](https://www.flickr.com/photos/cantoni/4679568089/) | Brian Cantoni | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) |

None shows an identifiable person as its subject, and no crest, sponsor or livery is its focus (cars, crowd and boards
are small, distant or blurred; in the volleyball hall the players are small and in the middle distance, the hall is the
subject, and the wall banners and court sign are small; in the baseball stadium, the handball arena and the futsal court
the players are small and distant, the boards and the arena's marks small; the peloton is far off in a valley). Each
licence was checked on the photo's own page; all are cropped to 1024×576. Roller hockey, beach volleyball and esports
have no photo of their own (no free one without a player or a mark as its subject was found) and use the neutral one.

## Club, team and competition crests and logos (`apps/mobile/public/crests/`)

The football crests and competition logos bundled with the app come from the owner's own game data set
(tactico-fc-app); the 30 NBA team logos (`basketball/`) from images the owner supplied (`scripts/crests-nba.json`; each
round logo cut out of its picture, the caption and watermark left out); the 30 MLB team logos (`baseball/`) from one
sheet the owner supplied (`scripts/crests-mlb.json`; each cut out of its cell, the white around it made transparent, the
"TM" marks left out); the 32 NHL team logos (`hockey/`) from a poster the owner supplied (`scripts/crests-nhl.json`; each
tile's colour and shadow taken off, the "®" marks and the poster's fine print left out); the 32 NFL team logos
(`american-football/`) from a poster of the same kind (`scripts/crests-nfl.json`, cut the same way); the 20 NBB club
logos (`nbb/`) from an image the owner supplied (`scripts/crests-nbb.json`; each cut off its patterned blue); the 12 + 12
Superliga Feminina / Masculina club logos (`volleyball-f/`, `volleyball-m/`) from two posters the owner supplied
(`scripts/crests-superliga-f.json`, `-m.json`; marked "Arte ilustrativa": possibly stylised redraws; each cut out of its
card, or — too small and text-heavy to cut out cleanly — kept on its card colour as a rounded tile); the 21 readable
Superliga B club logos (`volleyball-b/`, `scripts/crests-superliga-b.json`; the tiles whose club could not be read are
left out). A logo that is
mostly white is drawn on its poster tile's colour. All are converted by `scripts/build-crests.py`
(at most 128 px, WebP with transparency). They are the clubs', teams' and competitions' own marks, **trademarks of their
respective owners, shown only to identify the teams and competitions** of the listings; they are not licensed by
Wikimedia nor under a free licence, and the owner chose to bundle them. The
app says so on the event page and in About. Crests found on Wikimedia Commons (teams the set does not have, other team
sports) are credited to Commons on the event page, as before.
