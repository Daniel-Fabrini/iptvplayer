# IPTV Player

A lightweight IPTV player that runs in the browser. It is plain HTML, CSS and JS: no build step and no backend.

## Features

- **Playlists:** load an M3U/M3U8 playlist from a URL, an Xtream Codes login (server + username + password) or a local file. Saved playlists persist in the browser.
- **Playback:** HLS (`.m3u8`) through [hls.js](https://github.com/video-dev/hls.js), MPEG-TS/FLV live streams through [mpegts.js](https://github.com/xqq/mpegts.js), and native playback for anything else (MP4, Safari HLS, …). Streams with no extension, such as Xtream `/live/...` URLs, try HLS first and fall back to MPEG-TS.
- **Channel list:** virtualized, so playlists with tens of thousands of channels stay fast. Channels are grouped by `group-title`, with search, favorites and recently watched.
- **Resume:** reopening the app brings back the last playlist and the last channel.
- **Deep links:** `index.html?playlist=<url>` loads a playlist directly.
- **Responsive layout:** works on desktop and mobile.

## Run

Serve the folder with any static web server:

```sh
python3 -m http.server 8000
# open http://localhost:8000
# or try the demo: http://localhost:8000/?playlist=samples/sample.m3u
```

Opening `index.html` straight from disk (`file://`) won't work, because browsers block ES modules there.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `/` | Search |
| `↑` / `↓` | Move the selection in the list |
| `Enter` | Play the selected channel |
| `PageUp` / `PageDown` | Previous / next channel |
| `Space` | Play / pause |
| `F` | Toggle favorite |
| `V` or double-click | Fullscreen |
| `M` | Mute |
| `Esc` | Leave the search box |

## Limitations

- **CORS:** the browser can only fetch playlists and streams from servers that allow cross-origin requests. Many IPTV providers don't. If a playlist or stream fails with a network/CORS error, run it through a CORS proxy you control, or download the playlist and load it as a file.
- **Mixed content:** if the player is served over HTTPS, browsers block `http://` streams. Serve it over plain HTTP (for example locally) to play HTTP-only providers.
- **Codecs:** browsers can't decode some codecs, such as HEVC on many platforms or AC-3 audio.
- `#EXTVLCOPT` user-agent/referrer hints are parsed but can't be applied, because browsers don't allow scripts to set those headers.

## Structure

```
index.html        markup + CDN scripts (hls.js, mpegts.js)
css/style.css     styles
js/m3u.js         M3U parser + Xtream URL builder
js/app.js         UI, virtual list, playback engines, persistence
samples/          demo playlist
```
