# Shared fixtures

Platform-neutral test inputs. The TypeScript tests in `../test` use them today; the Kotlin and Swift ports
must load the same files and assert the same results, so the three implementations behave the same.

| File | Shape |
|---|---|
| `provider-playlist.m3u` | Real-world provider conventions: country prefixes in groups, tvg-country, `.pt`/`.uk` tvg-ids, duplicates, CRLF-free |
| `guide.xml` | XMLTV with channel declarations, display-name variants, entities, CDATA, time zones |
| `xtream-*.json` | Xtream Codes API responses (mixed number/string field types, as seen in the wild) |

All names are fictional. URLs use the reserved `.test` / `example.com` domains.
