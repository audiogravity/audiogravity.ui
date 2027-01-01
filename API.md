# Audiogravi<sup>ty</sup> UI — Core API Contract

The UI communicates with the core exclusively via:
- **REST** (JSON over HTTPS) — all endpoints under the base URL
- **SSE** — real-time event stream at `/sse/dashboard`
- **WebSocket** — PTY terminal at `/sysinfo/terminal/ws`

Full interactive documentation is available at **`/docs`** (Swagger UI) — but only on a
core whose `API_DOCS_ENABLED` is on. It ships **off**: `/docs`, `/redoc` and
`/openapi.json` answer without a session, since Swagger fetches the schema from the
browser with no header of its own, so a box that left them mounted would serve the map of
its whole API to anything on the network. Off, the three routes answer **404** — they are
unmounted, not hidden. `.env.dev` carries the switch on, which is where the interface's
own tooling reads the schema.

---

## Base URL

`/api` on the interface's own server (`js/core/config.js`), which relays to the core —
`server.py` on a box, Vite's proxy in development — and strips `/api` on the way.

## Authentication

Every request carries the session of a signed-in account: `Authorization: Bearer <JWT>`,
the token `POST /auth/login` or a passkey sign-in returns, kept in `localStorage` /
`sessionStorage` depending on the user's persistence setting. There is no API key since
1.1.0: an `X-API-Key` header or `api_key` parameter is ignored.

**Without a session** the core answers **401** with a `WWW-Authenticate: Bearer` challenge
(`detail`: `Sign in required`) — except on the paths that answer anyone, each for a reason
(`core/auth.py`): `/`, `/status`, `/health`, `/license/status`; signing in (`/auth/login`,
`/auth/webauthn/login/begin`, `/auth/webauthn/login/complete`); the push subscription
(`/push/vapid-public-key`, `/push/subscribe`, `/push/unsubscribe`); `/audio_pipeline/cover`
(an `<img>` sends no header); `/config_validation/validate` and `/profiles/configuration`
(the root helper `ag-apply-audio-config` has no account); the API reference when it is on;
and what devices pull without a header — `/qobuz/stream/*`, `/tidal/stream/*`,
`/highresaudio/stream/*`, the signed `/library/stream/*`, `/library/signed/*`,
`/library/flac/*`, `/library/remote-flac/*` and `/audio_pipeline/library-cover/*`,
`/qobuz/oauth/*`, and the UPnP event callback `/upnp-renderer/{udn}/notify`.

**Event streams** — `/sse/dashboard`, `/player/state`, `/player/levels` — take their session in
the address, `?token=<JWT>` (GET only), because an EventSource sends no header; no other path
reads a token from the address. The session is
checked when the stream opens, so an open stream outlives it, and an EventSource never shows
the status it was refused with: when a stream fails, the interface asks `GET /auth/session`.

**A session ends** before its token expires when its account changes — a new password, a
new role, disabled, deleted, or deleted and created again under the same name. From the
next request on, the token is refused with **401** and a `WWW-Authenticate: Bearer`
challenge (`detail`: `Session ended — sign in again`, or `Invalid or expired token`) on
every path but the public ones, and the client signs in again. A 401
**without** that challenge — a password re-typed wrong for a sensitive action, a streaming
service refusing its login — does not end the session. An open `/sysinfo/terminal/ws`
checks its session again every 15 s and closes with code **4001** once it has ended.

**Guests** (role `guest`) read everything but `/auth/users*`, the logs and the admin
routes, and control what is playing: `/player/control`, `/player/source`,
`/player/sleep-timer`, `/hqplayer/volume`, `/upnp-renderer/{udn}/volume`,
`/cast-renderer/{id}/volume` and `/airplay-renderer/{id}/volume`.
Every other write route answers **403** to a guest token.

---

## Endpoint groups

### Auth — `/auth/*`
| Method | Path | Description |
|---|---|---|
| POST | `/auth/login` | Password login → JWT |
| POST | `/auth/logout` | Invalidate session |
| GET | `/auth/session` | The current session's account → `{ username, role }`. **401** with `WWW-Authenticate: Bearer` once it has expired or been ended. Asked by the interface when a live stream fails |
| GET | `/auth/users` | List users (admin) |
| POST | `/auth/users` | Create user (admin) |
| PATCH | `/auth/users/{username}` | Update a user (`password`, `role`, `enabled`, `persistent_auth`). **400** for your own account disabled or given another role, and for a protected account (the built-in `admin`) disabled or given another role. A new password, a new role or disabling ends the account's sessions; when that ends the caller's own (their own password), the response carries **`access_token`** to replace theirs — `null` otherwise |
| DELETE | `/auth/users/{username}` | Delete a user |
| GET | `/auth/users/active` | Usernames holding a live SSE connection (admin) — feeds the online mark on each user card |
| POST | `/auth/webauthn/register/begin` | Start passkey registration |
| POST | `/auth/webauthn/register/complete` | Complete passkey registration |
| POST | `/auth/webauthn/login/begin` | Start passkey login — always **200** with authentication options (empty `allowCredentials` when the user is unknown or has no passkeys); never 404, whatever the username |
| POST | `/auth/webauthn/login/complete` | Complete passkey login |
| GET | `/auth/webauthn/credentials` | List registered passkeys |
| DELETE | `/auth/webauthn/credentials/{id}` | Remove passkey |

### Audio Pipeline — `/audio_pipeline/*`
| Method | Path | Description |
|---|---|---|
| GET | `/audio_pipeline/current` | Current pipeline state + now playing. The streamer node's `metadata` may carry `unmatched_outputs` — `[{ label, output_type, hw }]`, the outputs currently carrying audio whose connector kind no declared topology port mentions; absent when idle or fully described. Each service of a node's `internal_services` carries `steerable`: `true` when its output can be changed (`POST /steering/switch-output`), `false` when it cannot — the NAA —, `null` when not known: offer the switch unless it is `false`. Those of the box carry the output they are set to: `current_output`, the port of the topology (`"toslink"`), `null` when no port is that output, and `current_device`, its address as `GET /steering/status` writes it (`"hw:CARD=PCH,DEV=1"`), `null` when not known. The NAA's (`networkaudiod`), which the HQPlayer that streams to it chooses, is the one it plays on, both `null` while it plays nothing. While a network speaker (UPnP, Google Cast or AirPlay) is selected, the chain ends with it: a device node `id: "network_speaker"` (`device_type: "output"`, `metadata.topology_type: "network_speaker"`, `metadata.speaker_kind` `upnp_renderer`\|`cast_renderer`\|`airplay_renderer`, `metadata.speaker_id`, `metadata.reachable`, `metadata.source_id` the service node whose music goes there), reached from the streamer by a `link_type: "network"` link (`connector` `upnp`\|`cast`\|`airplay`), `active` while the box serves the track it plays — not for a station or a media server's track a UPnP or Cast speaker fetches itself; an AirPlay speaker receives every track from the box; its service among the streamer's `internal_services` (`id` the speaker's kind), with `service_now_playing[<kind>]` while it plays or is paused; and a service node `src_upnp_renderer`\|`src_cast_renderer`\|`src_airplay_renderer`, `status: "active"` then. While the Roon zone shown plays or is paused elsewhere than on this box's DAC (`zone_elsewhere`), a device node stands for it: `id: "roon_zone"` (`device_type: "output"`, `name` the zone's, `metadata.topology_type: "roon_zone"`, `metadata.zone_id`, `metadata.source_id` `src_mono-sgen`), reached by a `link_type: "network"` link, with no `connector`, from the machine Roon Server runs on — the streamer or a `server` node —, by none when the chain describes no such machine; the track is then in that machine's `service_now_playing` or `now_playing`, with its `source_format` as in that zone's `sources[]` entry of the player state. What Roon plays on the box beside it is a service node of its own, `src_roon`. While the box's Roon zone plays or is paused, the first `device_type: "server"` node carries `metadata.now_playing` — `{ title, artist, album, state, source_format, volume }`: `state` `playing`\|`paused`; `source_format` the same text as `source_format` in that zone's `sources[]` entry of the player state (see *Roon's format* under `/player/state`), `null` when not known; `volume` 0–100, `null` when Roon gives none. |

| GET | `/audio_pipeline/topology/view` | Read `audio-topology.json` (user-declared hi-fi chain) |
| POST | `/audio_pipeline/topology/save` | Write `audio-topology.json` (auto-backup + hot-reload) |
| GET | `/audio_pipeline/album-tracks` | Tracklist of the album being played — each track once, in disc then track order |
| GET | `/audio_pipeline/cover` | Resolve cover art for a now-playing item |
| POST | `/audio_pipeline/control` | Transport command — body `{ source_id, control_id?, action, volume?/seek_position? }`. The returned `success` reflects **MPD's verdict for every action**: `false` means **no change was confirmed** — the device refused (a live radio stream, a Tidal first listen still downloading, a mixerless output) or the exchange timed out before a verdict. A client that flipped its UI optimistically should flip it back; the state published on the SSE bus right after **every** control is the reference to converge on. **On the HQPlayer path a timed-out verdict is now rarer, not impossible**: HQPlayer answers the first command of a connection after a delay of its own (2.37–4.55 s measured across the LAN on a *stopped* instance), and the wait for a command is 8 s — so `false` still means "not confirmed", never "not done". The SSE state remains the reference |
| GET | `/audio_pipeline/library-cover/{path}?sig=` | **Renderer-facing** (public, HMAC-signed): local-library album art for a cast file's `albumArtURI`. Not called by the UI. |

### Library — `/library/*`

> **What a streaming route answers when it cannot serve.** From one shared rule on
> **most** Qobuz, Tidal and HIGHRESAUDIO shelves:
> **503** the service is not connected or not reachable · **500** `"<Service> unavailable"`,
> the last resort — Qobuz out of reach still answers it. The 503 message is the core's own
> and is meant to be shown as-is.
>
> **504 — HIGHRESAUDIO only.** It means the service is answering, slowly. Only HRA reports
> that condition (`HighresaudioTimeout`), so a Qobuz or Tidal shelf never answers 504 however
> slow the provider is — do not code for it there. Until 0.9.52 it existed on the HRA advanced
> search alone; every other HRA shelf answered a generic 500 when the catalogue took its time.
> Its message is the core's own too; a 503 or 504 carrying **no** message came from a proxy in
> front of the box, not from the box.
>
> ⚠️ **Three routes map their errors differently and must be handled on their own**, so
> do not code one handler for "every shelf": `/library/qobuz-featured` answers **400**
> on an unknown shelf name; `/library/tidal-page` and `/library/tidal-section` answer
> **400** on a malformed path or key — where the shared rule turns the same class of
> failure into a 500. The local-library, queue, Roon-status, UPnP and favourites routes
> keep their own codes too (favourites answer **502**).

> **`genre` on a `LibraryTrack`** — the track's genre in the box's common list of 23
> (`Jazz`, `Pop/Rock`, `Soul & R&B`…), filled where the service names it with the track:
> Qobuz (albums, playlists, search) and HIGHRESAUDIO albums. `null` elsewhere — Tidal and
> HIGHRESAUDIO playlists name it only once a track plays (`sources[].genre` on the player),
> and the local library's tracks.

> **Reading a list to its end.** The routes that answer a grid of albums or playlists take
> `offset` and `limit`; `/library/playlists` alone answers whole. A page with fewer rows than
> `limit` is **not** always the last: a service can drop from a page what it no longer serves.
> Ask on, moving `offset` by the `limit` asked for, until a page comes back **empty** — an
> `offset` past the end is an empty page, never an error. An album can come back on two pages
> when the service's own list moves in between: its `id` tells.

| Method | Path | Description |
|---|---|---|
| GET | `/library/albums` | List albums — `?source_id=`, optional `?artist_id=` (the artist's name on a local source and on HIGHRESAUDIO; on Qobuz, Tidal and Roon, the `id` that `/library/search` gave), `?zone_id=` (Roon: required), optional `?sort=title\|added`, optional `?refresh=true` (rebuild the list from MPD's database instead of serving the core's cached list — it does **not** make MPD read the music folder: `POST /library/rescan` does. Never send it for paging or for changing `sort`. Not needed after a rescan that ended: the cached list is dropped as soon as MPD's own database changes — send it when a Refresh could not end its rescan. Only local (MPD) sources hold such a list; streaming sources and Roon page from the provider and ignore the parameter, so it is accepted on any source and acted on by those). **503** with a message meant to be shown as-is when the local source cannot answer for a reason that is not an empty collection: MPD stopped, or going away while it answers, or **no music library configured on the box** |
| POST | `/library/rescan?source_id=` | Have MPD read the music folder again, so music copied into it reaches the library → `{ scanning, changed }`. Local (MPD) sources only. Waits for the scans to end, **40 s at most** (the answer comes within 52.5 s): `scanning: false` — done, reload the albums; `scanning: true` — still reading, ask `GET /library/rescan` until it says `false`. With `scanning: false`, `changed` says what the scan did: `true` it changed the library (music added to, removed from or modified in the music folder), `false` the music folder had not changed since it was last read, `null` when it cannot be told; always `null` while `scanning` is `true`. The scan that answers always begins after the request — behind one already running if need be; requests that come together share one. **Do not retry it automatically, nor send it again while `scanning` is `true`**: use the GET. **400** not a source of this box, or not an MPD source · **409** with a message meant to be shown as-is: the music folder reads as empty or does not answer while the library holds music (a NAS that is off, a share not mounted) — no scan is asked for, the library is left as it is · **503** with a message meant to be shown as-is: MPD stopped, no music library on the box, MPD not answering · **500** `"Library unavailable"`. Open to guests |
| GET | `/library/rescan?source_id=` | Wait, **40 s at most** (answer within 52.5 s), until MPD reads the music folder no more — the scan running and any queued → `{ scanning, changed }`, `changed` as the POST gives it. Never starts a scan. Send it only to follow a POST that answered `scanning: true`. Same errors as the POST |
| GET | `/library/queue` | Current playback queue — `?source_id=`, optional `?limit=` |
| POST | `/library/queue` | Add or play a library item — body `{ source_id, item_id, item_type, action, duration?, start_index?, start_item_id? }` (`duration` in seconds, 0–86400: for UPnP tracks, whose length MPD cannot know before decoding the stream — it feeds the queue display). `start_index` (0 = the first track) and `start_item_id` (that track's id, as the listing gave it) queue an album or a playlist **from one of its tracks** — the tracks before it are left out. The core reads the list again: a track that moved in between starts where it now is, one that left the list is **400**. HIGHRESAUDIO, Qobuz and media server albums and playlists only — **400** with either field anywhere else. **The box's library**: an album no longer in it is **400** with `This album is no longer in the library`, meant to be shown as it comes — the queue and what plays are left as they are —, and so is a track sent to a network speaker or to HQPlayer (`This track…`); **503**, with the reason, when the box has no library or MPD could not search it. **A media server** (`source_id` `upnp:<udn>`): a track is `item_type` `track` with its `res` as `item_id`; an album or a playlist is `item_type` `album` or `playlist` with the container's `id` from `/library/upnp-browse` as `item_id`, queued whole in the server's order; **503** when the server does not answer, in the words of `/library/upnp-browse`. **More than 5,000 tracks** in one album or playlist — a media server's, Tidal's or Qobuz's — is **400**, the message saying how many it holds: nothing is queued. **On a network speaker** the answer says what it took: `tracks`, how many; `left_out`, how many it did not; `dsd`, how many of these are DSD files, which a Google Cast or an AirPlay speaker does not play. **Roon**: `zone_id` is required; `item_id` is the `id` the album or the track was listed with — opaque, and good only until Roon's list is opened again. Send with it `item_title`, `artist_id` (the row's `artist`), `hierarchy` (`browse` for the album grid and an artist's albums, `search` for a search) and, for a search, `search_query` (the words searched for): the core finds the row again by them. `play` replaces the zone's queue, `add` joins its end. **400** `This album is no longer in the library` (`This track…`) and **503** with Roon's reason, both meant to be shown as they come |
| DELETE | `/library/queue/{queue_id}` | Remove one track — `?source_id=` |
| POST | `/library/queue/{queue_id}/move` | Move one track beside another — `?source_id=`, body `{ before }` or `{ after }` |
| POST | `/library/queue/{queue_id}/play` | Play one track of the queue — `?source_id=` |
| POST | `/library/queue/output/{position}/play` | Play one track of the list AG sent to HQPlayer or a network speaker — `?source_id=&output=&item=` |
| GET | `/library/favorite-ids?source_id=&item_type=album` | Favorited item ids on a streaming source (Qobuz/Tidal/HRA) → `{ ids: [...] }`. Used to render the accurate ★ state on browse/search grids |
| POST | `/library/favorite` | Add an item to a streaming source's favorites — body `FavoriteRequest { source_id, item_id, item_type: "album" }` |
| DELETE | `/library/favorite?source_id=&item_id=&item_type=album` | Remove an item from a streaming source's favorites |
| GET | `/library/playlists?source_id=` | The account's own playlists on a streaming source — the ones an item can be added to (HIGHRESAUDIO and Qobuz; on Qobuz, only the playlists the account owns, not those it follows) → `LibraryAlbum[]`, ids `mine:<n>`, description in `artist` (HIGHRESAUDIO) or the owner's name (Qobuz). A playlist just created, renamed or deleted is listed as it now is at once, even before the service's own list catches up. **400** for a source whose playlists cannot be edited |
| POST | `/library/playlists` | Create a playlist in that account — body `{ source_id, title (1–100 chars), description? (≤ 500) }` → `{ id, title }`. On Qobuz it is created **private**. **Do not retry it automatically**: an answer lost on the way back would create a second playlist |
| POST | `/library/playlists/add` | Add a track or a whole album to one of those playlists — body `{ source_id, playlist_id, item_id, item_type: "track"\|"album" }` → `{ added, already }`: tracks written, and tracks the playlist already held — nothing is ever added twice. `item_id` is a track's id as the library lists it (the player's `content_item_id` for the track playing now) or an album id. **400** refused, with the reason: a playlist that is not the account's own or no longer exists, a purchased (`vault:`) item, a write the service refused (a full Qobuz playlist, in Qobuz's own words). **503** / **504** the service failed or was too slow |
| POST | `/library/playlists/remove` | Take a track out of one of those playlists — body `{ source_id, playlist_id, item_id }` → `{ removed: 1\|0 }` (0: the playlist no longer held it). Every copy of the track goes. **400** / **503** / **504** as for `add`. Not retried automatically either |
| PUT | `/library/playlists` | Rename one of those playlists — body `{ source_id, playlist_id, title (1–100 chars), description? (≤ 500) }` → `{ id, title }`. An empty `description` clears it; **left out, the current one is kept**. **400** / **503** / **504** as for `add` |
| DELETE | `/library/playlists?source_id=&playlist_id=` | Delete one of those playlists → `{ deleted: true }`; it leaves `GET /library/playlists` at once. **Do not retry it automatically**: a deletion that went through answers **400** the second time. **400** / **503** / **504** as for `add` |
| GET | `/library/playlist-tracks?source_id=&playlist_id=` | The tracks of a playlist — the account's own or the service's (HIGHRESAUDIO and Qobuz) → `LibraryTrack[]`, every one of them however long the playlist. Numbered as listed: `track_number - 1` and `id` are the `start_index` and `start_item_id` that play the playlist from that track. **400** for a source whose playlists cannot be opened, and for a playlist that does not exist or no longer does (HIGHRESAUDIO: an account playlist). Open to guests, like the rest of the browse |
| GET | `/library/stream/{path}?sig=` | **Renderer-facing** (public, HMAC-signed, HTTP Range/206): serves a local-library file for a remote renderer to pull. Not called by the UI. |
| GET | `/library/signed/{sig}/{path}` | **HQPlayer-facing** (public, HMAC-signed): the same files, with the signature as a path segment so the URL ends with the file's extension — HQPlayer picks its decoder from it. An MP3 is sent without a size and from its first audio frame (HQPlayer keeps neither a sized MP3 nor one opening with its tag), and HQPlayer is given its address on [the box's relay](#routes-absent-from-docs). Not called by the UI. |
| GET | `/library/flac/{sig}/{path}.flac` | **HQPlayer-facing** (public, HMAC-signed, HTTP Range/206): a local-library file in a format HQPlayer cannot decode — ALAC or AAC in an M4A, Ogg, WMA, APE… — converted to FLAC on demand and kept in a bounded on-disk cache. The conversion is a **complete** file, served with its size and byte ranges, so HQPlayer can seek inside it. The signature covers the library path; the URL ends in `.flac` because HQPlayer picks its decoder from there. Answers **415** for a format served as it is (DSD is never converted), **502** when the conversion fails. Not called by the UI. |
| GET | `/library/remote-flac/{sig}/{res}.flac` | **HQPlayer-facing** (public, HMAC-signed, HTTP Range/206): the same conversion for a track AG does not hold — a media server's own address, quoted whole into one path segment and signed as such. ffmpeg fetches it. Same 415 / 502. Not called by the UI. |
| POST | `/library/upnp-play` | Play or enqueue a UPnP item — body `{ source_id, res, title?, art_uri?, server_name?, duration?, action }`. ⚠️ `source_id` names the **media server being browsed** (`upnp:<udn>`), not an MPD source: it is registered with the stream so the player state can say which server the audio came from. Anything else still plays — the MPD output is chosen on its own — but the stream then lights no source card, and two servers sharing a friendly name become indistinguishable |
| GET | `/library/upnp-browse?location=<device_url>&object_id=…&title=…&offset=…&limit=…` | Browse ContentDirectory — one page of the children of `object_id` (`0`, the root) on the server at the `location` device URL → `{ title, total, offset, items }`. `offset` (default 0) and `limit` (1–500, default 200) page the level; `total` is its count of entries as the server gives it — **0 when the server does not give one**: a full page may then be followed by more, an empty one ends the level. Each item carries `hint` (`container` or `item`), `res` (a track's stream URL), **`duration`** (seconds, from DIDL `res@duration`, `null` when the server publishes none) and `upnp_class`, its DIDL class: `object.container.album.musicAlbum` (or a bare `object.container.album`) is an album and `object.container.playlistContainer` a playlist — their `id` is what `POST /library/queue` plays whole. **503** with `This media server does not answer — is it switched on?`, meant to be shown as it comes, when nothing takes a connection at `location` within 3.5 s; **500** when the server fails otherwise |
| GET | `/library/search?location=<device_url>` | Search UPnP ContentDirectory — takes a `location` device URL; same **503** as `/library/upnp-browse` when the server does not answer. On a local (MPD) source, same **503** as `/library/albums` for a stopped daemon or a box with no library — rather than "no results", which reads as "your music does not contain that". On Tidal, tracks, albums and artists are asked for apart: a list that could not be had is empty beside the other two, and the three failing is **503** with the reason. On Roon, `zone_id` is required: `limit` artists, albums and tracks at most, each read from Roon's own section, the artists it has no album of left out; **503** with Roon's reason |
| GET | `/library/upnp-known-servers` | The UPnP servers the box knows — `[{ id, friendly_name, control_url, location, manufacturer }]`: every one a scan has found, whether it answered the last one or not, until it is removed or another server answers at its address. Read from the box, without a scan; `location` is what `/library/upnp-browse` and `/library/search` take |
| GET | `/library/upnp-servers` | Scan for UPnP servers — `?timeout=` 1–15 s (default 5) of listening; `?hosts=`, comma-separated, for those the multicast does not reach: an IP, `host:port` or a device URL. Returns the servers that answered, in the same form as `/library/upnp-known-servers`, and adds them to the known ones |
| GET | `/library/roon-status` | Where the Roon setup stands — `{ state, zones, extension_name }`. `state` is one of `no_endpoint` (no Roon Bridge or Roon Server running on the box), `core_not_found` (no Core answering), `waiting_authorization` (the extension has to be enabled in Roon → Settings → Extensions), `connected`, `checking` (an attempt is running — the call returns at once rather than holding for it, so poll), or `unknown` (nothing attempted, or a failure whose cause the box could not name). `extension_name` is the label to look for in Roon's list. Asked while no Core is connected, it has one looked for — every 10 s at most — and may take 2 s to answer |
| GET | `/library/roon-zones` | List Roon zones → `[{ zone_id, display_name, state }]`, empty while no Core is connected. `state` is Roon's: `playing`, `loading`, `paused` or `stopped`. The `roon_zones` event sends the same list each time one changes ([SSE events](#sse-events)) |
| POST | `/library/roon-transfer` | Move the music of a Roon zone to another — body `{ from_zone_id, to_zone_id }` → `{ ok, chosen }`. The queue of the first goes on in the second, whose own it replaces, and the second becomes the zone chosen (`chosen_zone` of the player state); `chosen: false` when another zone or source was chosen meanwhile, which stands. Answers once the music is there, **6 s at most**. **503** with the reason when Roon refuses, does not answer and moved nothing, no longer has one of the zones, or is not connected: nothing is chosen then. Guest **403** |
| GET | `/library/roon-browse?zone_id=…` | Browse Roon's own tree → `{ title, total, level, offset, items }`, each item `{ id, title, subtitle, hint, image_key }`. Alone, it opens the tree at its root; `item_key` (an item's `id`) opens that row; `back=true` goes up one level. **`level`** — how deep a list is, 0 at the root, as every answer says — reads the list open there from `offset` on, `limit` rows (1–500, default 100), and moves nothing: use it to go back to a list on the way and to read on in the one on screen; it can be asked again. `offset` alone, past 0, reads on in the list opened last. **`session`** (64 characters at most) names the browser on screen: Roon keeps where each one stands, and those that give none share one place. A row whose `hint` is `action` is for `/library/roon-action`: opened here, Roon **runs** it, and the answer carries `action` and no item. **410** `Roon has closed this list: open it again`: the list or the row is no longer there — start again from the root. **503** with the reason, meant to be shown as it comes |
| POST | `/library/roon-action?zone_id=…&item_key=…` | Run an action of Roon's tree (*Play Now*, *Queue*…): the `id` of an item whose `hint` is `action`, with the `session` and the `level` of the list it is in → `{ ok, action_name, list }`. Roon then closes that menu: `list` is the one it goes back to, as `/library/roon-browse` gives it, or `null`. **410** as there: nothing was run. **503** with the reason, meant to be shown as it comes. **Do not retry it automatically**: an answer lost on the way back would add the music twice |
| DELETE | `/library/upnp-known-servers/{server_id}` | Forget a persisted UPnP server |
| GET | `/library/qobuz-shelves` | Qobuz catalogue shelves — `[{title, label}]`. Same shape as `highresaudio-categories`, so one strip renders both. `title` is what `qobuz-featured` takes as `type` |
| GET | `/library/qobuz-featured?type=<title>` | Album grid of one Qobuz shelf. `type` comes from `qobuz-shelves`; anything else is **400**, refused against the core's own closed list before any call reaches Qobuz — not 503, which would invite a retry of a request that can never succeed. To browse a genre use `qobuz-genre` — a genre narrows a shelf rather than being one |
| GET | `/library/qobuz-genres` | Qobuz genres with their sub-genres, alphabetical at both levels — `[{title, path, subgenres}]`. **`path` is opaque**: Qobuz's is a numeric id, HRA's a title path. Round-trip it, display `title`, never parse it — four genre names carry a `/` of their own (*Pop/Rock*, *Soul/Funk/R&B*, *Hip-Hop/Rap*, *Blues/Country/Folk*). Two genres publish one sub-genre or none |
| GET | `/library/qobuz-genre?genre=<path>` | Album grid of a Qobuz genre or sub-genre. Browses the Selection shelf: Qobuz has no albums-of-a-genre endpoint, and Selection is the only shelf where a sub-genre answers at all. An unknown path yields `[]` |
| GET | `/library/qobuz-purchases` | Albums the account bought. Unlike HRA's Vault the ids carry **no marker** — a purchased album reads and plays through the ordinary Qobuz path |
| GET | `/library/qobuz-playlists?type=editorial\|mine&tag=&genre=` | One of the two Qobuz playlist trees, as albums. Both trees share one id space, so an id goes to `/library/playlist-tracks` on its own. In `mine`, a playlist the account owns comes back as `mine:<id>` — the id `/library/playlists*` edit it by — and one it only follows keeps its bare id; every route that reads a playlist takes either form. `type` defaults to `editorial`; any other value is **422**. `tag` narrows `editorial` to one category — a `title` from `qobuz-playlist-tags`; `genre` to one genre — a **top-level** `path` from `qobuz-genres` (a sub-genre almost never holds a selection). The two combine; an unknown value of either answers `[]`; both are ignored for `mine`. **Covers**: `editorial` carries Qobuz's landscape artwork (800 × 380 or 400 × 190) — draw it 2:1, like HRA's selections; `mine` carries square album covers |
| GET | `/library/qobuz-playlist-tags` | The categories Qobuz files its editorial playlists under — `[{title, label, holds}]`, in **Qobuz's own order**. `title` (Qobuz's slug, e.g. `hi-res`) is what `qobuz-playlists` takes as `tag`; `label` is the English name to display; `holds` is `playlists`. A filter, not a partition: one playlist can sit in several categories |
| GET | `/library/tidal-shelves` | Tidal catalogue shelves — `[{title, label, holds}]`, same shape as `qobuz-shelves`. Shelves that hold nothing are left out: Tidal's own `hasAlbums` flag is **not** trusted (one shelf sets it and answers 404, another clears it and holds 281 playlists), so the core asks. **Read `holds`** — a shelf serves albums *or* playlists, *Exclusif* is 281 playlists and no album, and both arrive in the album model |
| GET | `/library/tidal-genres` | Tidal genres — `[{title, path, subgenres}]`, alphabetical **by displayed label**. `subgenres` is always `[]`: Tidal publishes none, so the strip never drills. **`path` is opaque** — Tidal's slug differs from its name (`Hiphop` displays as *Hip Hop / Rap*, `Film` as *Bandes originales*) |
| GET | `/library/tidal-moods` | Tidal moods — same shape as `tidal-shelves`. They hold playlists, never albums |
| GET | `/library/tidal-list?kind=shelves\|genres\|moods&path=<key>` | The grid of one entry of one of the three lists above. `kind` says which list, `path` is that entry's key. An unknown `path` yields `[]`, never an error. Any other `kind` is **422** |
| GET | `/library/tidal-explore` | The entries of Tidal's own Explore tree — its genres, moods and activities, decades, and New / Top / Videos / HiRes / Clean Content, flattened into one strip in Tidal's order. Each `title` is a page path for `tidal-page` |
| GET | `/library/tidal-page?path=<pages/…>` | One Explore page: `{title, links, sections}`. It holds **either** `links` to further pages (*Record Labels* is 52 of them) **or** `sections` of content — drill the links in place, show the sections as a strip. A section's `title` is the opaque key for `tidal-section`, and its `holds` says whether the grid will be albums or playlists. A `path` not shaped like one of Tidal's is **400**: it reaches a URL on the box's authenticated session |
| GET | `/library/tidal-section?key=<pages/data/…>` | The grid of one section — albums, or playlists mapped to the album model. Pages properly; the key is the section's own handle, the only one Tidal offers, since it reorders the modules between calls. A malformed `key` is **400** |
| GET | `/library/tidal-charts` | Tidal's chart playlists, from its own Top page. Tidal exposes **no** chart endpoint (`charts`, `charts/albums`, `pages/charts` all 404). Nothing keys on a heading: the previous reading kept modules whose *title* held `chart`, Tidal renamed that row, and this answered empty for everyone |
| GET | `/library/tidal-editorial` | The playlists Tidal's editors put on its home page, **minus** the chart ones — those have a shelf of their own and were appearing under both. Still answers (un-deduplicated) if the chart page cannot be read |
| GET | `/library/tidal-playlists` | Tidal user playlists |
| GET | `/library/highresaudio-categories` | HRA shop categories — `[{title, label}]`, in the order HRA publishes them |
| GET | `/library/highresaudio-category?category=<title>` | HRA shop category album grid (e.g. `Editors Choice`, `Bestsellers`) |
| GET | `/library/highresaudio-genres` | HRA genres with their sub-genres — `[{title, path, subgenres}]`, **alphabetical at both levels** |
| GET | `/library/highresaudio-genre?genre=<path>` | Album grid of a genre or sub-genre (`Jazz`, `Jazz/Bebop`) |
| GET | `/library/highresaudio-search-filters` | What an HRA search can be narrowed and ordered by: `{formats, moods, sorts}` |
| GET | `/library/highresaudio-search` | HRA search narrowed by `q`, `artist`, `composer`, `label`, `release`, `format`, `mood`, `genre`, `subgenre` and ordered by `sort` — albums only. **Every parameter is optional**; an unknown `sort` answers `400` — see below |
| GET | `/library/highresaudio-labels` | HRA record labels — `[{title, label}]`, same shape as the categories, in the order HRA publishes them |
| GET | `/library/highresaudio-label?label=<title>` | Album grid of one record label (`2L`, `ECM`…). Unknown titles answer `200 []` |
| GET | `/library/highresaudio-charts` | HRA's chart — the albums their own front page ranks. Paged with `offset`/`limit`; publishes no total |
| GET | `/library/highresaudio-playlist-groups?type=genre\|theme` | The genres or the themes HRA files its editorial playlists under — `[{title, label}]`, **alphabetical** |
| GET | `/library/highresaudio-playlists?type=editorial\|mine[&category=…\|&group_type=genre\|theme&group=…]` | HRA playlists: the selections HRA publishes, or the account's own. Mapped to the album model, like the Qobuz/Tidal twins. `category` narrows the editorial tree to one shelf; `group_type`+`group` browse it by one of HRA's groupings instead — see below |
| GET | `/library/highresaudio-vault` | The albums the account purchased (HRA's VirtualVault), paged with `offset`/`limit`. Ids carry a `vault:` prefix — see below. Playable without a subscription; an account that bought nothing answers `200 []` |

> **`source_id` — an unknown id is an error, a source with no local catalogue is not.**
> `/library/albums` and `/library/search` answer the same way, because the status depends on
> the source and not on which of the two was asked. An id no source on this box carries
> answers **400**; a real source that simply holds no local catalogue — the radio, an input —
> answers **200** with an empty result. They used to disagree: `albums` answered 200 with an
> empty list even for a mistyped id, which reads as "this source is empty" and hides the
> typo, while `search` answered 400 even for a legitimate source.


> **HRA categories — `title` is the key, `label` is what you show.** `title` is HRA's own
> string and the ONLY value `/library/highresaudio-category` accepts; four categories come
> back in German whatever the language asked for, so the core carries a `label` to display
> instead — HRA's own English wording (*Hörtipps* → *Listening Tips*, *Top Alben* → *Top
> Albums*, *Neuheiten* → *New Release*, *Neue Alben hinzugefügt* → *Recently Added*).
> `label` equals `title` for every other category. Passing a
> label back where a title is expected is not an error: the category is simply unknown and
> the answer is `200 []`.

> **HRA advanced search.** Every parameter is optional — a criterion alone is a search,
> and `q` may be omitted. `release` is the year an album went **online**, not the year it
> was recorded. `sort` takes one of the nine values
> `/library/highresaudio-search-filters` publishes, where `+` is ascending and `-`
> descending; any other value answers **400**. **Percent-encode the `+`**
> (`sort=%2Btitle`) — a query string decodes a literal `+` as a space, though a leading
> space is read back as `+`.
>
> Three behaviours to expect from the catalogue, unchanged by the core: a `format`
> makes it ignore `q`; the direction of `+/-importDate` has no effect; and `mood` does
> not narrow the result. The endpoint waits **30s** rather than the usual 15 and answers
> **504** when it runs out. Only album hits are returned.

> **HRA playlists — the id names its own family.** The two trees have independent id
> sequences, so a listing returns `editorial:1845` / `mine:5549` rather than a bare number:
> the id you were given travels back untouched to `GET /library/playlist-tracks`
> and to `POST /library/queue`, and no caller ever has to guess which tree it came from.
> `GET /library/playlist-tracks` reads a bare id, without its prefix, as an editorial one.
> An account with no playlist of its own answers `200 []`, not an error.

> **HRA playlist groupings — a filter over the editorial tree, not a third tree.** `genre`
> and `theme` are HRA's own groupings OF the selections they publish, so a grouped browse
> asks for `type=editorial` and names the grouping beside it: `group_type` and `group`
> travel together, and **exactly one of them is refused** — a `group` with no `group_type`
> answers `200 []` rather than the whole tree under that group's name. `group_type`+`group`
> are **mutually exclusive with `category`**: HRA serves the three from three different
> endpoints, not as three filters of one, so `category` is ignored when a grouping is given.
> A grouping filters rather than partitions — measured over the 1764 selections, the 9
> genres reach 1699 of them and the 10 themes 1021; the rest carry no such field and are
> reachable only through the unfiltered tree. Unknown group titles answer `200 []`.

> **HRA labels — five of the seven duplicate a shop category.** `ECM`, `Pentatone`,
> `Warner`, `Universal` and `Sony` serve the same albums as the `… Highlights` categories;
> only `2L` and `audite` are theirs alone. That is HRA's catalogue, not a fault, and nothing
> is de-duplicated: a client showing both shelves shows those albums twice, deliberately.

> **HRA Vault — the id names its tree, and the tree is not the catalogue.** A purchased
> album is listed as `vault:<album>_<transaction>`; the prefix travels back untouched to
> `POST /library/queue` (`item_type` `album`, or `track` with a `vault:`-prefixed
> `playlistAdd`). HRA keeps purchases on separate routes that do not answer for catalogue
> ids and vice versa, so the prefix is what selects them — never the id's shape. A Vault id
> is not a favourite: do not pass one to the favorites routes.

> **HRA editorial shelves — `category`, and why omitting it is not the same as listing them all.**
> HRA files its editorial selections on shelves (`New Releases`, `Recommended`, `Popular`,
> `Moods`) and filters them server-side, so a client never pulls the whole tree to sort it.
> The value is **not** checked against that list: HRA publishes no endpoint enumerating it,
> an unknown value answers `200 []` rather than an error, and a shelf they add tomorrow
> therefore works with no core release. **Omit `category` for every selection** — measured
> 2026-08-28, the four shelves hold 1748 of 1762, so fourteen carry no category at all and
> appear under no shelf. A client offering only the four hides them. Ignored for `type=mine`:
> the account's own playlists have no such field.

> **`holds` — what a shelf's grid is made of, and why it is stated.** Every shelf list
> (`highresaudio-categories`, `-labels`, `qobuz-shelves`, `qobuz-playlist-tags`, `tidal-shelves`,
> `tidal-moods`, and each `sections` entry of `tidal-page`) carries `holds`: `albums`, `playlists`, or
> **empty, which means albums** — what every shelf held before one did not. Playlists are
> mapped onto the album model on every source, so nothing in a grid row tells the two
> apart; a client that assumes albums queues a playlist id through the album route, which
> **fails**, and offers a ★ that files it in the album favourites, which does not. Tidal
> sets it (its *Exclusif* shelf is 281 playlists and no album), and `qobuz-playlist-tags`
> sets `playlists` on every category. Do not infer it from a row's shape — that is the
> mistake this field exists to close.

> **Ordering — what the core sorts, and what it leaves alone.** HIGHRESAUDIO publishes its
> genres in no usable order and its search hits in none at all, and asked (2026-08-28) for the
> alphabet. The core therefore sorts, case-folded, the lists that carry an order nobody
> can read: the **genres and their sub-genres** on `/library/highresaudio-genres` and on
> `/library/qobuz-genres`, Tidal's three lists (`tidal-shelves`, `-genres`, `-moods` — sorted
> on the **displayed label**, since its addressing key is a slug that differs), and the **artists** of
> `/library/search?source_id=src_highresaudio`. Everything else keeps the order the source
> gives it — Qobuz's shelves and playlist categories included — the shop categories (their own shelf order), the album grids, and the **albums** of
> a search, which stay in relevance order. Artists are capped first and sorted second, so the
> cap keeps the best matches and the alphabet only decides how they are shown. This is
> unrelated to `sort=` on `/library/albums`, which streaming sources still ignore.

> **HRA genres — `path` is the key, never the title.** Sub-genre titles repeat across genres,
> and sixteen of them carry the name of a top-level genre (`Soundtrack/Soundtrack`), so only
> the path identifies one. `/` separates the two levels and no title contains one.

**Where a play goes** — `/library/queue`, `/library/upnp-play` and `/radio/play` all
resolve their destination the same way, and answer with the same statuses:

| Status | Meaning |
|---|---|
| **501** | The selected output cannot play this content — a source the backend could not classify, or a format HQPlayer cannot decode (the detail names the track and the format). Qobuz, Tidal and HIGHRESAUDIO are not refused here — they reach HQPlayer like every other source |
| **409** | A network renderer **and** HQPlayer are both selected — turn one off |
| **503** | The selected output cannot deliver sound right now (HQPlayer's NAA down, the box's own HQPlayer with no output chosen — `no_output` at `/hqplayer/connection` —, an undecodable format, an exchange failure) — **or MPD is not running at all**, see below. Also when the music is still on its way to another output after 10 s: a play sent while a change of output moves it waits for that, then goes to the output chosen |

`/radio/play`, `POST /radio/library` and `POST /radio/favorites` all resolve the station
first, and all three answer **503** when that resolution fails because the Radio Browser
catalogue is unreachable or is rate-limiting the box — the detail carries the reason.
`/radio/play` also answers **503 with MPD's reason** when MPD refuses the station itself
(malformed URL, MPD saturated). A **404** means the catalogue answered and does not know
that UUID, or the station gives no address to play. A station already saved on the box, or
added by hand, resolves without the network and is unaffected. Every `detail` of
`/radio/play` — 403, 404, 409, 501, 503 — is a sentence for the listener, meant to be shown
as it comes.

> **What HQPlayer no longer refuses.** A format it cannot decode is now CONVERTED to FLAC on
> the way out rather than refused, on three paths: a local-library file, a track a media
> server publishes, and an internet radio station. So an ALAC library, an M4A album on a
> NAS and an AAC-only station all play through HQPlayer, and a converted track is seekable
> like any other. The **501** above still exists for what AG does not convert — DSD is
> never turned into PCM — and for an address AG only forwards.

> **When MPD is stopped.** Every route that talks to it answers **503** with
> `MPD is not running. Start it from the Services tab.` — show that detail verbatim.
> It applies to `GET /library/albums`, `GET /library/search`,
> `GET`/`DELETE`/`POST /library/queue`, `POST /library/upnp-play` and `POST /radio/play`.
>
> A REFUSED connection answers this way, and only after a second confirmation a second
> later. So does an MPD that goes away while it reads its library — `GET /library/albums`,
> `GET /library/search`, an album played or added: it is asked again a second later, and
> the answer is the right one if it has come back. A timeout degrades to an empty list
> instead, on `GET /library/albums` and `GET /library/queue`: a daemon that is listening
> and not answering is a different failure. `GET /library/queue` also reads as empty when
> MPD goes away while it answers.

Roon is never diverted: a Roon zone is its own output chain. `action: "add"` goes where
a `play` goes and appends — to MPD, to HQPlayer's queue when it is the output, or to the
end of the list AG plays on the selected network renderer — and never interrupts what
plays. One exception: on a renderer that is not playing a list of AG's (nothing sent yet,
the list played through, or another app took it over), an `add` plays at once, as a `play`
would. A list stopped on the speaker itself is still there: what is added waits at its end.
A UPnP stream is badged `origin: "upnp"`, a station `origin: "radio"`.

**Starting playback on a network renderer stops the local output.** The renderer becomes
the one device carrying the audio, so MPD is stopped before the push: a client will see
the local entry of `outputs[]` leave `PLAYING`, and the active item become the renderer's
— badged by its content, `played_on` naming the speaker. Nothing has to be stopped by the
caller first.

**So does starting playback on HQPlayer**, by a `play` here, a track of its list
(`POST /library/queue/output/{position}/play`) or `play` on `/player/control` once it has
stopped. MPD is stopped as HQPlayer starts, and only if it plays: paused, it keeps its place.
A play HQPlayer cannot answer leaves MPD playing.

**When the push went to HQPlayer**, the response carries `routed_to: "hqplayer"` alongside
the usual `{ ok, action, item_type, tracks }`. The field is absent on every other path, so
its presence is the signal — a client must not infer the destination from the selected
output, which can change between the request and the answer.

HQPlayer opens each track before it takes the next one, and may drop one without an error of
its own. So a `play` starts on the first track and answers, and the rest of the list is sent
while it plays. The response says what is known by then: `refused` is how many tracks HQPlayer
has dropped **so far**, `refused_titles` which ones (empty when they cannot be told apart), and
`tracks` all the others — those it kept and those still on their way. What it drops of these is
told once everything is sent, by the [`hqplayer_queue`](#sse-events) event. An `add` waits 5 s at
most for HQPlayer's word on all its tracks, and not at all behind tracks still on their way: it
then answers the same way. A `play` of which HQPlayer opens none of the first tracks, or an `add`
known to have lost any, answers **503** with the titles in the detail. A list is sent only for as
long as nothing newer comes: another play or a change of output ends it.

**When a streaming service cannot provide the first tracks of a play on MPD** — Qobuz,
Tidal or HIGHRESAUDIO giving no address for a track (which happens even on a subscribed
account), a session to sign in again, the service out of reach — MPD skips them and plays
the next. The response is then a success with the same `refused` and `refused_titles`,
plus **`refused_by`**, the service's name as the interface writes it (`"HIGHRESAUDIO"`):
show it in place of HQPlayer's. Here `tracks` still counts the skipped tracks — they stay
in the queue. In random order only the first track is known to be skipped, so `refused`
is 1. A `play` of which no track could be had answers **503** in words:
`HIGHRESAUDIO could not provide any of the 16 tracks.`, or `… could not provide
“<title>”.` for one track. Skips are known only when MPD was playing or paused as the play
arrived: from a stopped MPD the play answers at once, the next track simply plays, and a
play of which nothing could be had shows on the local entry of `outputs[]` as its
`error`. A local-library item MPD does not know answers **400** before
anything is pushed. The item then appears in
`PlayerState` under `source_id`/`control_id` `src_hqplayer`, badged by its **content**:
`origin` is `qobuz`, `tidal`, `highresaudio`, `upnp`, `radio` or `library`, never
`hqplayer` — HQPlayer is a processor in the signal path, not the identity of what plays.
`can_seek` is true as soon as a length is known, and title, artist and cover follow the
track through an album (they are read from the list AG pushed, indexed by HQPlayer's own
track number; a playlist changed from HQPlayer's remote drops back to `origin: "external"`
with no title).

Tidal answers **501** when the stream it would serve is AAC — either the account's quality
is a lossy tier, or that album is not available in lossless. The check reads the format
Tidal actually serves for the first track of the push, not the configured tier, and the
detail names both possible causes.

A **200 does not mean sound came out**: whether a push to HQPlayer actually started is
decided after the response and surfaces on `PlayerState.outputs[].error`.

> Streaming sources are addressed via `source_id`: `/library/albums?source_id=src_highresaudio` (favourites / My Album), `/library/search?source_id=src_highresaudio&q=…`, and `POST /library/queue` with `source_id=src_highresaudio` (`item_type` `album` or `track`). Same pattern as `src_qobuz` / `src_tidal`.

> **Album ordering — `?sort=` (MPD sources only).** `title` (default) is alphabetical;
> `added` puts the most recently added to the library first, using MPD 0.24's `Added`
> field, exposed on each album as `added` (ISO-8601 UTC, `null` where the source cannot
> report one). The ordering is applied by the core **over the whole library before
> paging**, which is the point: pagination is server-side, so a client can only ever sort
> the page it holds. Each album carries `{ id, title, artist, year, added, cover_token }`,
> and `added` is the field this ordering reads. It is compared **by day** — an import pass spreads its albums
> over minutes, and ordering on the exact second reproduces disk-traversal order; within a
> day the alphabetical order stands. Streaming sources ignore the parameter: their order
> belongs to the provider.

> **Artist drill-down:** `GET /library/albums?source_id=…&artist_id=…` lists a single artist's albums for **every** source. `artist_id` is source-specific — it is the value returned as an artist's `id` by `GET /library/search`: the artist **name** for MPD and HIGHRESAUDIO, the **item_key** for Roon, and the numeric **artist id** for Qobuz and Tidal. On MPD, an artist no album is filed under gets the albums they play on: none of them then carries that name as its `artist`. (Artists are navigational only — they are not queueable via `POST /library/queue`, which accepts `track` / `album` / `playlist`.)

**Item identity — display vs routing.** Every now-playing item carries five separate
fields:

| Field | Use it for | Never use it for |
|---|---|---|
| `origin` (+ `origin_name`) | the badge: `qobuz`, `library`, `radio`, `upnp` + server name, `external` | routing |
| `content_source_id` | naming the SOURCE the content comes from | routing |
| `content_item_id` | naming the TRACK of that source that plays — to act on "the track playing now" | routing |
| `played_on` | naming the output: `"local"` or a renderer UDN | routing |
| `control_id` | routing a transport command | display |

`content_source_id` is the id of the source the content came from, as opposed to
`source_id`, which names the transport carrying it: `src_qobuz` for a Qobuz album playing
over MPD, `upnp:<udn>` for a media-server stream, and the transport id itself when the
source IS the transport (a local file, a Roon stream). `null` in two cases, which read differently: an entry that is **not playing** has no content
to name (every idle `sources[]` row carries `null`, which is its resting state), and a
playing UPnP stream whose server could not be identified when it was queued. Match a source
card on this, never on `origin_name`: two media servers may share a friendly name, and
matching on it lights both of their cards. It appears on the player state and on the
`sources[]` entries that are playing, beside `origin`.

**`title` of a radio station.** The song the station names in its stream; when it names
none, the station's name — as the radio list knows it, else as the stream announces itself
(MPD's `Name` tag). A title of dashes alone counts as none. The same holds for the rows of
`GET /library/queue` and for the MPD entry of the pipeline's `service_now_playing`.

`content_item_id` is the playing track's id on its streaming service — for HIGHRESAUDIO
and Qobuz, the id `POST /library/playlists/add` takes. It is set only for a track the box streams
from Qobuz, Tidal or HIGHRESAUDIO, whatever plays it (MPD, HQPlayer, a network renderer),
and `null` otherwise: a local file, a station, a media server, a playback started outside
Audiogravi<sup>ty</sup>. Same places as `content_source_id`.

A cast is badged with what it **is** — a Qobuz album cast to a speaker reads `origin:
"qobuz"`, `played_on: "<udn>"` — while `control_id` stays `"upnp_renderer"` (a UPnP
renderer), `"cast_renderer"` (a Google Cast speaker) or `"airplay_renderer"` (an AirPlay
speaker), the handle commands must be sent to. `external` means a third-party controller drives the device.

A selected-but-stopped renderer yields **no item**: it is carried by
`PlayerState.outputs[]`, and the state still carries `control_id` so it stays
controllable. `outputs[].active` marks the output actually carrying the audio, not
merely a reachable selection.

**Seeking** — MPD decides whether a stream can be seeked when it OPENS it, so a Tidal
track played for the first time is unseekable for that whole listen even though its
seekable copy finishes downloading seconds in. The backend now reopens the track from
that copy when you seek, which is invisible to the listener; while the download is still
running, and on any live stream, the seek is **refused**. A refusal is truthful, not a
failure to retry: `success:false` / **503** means no position change was confirmed, and
the state published on the SSE bus right after carries the real position — a client that
moved its progress bar optimistically should snap it back to that value.

**Reading the queue** — `GET /library/queue?source_id=…` returns each item with its
real **`origin`** (`radio`, `qobuz`, `tidal`, `upnp`, `library`…), independent of the MPD
transport; for a recognised station the item's `cover_token` is the station logo.
**`duration`** is now populated for queued streams too (Qobuz, Tidal, HIGHRESAUDIO, UPnP):
MPD only learns a stream's length by decoding it, so the value captured at enqueue time is
served — and persisted, so it survives a core restart. A live radio stream stays `null`,
which is the correct display (`--:--`). Now Playing falls back to the same value, so the
player total and the queue row never disagree.
Qobuz/Tidal/HIGHRESAUDIO **and the radio** share the MPD engine, so asking with their
`source_id` returns that shared queue. With no MPD engine the endpoint returns an empty queue (**200**), not
an error. **`?limit=<n>`** returns the current track plus up to `n` following items —
`position` stays the absolute queue position; omit it for the whole queue.
**When the music goes out elsewhere** — HQPlayer as the output, or a network renderer
selected — the same request (with any of those `source_id`, or `src_hqplayer`) returns
**the list AG sent there** instead. **`output`** is then `hqplayer` or `renderer`, and
**`output_name`** what to call it on screen. Its items carry no `queue_id`, so they cannot be
moved or removed; one is played by its `position` and its `id` (*Playing a track of the queue*,
below); the track playing is `is_current`. HQPlayer's list holds the tracks still on their way to
it from the start; one it could not open leaves it, and those after it move up — read the queue
again at the [`hqplayer_queue`](#sse-events) event. There an `id` names its track for as long as it
is in the list, whatever leaves it before; on a speaker's list, which only grows, it says the
place. **`known: false`** means AG follows no list
there — it sent none since it started, it let go of the one it sent, or another app changed
it: the empty `items` then mean "cannot tell", not "nothing queued", and must not read
"Queue is empty". `output` is `null`, and `known` `true`, for the box's own queue and for
Roon's.
**`pro`** is `true` on a track of a streaming service (Qobuz, Tidal, HIGHRESAUDIO), judged on
its address — a station saved with a relay address included: a box without Pro refuses it and
the player skips it, so show it locked while `/license/status` says `pro: false`
([Editions](#editions--what-a-box-without-pro-is-refused)). `false` for Roon, whose queue needs
Pro whole.
**`shuffle`** (on the queue) is `true` when the player plays it in random order (MPD's
`random`), stopped too: what follows the current track in the queue is then not what plays
next, and moving a track does not change it. `false` for Roon.
**`repeat`** (on the queue) is `true` when the player starts it over after its last track
(MPD's `repeat`), stopped too: the tracks before the current one then play again, after
the last. `false` for Roon.

**Removing from the queue** — `DELETE /library/queue/{queue_id}?source_id=…`, keyed on
the item's **`queue_id`** (the MPD `Id`, stable across reindexing; `None` for Roon), not
on its position. A removal MPD refuses (the id is not in the queue) — or cannot
take because MPD is unreachable — answers **503 carrying the reason**.

**Moving in the queue** — `POST /library/queue/{queue_id}/move?source_id=…` with
`{ "before": id }` or `{ "after": id }` — exactly one — moves the item keyed by its
**`queue_id`** just before, or just after, the item whose `queue_id` is `id` (the number, or
the string the queue lists). The core reads both places when it moves the item, so a queue
changed since it was listed — a removal on its way, another device's edit — still gets it
beside that item. Just before the track that follows the current one makes it the next to
play — except in random order (`shuffle`). The music goes on, the track playing included.
Answers `{ ok, moved_id, position }`, `position` its 0-based index in the queue once moved.
A body naming no neighbour, or both, answers **422**; the item named as its own neighbour
**400**. A move MPD refuses (either id no longer in the queue) — or cannot take because MPD is
unreachable — answers **503 carrying the reason**; a `source_id` with no MPD engine **400**; a
guest **403**. Not for Roon, whose queue is changed from the Roon app.

**Playing a track of the queue** — `POST /library/queue/{queue_id}/play?source_id=…` plays
the item keyed by its **`queue_id`**; the tracks before it stay in the queue, behind it.
Answers `{ ok, played_id }`. Open to a guest, as next and previous are. Refused with
**409** while the music goes out through HQPlayer or a network speaker — a track of the
box's own queue would not play there: the detail says where the music goes out; **403** for a streaming service's track on a box without Pro, or while the box's own
HQPlayer holds its DAC on such a box; **503 carrying the reason** when MPD refuses (the id
is not in the queue) or is unreachable, or when the music is still on its way to another
output after 10 s; **400** for a `source_id` with no MPD engine.

While the music goes out through HQPlayer or a network speaker, a track of the list AG sent
there is played with
`POST /library/queue/output/{position}/play?source_id=…&output=…&item=…`: **`position`** is the
item's, **`output`** the queue's (`hqplayer` or `renderer`) — the output the list was read
from —, and **`item`**, optional, the item's `id`: on HQPlayer's list the track is then found by
it wherever it has moved to. The tracks before it stay in the list, behind it — but for a track
still on its way to HQPlayer: the list starts again from it, and those before it leave it. Answers
`{ success: true }`. Open to a guest, as next and previous are. On a Google Cast or AirPlay
speaker a list that ended is still there, and plays again from that track. Refused with
**409** when that list is no longer what plays — the music came back to the box or went to
another output, or the list changed or is gone: read the queue again; **403** for a streaming
service's track on a box without Pro; **503 carrying the reason** when HQPlayer or the
speaker did not take it — busy with the previous tap, unreachable, or the entry refused
(HQPlayer's list changed from its own remote: read the queue again); **422** for an
`output` other than those two.

**Queue writes report MPD's verdict** — a refused add or play behind
`POST /library/queue`, `/library/upnp-play` or `POST /radio/play` answers **503 with
MPD's reason**. Two exceptions: a **partial** stream enqueue (the list aborted midway)
answers `ok:true` with `tracks` set to the count actually queued; and the metadata tags
written after a stream enqueue are cosmetic, so their refusal never fails an enqueue that
succeeded — queue rows may then show URLs instead of titles.

### UPnP Renderer — `/upnp-renderer/*`

Routes are UDN-scoped: `{udn}` is the renderer's Unique Device Name (e.g. `uuid:…`).

| Method | Path | Description |
|---|---|---|
| GET | `/upnp-renderer/discover` | Scan LAN for MediaRenderer devices. Each entry carries **`is_local`** — `true` for a renderer co-located with AG (its own on-host upmpdcli), which the UI shows as an info row but must not offer as an output |
| GET | `/upnp-renderer/known` | All known renderers with live `active`, `reachable` fields |
| DELETE | `/upnp-renderer/{udn}` | Permanently remove renderer from known list (disconnects if active) |
| GET | `/upnp-renderer/{udn}/connection` | Connection state + capabilities for a specific renderer |
| PUT | `/upnp-renderer/{udn}/connection` | Connect to renderer `{udn}` (persisted as active output). Returns **400** for a co-located (`is_local`) renderer — it receives external casts and duplicates the Local DAC, so it cannot be selected as an output. When it does not answer at the body's `location`, or another device answers there, it is looked for on the network by its UDN: the response's `location`, like the known list's, is where it answered. **503** when it answers nowhere. While music plays — on the box's own player or on another network speaker —, it moves there before the selection does: from the track playing, at its place, paused if it was, a station live. **503** *The music could not move there: …* with the renderer's reason when it refuses that music: it is not selected, and the output that played plays on. The answer carries `left_behind` (below) |
| DELETE | `/upnp-renderer/{udn}/connection` | Disconnect renderer `{udn}` — switches back to Local DAC |
| GET | `/upnp-renderer/{udn}/status` | Live playback state — `transport_state`, `title`, `artist`, `album`, `position`, `duration`, `volume`, `renderer_name`, **`reachable`**, **`queue_position`**, **`queue_total`**, **`queue_next_title`**, **`queue_next_artist`**, **`queue_next_album`**, **`queue_next_cover_token`**, **`queue_next_pro`** (the next track is a streaming service's — see `pro` on `/library/queue`) |
| PUT | `/upnp-renderer/{udn}/volume` | Set volume 0–100 |
| NOTIFY / POST | `/upnp-renderer/{udn}/notify` | UPnP GENA SUBSCRIBE/NOTIFY callback (public, no auth; sender IP must match the renderer's own IP) |

**`left_behind`** — the tracks that did not follow the music, in the answer to the selection
of a network speaker of any kind and to `POST /steering/switch-output`. A change of output
takes the track playing and those after it, 100 in all at most. `null` when none was left;
else `{ moved, left, dsd, in_box_queue }`: `moved`, how many went, the one playing included;
`left`, how many did not; `dsd`, how many of these are DSD files, which a Google Cast or an
AirPlay speaker does not play; `in_box_queue`, `true` when they wait in the box's queue,
`false` when they were in the list of the speaker let go, which is gone with it. Always
`null` in the answer to a `GET`.

### Google Cast speakers — `/cast-renderer/*`

A Google Cast speaker as the output (Starter). One network speaker is selected at a time:
selecting a Cast speaker deselects a UPnP renderer, and the reverse. `{id}` is the device
id the discovery gives.

| Method | Path | Description |
|---|---|---|
| GET | `/cast-renderer/discover` | Cast devices on the network → `[{ id, friendly_name, model_name, host, port }]` — `?timeout=` 1–15 s (default 4). **503** when the box cannot search (avahi unavailable) |
| GET | `/cast-renderer/known` | Every speaker selected once, with live `active` and `reachable` |
| DELETE | `/cast-renderer/{id}` | Forget a speaker (deselected first if selected) → **204** |
| GET | `/cast-renderer/{id}/connection` | The selected speaker → `{ id, friendly_name, model_name, host, port, available, can_seek, volume_supported }`. **404** for a speaker not selected |
| PUT | `/cast-renderer/{id}/connection` | Select a speaker as the output (persisted) — body `{ id, friendly_name, model_name?, host, port? }`, as the discovery gave it; `id` must match the path (**400** otherwise). **503** when it cannot be reached. While music plays — on the box's own player or on another network speaker —, it moves there before the selection does: from the track playing, at its place, paused if it was, a station live. **503** *The music could not move there: …* with the speaker's reason when it refuses that music — a DSD track: it is not selected, and the output that played plays on. The answer carries `left_behind`, as a UPnP renderer's does |
| DELETE | `/cast-renderer/{id}/connection` | Deselect it; the music goes back to the box. **404** for a speaker not selected |
| GET | `/cast-renderer/{id}/status` | Live playback state — the same fields as `/upnp-renderer/{udn}/status`, `renderer_udn` holding the Cast id. **404** for a speaker not selected |
| PUT | `/cast-renderer/{id}/volume` | Set the speaker's own volume 0–100 |

A DSD track is never sent to a Cast speaker: a list holding only DSD is refused (**503**,
with the reason), DSD tracks in a longer list are left out — how many, the answer to
`POST /library/queue` (`dsd`) and to the selection (`left_behind`) says.

### AirPlay speakers — `/airplay-renderer/*`

An AirPlay speaker as the output (Starter): the box decodes every track and sends the
sound itself. One network speaker is selected at a time: selecting an AirPlay speaker
deselects a UPnP renderer or a Cast speaker, and the reverse. `{id}` is the device's MAC
address as the discovery gives it — any case, with or without separators; an id that does
not read as one is refused (**422**) before anything is looked up. The box's own AirPlay
receiver is never listed, and refused (**422**) when its address is the one an id leads to.

A speaker says what it takes to play there in `access`: `open`, `pin` (a code it shows —
an Apple TV), `password` (one set on it), or `unsupported` (the pairing of the first Apple
TVs, which the box does not do: refused **422** at selection). `access_granted` is `true`
when the box holds what that takes — always for `open`, never for `unsupported`. `airplay2`:
it speaks AirPlay 2, else AirPlay 1 only; `apple`: it is one of Apple's own.

| Method | Path | Description |
|---|---|---|
| GET | `/airplay-renderer/discover` | AirPlay devices on the network → `[{ id, friendly_name, model_name, host, airplay2, apple, access, access_granted }]` — `?timeout=` 1–15 s (default 4). **503** when the box cannot search (avahi unavailable) |
| GET | `/airplay-renderer/known` | Every speaker selected once — the same fields, plus live `active`, `reachable` and `volume` |
| DELETE | `/airplay-renderer/{id}` | Forget a speaker, its pairing and its password with it (deselected first if selected) → **204** |
| GET | `/airplay-renderer/{id}/connection` | The selected speaker → `{ id, friendly_name, model_name, host, airplay2, apple, access, access_granted, available, volume }`. **404** for a speaker not selected |
| PUT | `/airplay-renderer/{id}/connection` | Select a speaker as the output (persisted) — body `{ id }`, which must match the path (**400** otherwise): what the speaker announced is read from the box's own search. **404** when no such speaker answers on the network, **422** for one it cannot play to, **503** when it cannot be reached. While music plays — on the box's own player or on another network speaker —, it moves there before the selection does: from the track playing, at its place, paused if it was, a station live. **503** *The music could not move there: …* with the speaker's reason when it refuses that music — a DSD track: it is not selected, and the output that played plays on. The answer carries `left_behind`, as a UPnP renderer's does |
| DELETE | `/airplay-renderer/{id}/connection` | Deselect it; the music goes back to the box. **404** for a speaker not selected |
| GET | `/airplay-renderer/{id}/status` | Live playback state — the same fields as `/upnp-renderer/{udn}/status`, `renderer_udn` holding the AirPlay id. **404** for a speaker not selected |
| PUT | `/airplay-renderer/{id}/volume` | Set the volume the box plays at there, 0–100 — kept with the speaker; a change made on the speaker itself is not read back |
| POST | `/airplay-renderer/{id}/pairing` | Start pairing with a speaker that asks for a code: answers once the speaker shows it, then the code waits three minutes for `/pairing/submit`. A pairing under way with another speaker ends. **404** when it does not answer on the network, **422** for an AirPlay 1 speaker, **503** when the pairing cannot start |
| POST | `/airplay-renderer/{id}/pairing/submit` | Body `{ code }` — the digits the speaker shows, spaces ignored. The pairing ends either way: kept when the speaker accepts the code; **422** for a wrong one (a new pairing shows a new code), **409** when no pairing with that speaker waits for a code, **503** for another failure |
| DELETE | `/airplay-renderer/{id}/pairing` | End a pairing under way with the speaker, and forget the one made → **204** |
| PUT | `/airplay-renderer/{id}/password` | Body `{ password }` — 1–128 characters, no control character: kept, encrypted, and given at its next session. Never sent back: `access_granted` says whether one is kept. **404** for an unknown speaker |
| DELETE | `/airplay-renderer/{id}/password` | Forget it → **204** |

A play the speaker turns away answers **503** with the reason, in words for the
listener: a code or a password it asks for and the box does not hold — or no longer
holds, a refused one being forgotten —, a speaker busy with another device. DSD is never
sent: a list holding only DSD is refused (**503**, with the reason), DSD tracks in a
longer list are left out — how many, the answers say as for a Cast speaker.

### Player — `/player/*`
| Method | Path | Description |
|---|---|---|
| GET | `/player/state` | SSE stream — live `PlayerState` events (fields below) |
| GET | `/player/state/snapshot` | Current `PlayerState` (one-shot) |
| GET | `/player/levels` | SSE stream of the level meter — the signal level of what the box's MPD plays, as the DAC plays it (below). Pro: **403** without it |
| POST | `/player/control` | Transport command — body `{ action, value?, control_id?, source_id? }`. A refused command answers **503** rather than silently succeeding — refusals are truthful: no change was confirmed, and the SSE state published right after is the reference; see `/audio_pipeline/control` above. On a box without Pro: **403** when the command reaches Roon or HQPlayer — judged on the device it reaches, once resolved — and **403** with what to do when a `play` cannot sound: the box's own HQPlayer holds the DAC, or only streaming tracks are left in the queue it would play, the box's own or the network speaker's ([Editions](#editions--what-a-box-without-pro-is-refused)) |
| POST | `/player/source` | Select the active source — body `{ source_id, zone_id? }`. `zone_id` is the Roon zone chosen with Roon: the player shows it at once, playing or not and whatever the box plays — even a zone of another device (`zone_elsewhere`) —, and it stays the one chosen (`chosen_zone`) until another source or zone is, or the core restarts. Nothing is sent to Roon: the music stays where it plays (`POST /library/roon-transfer` moves it). Roon without a `zone_id` keeps the zone chosen. Ignored for any other source |
| GET | `/player/sleep-timer` | Current sleep-timer state |
| POST | `/player/sleep-timer` | Arm the sleep timer (pause after N minutes) |
| DELETE | `/player/sleep-timer` | Cancel the sleep timer |
| GET | `/player/origins` | Canonical `origin → label` map, merged into the client's static fallback at startup |
| GET | `/player/outputs` | Selector catalogue — every selectable output |

**Transport actions**: `play`, `pause`, `toggle`, `next`, `prev`, `seek`, `set_volume`,
`set_repeat`, `set_shuffle` — the same on `/audio_pipeline/control`. Route with
`control_id` (`source_id` accepted as fallback). Anything else → **400**. `seek` and
`set_volume` require `value`.

- Sent while a change of output moves the music — another network speaker chosen, or an
  output of the box —, `play`, `pause`, `toggle`, `next`, `prev` and `seek` wait for the
  music to have moved, **10 s at most**, then go to the output chosen, in the order they
  were sent; for 3 s after it, one that still names the output left goes to the output
  chosen too. Past the 10 s nothing is sent, and the command answers as a refused one: 503
  here, `success: false` on `/audio_pipeline/control`. `set_volume`, `set_repeat` and
  `set_shuffle` go at once to the output they name. A client's own time-out must be longer.
- `play` / `pause` carry the intent: send the one the screen asks for. Either can be
  repeated safely — a `pause` on a paused or stopped player changes nothing, a `play`
  on a playing one neither.
- `toggle` decides from the device's state when the command lands; kept for older
  callers.
- A stopped MPD (its queue played through, or stopped by another client) takes
  `play`: it starts the current song, or the top of the queue. On an empty queue
  `play` is refused (**503** / `success: false`).

**`can_next` / `can_prev` / `can_seek`** — on the item and on each `sources[]` entry:
whether `next`, `prev` and `seek` would go anywhere now. For the box's MPD they follow its
queue and change while a source plays or sits paused, so read them from every `PlayerState`:

- `can_next` — another entry comes next in MPD's play order, repeat and random included.
  `false` on the last entry without repeat, and on a station played alone.
- `can_prev` — the current entry is a track (`prev` restarts it), or another entry comes
  before it, or may under repeat or random. `false` on a station played alone, where `prev`
  would only reconnect it.
- Both are `false` while MPD is stopped: it refuses `next` and `prev` then.
- On HQPlayer, from the entry it plays in its list, the tracks still on their way to it
  included: `can_next` before the last entry, `can_prev` after the first — both `false` on a
  station played alone. Just after a play the first entry counts as the one playing; for a list
  AG did not send, both are `true` until HQPlayer has named an entry. A `next` or a `prev` that
  leads nowhere is refused and the music goes on; a `next` waits up to 10 s for a track still on
  its way.
- `can_seek` — a length is known (`duration`). `false` on a live stream, and on AirPlay, whose
  receiver cannot move within a track. On Roon, Roon's own word for the zone — `false` when Roon
  gives none; a `seek` there succeeds only once Roon confirms it, and `elapsed` follows Roon's
  position second by second while the zone plays. On HQPlayer, `false` too for as long as it
  cannot move in the track: a Tidal track the box is still preparing — its first seconds, the
  first time it is played —, or a track whose service does not give its size.

**`can_repeat` / `can_shuffle`** — on the item and on each `sources[]` entry: whether
`set_repeat` and `set_shuffle` act on what plays. Show the button greyed where they do not.

- `true` on the box's MPD, and on AirPlay when the sender lets both be set from the box — few
  do, and it is known a few seconds after the music starts, in a further `state` event.
- `false` on a network speaker, Roon, HQPlayer and any other AirPlay sender, and while nothing
  plays. `repeat` and `shuffle` read `false` there too.

**`live`** — on the item and on each `sources[]` entry: what plays is a live broadcast — no
end to count down to, no position to seek to, and `play` after a pause reopens the stream
rather than resuming it. Read it rather than guessing from `origin` and `duration`: a
webradio started by another app, at an address the radio module does not know, comes as
`origin: "upnp"` with `live: true`.

- `true` / `false` — on the box's MPD (a station the radio module knows, or a stream that
  names itself and has no length — it may turn `true` a moment after the stream starts, once
  it names itself), and on a network renderer or HQPlayer for what AG sent it.
- `null` — the box cannot tell: AirPlay, Roon, what HQPlayer plays from its own remote, a
  stream another app cast to a renderer, or nothing playing. A client then decides by itself —
  `origin: "radio"` with no `duration` is a station.

**`codec`** — on `format` and on each `sources[]` entry: the track's codec — `"FLAC"`, `"ALAC"`,
`"AAC"`, `"MP3"`, `"DSD"`…

- `null` when nothing tells it: show a dash, never a guess.
- An `.m4a` / `.mp4` file is named by its header, read a moment after the track starts: its
  codec comes in a further `state` event.
- Filled on a network renderer too, which reports none: with `format`, `sample_rate` and
  `bitrate`, each when the box knows it, `null` otherwise.

**Roon's format** — `format`, and `source_format` on its `sources[]` entries: as far as Roon's
programs on the box name it, up to 6 s into the track, in a further `state` event.

- Roon Server on the box: the track's own, whatever room it plays in — `"ALAC | 16bit | 44.1kHz"`;
  no depth and no `bitrate` for a lossy codec (`"MP3 | 48kHz"`). Until it is named, the DAC's rate
  alone (`"44.1kHz"`) for the zone that plays on the box, `null` for another room's.
- Roon Bridge on the box: the depth and the rate of what Roon sends the DAC (`"16bit | 44.1kHz"`),
  with no codec; `null` for a zone of another room.
- DSD on the box's DAC (`"DSD | DSD64"`) is what the DAC receives: a DSD track Roon turns into PCM
  shows the DAC's rate alone.
- `bitrate` is worked out from the depth and the rate.

**`dsd_delivery`** — on `format` and on each `sources[]` entry: how a DSD track reaches the DAC.
The other `format` fields describe the track — a DSD128 file reads `DSD128` whatever reaches
the DAC.

- `"native"` — as DSD; `"dop"` — DSD wrapped in PCM words, which the DAC unwraps; `"pcm"` —
  converted to PCM before the DAC.
- Told for the box's own MPD only, a couple of seconds into the track, in a further `state`
  event; told again when the track starts over.
- `null` for any other player, a PCM track, before it is told, or when it cannot be.

**`zone_id` / `zone_display_name` / `zone_elsewhere`** — on `PlayerState` and on each `sources[]`
entry, Roon only: the zone shown and its name. It is the zone chosen in AG, whatever it does,
until music starts on the box while that zone does not play; then the zone that plays, the box's
own — the one on its DAC — first. Never another room's for its rank in Roon's list.

- `zone_elsewhere: true` — the zone shown does not play on the output Roon uses on this box: it is
  another device's, or another output's. `output_label` and `signal_path` name the zone, never the
  box's DAC, and `output_connector` is `null`.
- `false` otherwise, and for every other source.
- With no source in the player, `zone_id` is the zone a `play` starts, when Roon is the source
  chosen; `null` when there is none.
- `sources[]` may list Roon twice while the zone chosen is not the one the box plays:
  `src_mono-sgen` is the zone chosen, `src_roon` — `selectable: false` — what Roon plays or has
  paused on the box. Each has its own `control_id`, and a command goes to its zone.

**`chosen_zone`** — on `PlayerState`: `{ zone_id, display_name }`, the Roon zone chosen in AG on
whichever client — with `/player/source`, by an album, a track or an action played in it
(`/library/queue` with `action: "play"`, `/library/roon-action`), or by `/library/roon-transfer`.
Tick this one in a list of zones, and send Roon's library to it; `zone_id` may be another.

- `null` — none is chosen: another source was, or the core has restarted. Or Roon does not list
  it for now.
- A change of it alone is published as a `state` event.

**`volume_on_dsd`** — on `PlayerState` (the active item) and on each `sources[]` entry: whether
the player's own volume acts on the DSD track it plays — its slider, or a padlock in its place.

- `true` — HQPlayer and a network renderer, which handle DSD in their own chain; a Roon zone of
  another room (`zone_elsewhere`), whose volume is its device's; the box's MPD when its
  configuration turns DSD into PCM before its volume (`volume_on_dsd` of `/audio-stack/status`).
- `false` — any other player: its volume does nothing to DSD.
- `null` — a PCM track, or nothing playing.

**`level_meter`** — on `PlayerState`: whether the level meter can follow what plays.

- `true` — the active item plays on the box's own MPD: the music on the box, the radio, a
  streaming service's track.
- `false` — anything else (AirPlay, Roon, HQPlayer, a network speaker, the UPnP bridge), or
  nothing known: offer no meter, and do not open `/player/levels` for it.

**`GET /player/levels`** — server-sent events, for as long as the meter is on screen. While a
client follows, MPD's copy of its stream, which costs MPD processor time, is on whenever MPD plays
on the DAC and off otherwise — another player holding the DAC included: the meter then stays
`idle`; the last client leaving turns it off. Close the stream when the meter is hidden.

- `meter` — first, then on each change: `{ state, reason?, format?, synced? }`.
  - `state`: `"off"`, `"starting"`, `"idle"` (nothing plays), `"live"` (levels follow) or
    `"unavailable"`.
  - `reason`, when unavailable: `"mpd_unreachable"`, `"not_configured"` (MPD's configuration has
    no meter output: the guided setup writes it), `"pipe_missing"`, `"pipe_unreadable"`,
    `"mpd_refused"`.
  - `format`, when live: MPD's name of what plays, its sample width aside — `"96000:2"`,
    `"dsd64:2"`, `"384000:dsd:2"`.
  - `synced`, when live: `true` when each level comes as the DAC plays it; `false` when the DAC's
    position cannot be read and the levels come as they are measured, a little ahead of the sound.
- `levels` — 25 a second while it plays: `[left, right]`, the RMS level of the last 40 ms in dB
  below full scale, to a tenth; `null` for silence.
- `: ping` comment lines every 15 s while nothing else is sent.

**`PlayerState` — routing and output fields**

| Field | Meaning |
|---|---|
| `control_id` | Routing handle of the active item — send it back on `/player/control`. While nothing plays: the player `play` reaches — the selected renderer, else the box's MPD when it was the last source or none is known — or `null` |
| `pro` | Controlling what this state names is Pro (Roon, HQPlayer): read on `control_id`, else `source_id` |
| `sources[].pro` | Browsing, queueing from or controlling this source is Pro ([Editions](#editions--what-a-box-without-pro-is-refused)) |
| `played_on` | Where the audio comes out: `"local"`, or the network speaker's id (a UPnP renderer's UDN, a Cast device's id, an AirPlay device's). Display only |
| `outputs[]` | Runtime outputs: the local chain + the selected renderer |
| `active_output_id` | Id of the entry in `outputs[]` carrying the audio |
| `hqplayer_output` | `true` while HQPlayer is the output — the box's own, or the one on the network —, whatever plays and while nothing does; `false` without Pro. HQPlayer has no entry in `outputs[]` |
| `queue_next` | `{title, artist, album, cover_token, pro}` — upcoming track of a renderer cast, or of the list AG sent HQPlayer while it plays it (`null` on its last track, or when AG follows no list there); `pro` as on a `/library/queue` item |
| `signal_path` | Ordered steps `{label, active, link}` from the source to where the sound comes out, for display. `link` is `"network"` when the sound reaches that step over the local network — a network speaker, the box's NAA from another computer's HQPlayer, a link the topology declares over the network and by no cable —, else `null`; draw the hop **before** that step accordingly. A first step can carry `"network"` too (a speaker another app plays on): nothing precedes it to draw. A speaker playing a track AG sent it from the box (a streaming service through the box's relay, a file of the library) has the box's step before it: the topology's one streamer, by its label, else `"This box"` |
| `sources[].genre` | What the source plays, by genre. For a streaming track the box serves (Qobuz, Tidal, HIGHRESAUDIO), the genre in the box's common list — the one the listening history counts; when the service is asked once the track plays, it arrives a moment later, in a further `state` event. For anything else, the engine's own word: a file's Genre tag. `null` when there is none |
| `sources[].selectable` | `false` on an entry that is a routing handle, not a source: listed so the player can render it, never offered as something to browse |
| `sources[].kind` | What the source **is**: `library` \| `radio` \| `streaming` \| `roon` \| `input`. `protocol` cannot answer it — it mixes transport (`mpd`, `mpris`) with provider (`qobuz`) and grows by one value per provider, while this stays a closed vocabulary a client can branch on. `null` on a routing handle (see `selectable`). An `input` (AirPlay, the UPnP bridge) is a source — it does put out sound — but it **hides** the source behind it, so it holds no catalogue to browse |
| `sources[].running` | On an `input`: `true` while its software runs, `false` when it is installed but stopped (a phone does not see the box — shown **Off**), `null` when the box could not tell. `null` on every other kind. An input whose software is **not installed** is not listed at all. An input installed, removed, started or stopped is reflected in the next `state` event |
| `sources[].active` | `true` on the entry that is playing and that top-level `source_id` names — the **transport** identity, so the two can be joined. Which **content** it carries is a different question, answered by `sources[].origin`: a station, a Qobuz album and a local file all travel over `src_mpd` |

Each `outputs[]` entry: `{id, type: "local"|"upnp_renderer"|"cast_renderer"|"airplay_renderer", name,
reachable, active, transport_state, error}`.

- `transport_state` — `"PLAYING"` | `"PAUSED"` | `"STOPPED"`, or `null` when nothing could be read.
- `reachable` — `false` when the output cannot be contacted (speaker asleep or off the network).
  The box follows the selected network speaker alone: every other one reads `false`, on or not
  — it says nothing of whether that speaker is there.
- `error` — why this output produces no sound, in the engine's own words (e.g. MPD's
  `Failed to open ALSA device "hw:0,0": Device or resource busy`). `null` normally, and
  it clears itself once playback succeeds. **It may appear seconds after a play request
  has answered `200`**: whether a push to HQPlayer produced actual sound is decided after
  the response (see `/library/queue`). One case is said in words rather than quoted: a
  streaming service that could not provide the track reads `HIGHRESAUDIO could not
  provide “<title>”.` (or `… could not provide this track.`). Secrets in the engine's
  words are masked — show the text as it comes. When MPD **stopped** on its error —
  every track of a play it could not get, from a stopped MPD — no item is left to carry
  it, and the local entry does, for about two minutes.

`GET /player/outputs` is a **different list**: the full catalogue for *choosing* an
output (MPD output blocks as `type: "mpd_output"` with an `output_id`, plus known
network speakers: `type: "upnp_renderer"` with what `PUT /upnp-renderer/{udn}/connection`
takes, `type: "cast_renderer"` with what `PUT /cast-renderer/{id}/connection` takes,
`type: "airplay_renderer"` with its `id` — all `PUT /airplay-renderer/{id}/connection` takes —,
`friendly_name`, `model_name`, `host`, `airplay2`, `access`, `access_granted` and `volume`, as on
`/airplay-renderer/known`), including inactive and unreachable ones. `PlayerState.outputs[]` carries
only what is running. Same entry shape, different contents. The copies of the stream an `mpd.conf`
may make beside its sound cards — a visualiser's (`fifo`), a web stream's (`httpd`), and the types
`pipe`, `recorder`, `shout` and `snapcast` — are not listed: nobody listens there, and a change of
output leaves them on or off as they are. An MPD that has nothing else lists them.

### HQPlayer — `/hqplayer/*`
| Method | Path | Description |
|---|---|---|
| GET | `/hqplayer/connection` | Connection state — `available` (HQPlayer reachable), `naa_available` (networkaudiod active) + **`use_as_output`** (library playback routed through HQPlayer). Also identifies the instance: `product`, `engine_version`, `major`, and the pairing with the local adapter — `naa_version` and `pairing_ok`. **`local`** is true while the box's own HQPlayer runs (see below); `host`/`port` are then the loopback address it answers on, and **`configured_host`** / **`configured_port`** the instance chosen in the card, kept meanwhile. **`web_port`** is where that local instance serves its own settings page, from its package's declaration — `null` for an HQPlayer on the network (HQPlayer Desktop serves none) and for a package that declares none. A client composes the address itself, with the host it reached this box on: the core cannot know whether the browser came by a name, a LAN address or a tunnel. Worth offering even when `available` is false — that port keeps answering while the control port refuses, which is what an expired vendor trial looks like, and that page is where a licence key is entered. **`no_output`** is true while that local instance has no sound card chosen — its configuration says `null`, as its package installs it: it plays nothing, every play routed to it is refused (**503**), and its output is chosen in the Config tab (`hqplayerd`, guided *Audio output*). Always false for an HQPlayer on the network, and for a local one switched off as the output. **`mpd_stopped`** is true while the local instance is switched off as the output and MPD does not run: nothing plays to the DAC. **`switching`** is true while the local instance is being switched on or off as the output, and while it is given back the volume it had (see below) |
| PUT | `/hqplayer/connection` | Connect to HQPlayer instance — response includes `naa_available`. Each HQPlayer (address and port) keeps its own DSP selection — filter, shaper, mode; not the volume: connecting one sends its own back, and one never connected keeps the selection it has, taken as its own. **400** when the host is this box: its own HQPlayer is not a choice of the card |
| DELETE | `/hqplayer/connection` | Disconnect and delete the persisted config. **Stops HQPlayer first**, so its NAA releases the local sound card. Answers with the connection that remains: empty, or the box's own HQPlayer while it runs — which it neither stops nor forgets |
| GET | `/hqplayer/use-as-output` | Whether HQPlayer is the output → `{ use_as_output, local, switching }`, each as in `/hqplayer/connection`. Asks HQPlayer nothing, so it can be polled while `switching`. **Open without Pro** |
| PUT | `/hqplayer/use-as-output` | Route library playback through HQPlayer — body `{ enabled }` → `{ use_as_output, local, switching }`. Without Pro, only `enabled: true` for the box's own HQPlayer is allowed; anything else is a **403** |
| GET | `/hqplayer/discover` | Scan local subnet. Each instance carries `product` and `engine_version`, which is what tells a Desktop from an Embedded when a network holds both. The box itself is never listed |
| GET | `/hqplayer/filters` | Available interpolation filters (the active one is in `/hqplayer/status`) |
| PUT | `/hqplayer/filter` | Select a filter by index |
| GET | `/hqplayer/shapers` | Available noise shapers |
| PUT | `/hqplayer/shaper` | Select a shaper by index |
| GET | `/hqplayer/modes` | Available output modes |
| PUT | `/hqplayer/mode` | Select an output mode by index |
| PUT | `/hqplayer/volume` | Set volume — body `{ db }`, in dB → `{ success, db }`, **`db`** being the volume sent: kept within `volume_min_db`…`volume_max_db` of `/hqplayer/status`. **503** when HQPlayer refuses it — its volume fixed in its settings, as `detail` then says — or does not answer |
| DELETE | `/hqplayer/dsp` | Forget the persisted DSP selection of the HQPlayer chosen in the card; the others keep theirs. **503** while the box's own HQPlayer runs: the saved selection is the card's instance's, kept for when it stops |
| GET | `/hqplayer/status` | Current DSP status — carries **`length`**, the track duration in seconds as HQPlayer measures it (`null` when it knows none, e.g. a live stream). **`volume_db`** is HQPlayer's volume (`null` when it gives none to read); **`volume_min_db`** / **`volume_max_db`** the range it moves on, for a slider to use as given: the *Volume min* / *Volume max* set in HQPlayer, or −60 / 0 while HQPlayer has not said one; both `null` while **`volume_fixed`** is true — the volume fixed in HQPlayer's settings, which then refuses every change |

**Seeking through HQPlayer.** `POST /player/control` with `action: "seek"` moves in the track
(position in seconds, same payload convention as every other source), as `can_seek` allows.
Where HQPlayer has to open the track again — going back in an MP3, a Tidal track in its first
play, a track of Qobuz or HIGHRESAUDIO started about an hour ago — the music goes on from the
place asked after 1 to 1.5 s of silence. Of several seeks sent close together, the last one is
made, and those it replaces answer `success` too. **503** when the track asked for is no longer
the one that plays: a seek sent as a track ends does not move in the next. `duration` is
HQPlayer's own measurement in preference to the source's — it is the only value available
for a playback started outside Audiogravi<sup>ty</sup>. For a track Audiogravi<sup>ty</sup>
pushed, the length the source declared stands in when HQPlayer measures none — a local MP3
without an Xing/Info header, whose length comes from the library.

**Every source reaches HQPlayer**, streaming services included — there is no source-based
refusal left, only the format deny-list. HQPlayer pulls each track over HTTP from an address
on the LAN: `/library/signed/` for local files — an MP3's on [the box's relay](#routes-absent-from-docs) —,
and the service's own public proxy path for Qobuz / Tidal / HIGHRESAUDIO. Those URLs carry
**no session** by design (the same reason renderer-facing URLs do not), so they must stay in the
public-path allow-list. Qobuz and HRA are pushed with `?mode=redirect`, which 302s HQPlayer to the
CDN so the box relays nothing; Tidal has no CDN URL to give and is passed through, from the relay
until the box has the whole track. A `HEAD` on those addresses — on Tidal's, HQPlayer's alone —
answers the track's media type, and its `Content-Length` with `Accept-Ranges: bytes` once the size
is known: HQPlayer then keeps the box's address and asks it again as each track starts.

**`use-as-output`** is server-side and persisted, so every client agrees on where
library playback goes. Enabling answers **503** when no HQPlayer is configured or its
NAA is not running; disabling is always allowed and stops HQPlayer, releasing the local
sound card. Clients must not write this setting to correct an observed NAA outage — the
core refuses the play instead, naming the daemon.

Enabling also answers **503** when the local adapter and HQPlayer are on **different
major lines** (`pairing_ok` false), which does not carry sound. An *unknown* pairing —
`pairing_ok` null, because one of the two versions could not be read — is not a broken
one and is allowed.

The same refusal applies **at play time**, not only when the setting is switched on:
the setting is persisted, and the pairing can break under it — updating the adapter from
Audio Software is enough. A play routed to a mismatched pair answers 503 naming both
versions, exactly as it already does for an adapter that is not running.

**The filter and shaper lists belong to the mode.** `GET /hqplayer/filters` and
`GET /hqplayer/shapers` describe what HQPlayer offers **in the mode it is in**, and the
`value` each entry carries is its **position in that list**, not a stable identifier: the
same name sits at another position in PCM and in SDM (measured on Embedded 6.0.4: 77
filters in SDM, 67 in PCM). A client that changes the mode must re-read both lists before
sending a filter or a shaper — sent from the previous mode's list, a position selects
another filter, and HQPlayer accepts it.

**The box's own HQPlayer (HQPlayer Embedded, package `hqplayerd`).** While its unit runs,
Audiogravi<sup>ty</sup> plays through it, straight to the DAC with no NAA in between:
`local` is true, and every command goes to it on the loopback address. Neither the NAA
checks nor the pairing apply to it. The instance chosen in the card is kept — its address,
its own `use_as_output`, its saved DSP — and comes back when HQPlayer Embedded stops; until
then `DELETE /hqplayer/dsp` answers **503**.

`use_as_output` is then the setting of the box's own HQPlayer: on until it is turned off,
persisted apart from the card's. `PUT /hqplayer/use-as-output` changes it without stopping
the service:

- `enabled: false` stops HQPlayer's music and takes the sound card from it. It keeps running
  and answering, unheard, and plays go to MPD.
- `enabled: true` stops MPD's music and gives the sound card back, with the filters and the
  volume HQPlayer had: at most the volume it was turned off at, or the one set since by
  `PUT /hqplayer/volume`. One that no longer answered when it was turned off (its half hour
  without a licence over) is restarted, and has the volume it last gave, with the filters of
  its configuration. **503**, with what to do in `detail`, when another program holds the
  sound card or it is not there: nothing has changed then, and MPD plays on. **503** too when
  HQPlayer has the sound card back but does not answer, or did not take its volume back:
  `use_as_output` is then true, so read it again after an error.

Either way takes a few seconds, during which `switching` is true and `use_as_output` may
still read as it was. The change goes on if the client disconnects: read
`GET /hqplayer/use-as-output` until `switching` is false. A transport command sent meanwhile
waits, then goes to the player that has the sound card.

Each time it starts, and when its settings are saved on its own web page, the box's own HQPlayer is
given back the volume it had, unless the one of its configuration is lower. `switching` is true
meanwhile, and a play sent to it waits.

A sound card chosen for `hqplayerd` while it is off (`POST /audio-stack/output` or
`POST /steering/switch-output`) is kept for when it is turned on. Activating a profile that
starts `hqplayerd` alone turns it on. A network renderer selected at the same time as HQPlayer
is a **409**.

### Streaming subscription state — Qobuz, Tidal, HIGHRESAUDIO

The three services publish the **same two fields** on their `/<service>/connection`
endpoint, with the same meaning, so a client reads them the same way whichever
answered:

| Field | Meaning |
|---|---|
| `has_subscription` | Whether the account may play the catalogue in full. `false` means it is **still connected and still signed in** — the account is not rejected, it is limited. `null` means unknown: disconnected, or the service could not be asked |
| `subscription` | The plan the service names (`Studio`, `HIFI`…), or `NO SUBSCRIPTION` when it names none, or `null` when unknown |

⚠️ **What `false` leaves playable is NOT the same on the three services** — it is the
one thing a client must not generalise:

| Service on `has_subscription: false` | What still works |
|---|---|
| Qobuz, Tidal | The whole catalogue stays **browsable**; every track resolves, as a **30-second excerpt**. Shelves stay up |
| HIGHRESAUDIO | The catalogue, favourites and playlists **refuse the session** (`NO SUBSCRIPTION`, no URL). Only the **Vault** — the account's purchases — plays. A client that leaves the shelves up gets empty grids |

⚠️ **`null` must be read as subscribed.** A client that predates these fields, and a
core that cannot reach the service, must never accuse a paying account or hide its
shelves. Only an explicit `false` narrows anything.

The quality AG is configured to request (`quality` for Tidal, `format_id` for Qobuz)
is a **request, not an entitlement**: both services keep accepting it after a plan
ends. Never present it as what will be heard.

### Tidal — `/tidal/*`
| Method | Path | Description |
|---|---|---|
| GET | `/tidal/connection` | Connection state (`connected`, `user_id`, `country_code`, `quality`, `subscription` + `has_subscription` — the shared subscription contract (see **Streaming subscription state** above)). `quality` is what AG **asks** Tidal for, not what it grants. `connected` says that an account is signed in, not that Tidal answers: it stays `true` through an internet cut |
| POST | `/tidal/connection` | Start PKCE login flow |
| POST | `/tidal/connection/submit` | Complete login (paste redirect URL) — same body as `GET /tidal/connection` |
| DELETE | `/tidal/connection` | Disconnect |
| GET | `/tidal/stream/{track_id}` | DASH→FLAC proxy stream — **public (no auth)**, used by UPnP renderers on the LAN. HQPlayer alone is sent to [the box's relay](#routes-absent-from-docs) for it (**302**) until the box has the whole track. **503**, with the reason, when Tidal refuses the play or cannot be reached; **404** for a track Tidal does not have |

### Qobuz — `/qobuz/*`
| Method | Path | Description |
|---|---|---|
| GET | `/qobuz/connection` | Connection state (`connected`, `user_id`, `format_id`, `subscription` + `has_subscription` — the shared subscription contract (see **Streaming subscription state** above)). `format_id` is what AG **asks** Qobuz for, not what it grants |
| POST | `/qobuz/connection` | Start OAuth2 flow → `{ oauth_url }`. The core first downloads 9.2 MB from Qobuz, so the answer may take a minute on a slow line: open the sign-in window on the click and point it at `oauth_url` once it arrives — a window opened after the answer is blocked by the browser past a few seconds. **502** with the reason in `detail`: Qobuz too slow (no byte for 30 s, or over 2 min in all), the connection cut, an answer over 64 MB, an error answer from Qobuz, Qobuz unreachable, or an answer this version does not expect |
| GET | `/qobuz/oauth/callback` | OAuth2 callback (browser redirect target) — renders a styled result page; a core failure returns the styled **error** page with status **502**, not a raw 500 |
| DELETE | `/qobuz/connection` | Disconnect |
| GET | `/qobuz/stream/{track_id}` | FLAC pass-through proxy — **public (no auth)**, used by UPnP renderers on the LAN. `?mode=redirect` → **302** to a fresh CDN URL (local MPD path: MPD follows it, so the enqueued proxy URL never expires and AG relays no bytes). **503** `{"detail": "Qobuz unavailable"}` when the track cannot be resolved or the CDN cannot be reached — the reason is written to the journal and never to the caller, the endpoint taking no key. A CDN that answers and **refuses** keeps its own status instead (a **403** says the signed URL was rejected, which is not the same failure as an unreachable CDN) |

### HIGHRESAUDIO (HRA) — `/highresaudio/*`
| Method | Path | Description |
|---|---|---|
| GET | `/highresaudio/connection` | Connection state (`connected`, `username`, `subscription` + `has_subscription` — the shared subscription contract, see **Streaming subscription state** above). `subscription` is HRA's own word for the session — `SUBSCRIPTION` or `NO SUBSCRIPTION`; `has_subscription` is `false` when the account can play only its purchases (the Vault): the catalogue, favourites and playlists refuse that session. `null` while disconnected. A client reading a core that predates the field must treat its absence as subscribed |
| POST | `/highresaudio/connection` | Log in — body `{username, password}`. 401 when HRA issues no session (bad credentials). An account without a subscription IS connected, with `has_subscription: false` |
| DELETE | `/highresaudio/connection` | Disconnect (logout + clear credentials) |
| GET | `/highresaudio/stream/{track_id}` | FLAC pass-through proxy — **public (no auth)**, used by UPnP renderers on the LAN. `?mode=redirect` → **302** to a fresh CDN URL (local MPD path: MPD follows it, so the enqueued proxy URL never expires and AG relays no bytes). Same error contract as the Qobuz proxy: **503** `{"detail": "HRA unavailable"}` when the track cannot be resolved or the CDN cannot be reached (reason to the journal, not to the caller), the CDN's **own status** when it answers and refuses. Same path shape as the Qobuz route: an empty or multi-segment id is **404**, never a request to HIGHRESAUDIO |

### Services — `/services/*`
| Method | Path | Description |
|---|---|---|
| GET | `/services/{name}` | What the service is and how it is set: its states, its main process, since when it runs, whether it starts with the box, its unit's properties. `running_time` is how long it has run, in seconds, `null` when it does not run. `active_enter_timestamp`, its last start, is on the box's clock and names no time zone: to say how long a service has run, read `running_time`. Its live figures come with the `services_metrics` event |
| POST | `/services/{name}/start` | Start |
| POST | `/services/{name}/stop` | Stop |
| POST | `/services/{name}/restart` | Restart |
| POST | `/services/{name}/properties/validate` | Check an override without applying it → `{ valid, errors, warnings, properties_preview }`; `errors` names the values a service cannot start with (see **Saving settings**); `warnings` include one when a real-time policy at or above `own_sound_rt_priority` would rank the program's other work ahead of its sound |
| POST | `/services/{name}/properties/restore` | Put back the override that the last change which stayed replaced (`has_backup` in `GET /services/{name}/properties`) — applied as a save is, see **Putting settings back** |
| DELETE | `/services/{name}/properties/override` | Drop the override, back to unit defaults — applied as a save is, see **Putting settings back** |
| POST | `/services/{name}/action` | start / stop / restart / enable / disable — **only Audiogravi<sup>ty</sup>-managed units** (audio engines + core AG services); a non-managed unit is rejected |
| GET | `/services/{name}/properties` | systemd unit properties. `nice` and `cpu_scheduling_policy` are `null` when the unit keeps systemd's default (nice 0, policy `other`) — render as "default"; an unlimited limit reads `infinity`. `own_sound_rt_priority`: the real-time priority the program gives its own sound threads — `40` for MPD — or `null`; a real-time policy at that priority or above on the whole service ranks its other work ahead of its sound. The `properties` block of `/services/{name}` follows the same rules |
| POST | `/services/{name}/properties` | Apply RT/CPU/IO override properties — managed units only; each value is strictly validated (no directive injection) and the override is **always** re-validated server-side (`skip_validation` is ignored) |

On the core's own unit (`ag-core-server`), `stop`, `restart` and `reload` — as routes, through `/action`, or through `POST /services/{name}/properties` with `apply_immediately` — answer **409** while the core is installing software, and nothing is stopped. `detail` names what is being installed and is meant to be shown as is.

**States** — a service's `state` is systemd's `ActiveState`, except a unit systemd keeps restarting after a failure (`activating` / `auto-restart`), which reads `failed`. `sub_state` also takes systemd's `auto-restart-queued`, `failed-before-auto-restart` and `dead-before-auto-restart`.

**Saving settings** — `POST /services/{name}/properties` answers **400**, `detail` saying why and meant to be shown as is, when:
- **refused before anything is written** — values a service cannot start with: `cpu_scheduling_priority` above 0 without `fifo` / `rr`, or 0 with one; a `cpu_affinity` naming a CPU the box does not have; `memory_max` or `memory_high` under `16M`; `limit_nofile` under `1024`. `/properties/validate` lists the same in `errors`;
- **undone** (`apply_immediately`) — a running service that does not stay up for 3 s after its restart, or that systemd refuses to start, gets its previous settings back and is restarted; `detail` says whether it runs again;
- **kept, service stopped** — a service already restarting in a loop keeps the new settings, and is stopped.

A service not running when the save arrives — stopped, or dead after a failure — is not started: **200** with `service_restarted: false`, the settings apply at its next start. The answer comes once the service is restarted and watched: seconds, up to the time systemd allows its stop and start. The backup `/properties/restore` puts back is only replaced by a change that stays — a refused or undone save leaves it as it was.

**Putting settings back** — `/properties/restore` and `DELETE /properties/override` answer **200** `{ success, message, service, service_restarted }` once the settings put back are in place: a running service is restarted on them and watched (`service_restarted: true`); one that is not running is left as it is (`false`), they apply at its next start. `message` is meant to be shown as is. They answer **400**, `detail` saying why, when:
- the service's current settings cannot be read (nothing changed), or systemd refuses the reload;
- **undone** — a running service that does not start on them gets back the settings it ran on and is restarted; `detail` says whether it runs again. The backup stays, as before the call;
- **kept, service stopped** — a service already restarting in a loop keeps them, and is stopped.

On the core's own unit (`ag-core-server`), both answer **409** while software is being installed, as a save applied at once does.

### Profiles — `/profiles/*`
| Method | Path | Description |
|---|---|---|
| GET | `/profiles/detailed` | Profiles with their contents |
| POST | `/profiles/{profile_id}/activate` | Activate a profile |
| POST | `/profiles/{profile_id}/deactivate` | Deactivate a profile |
| GET | `/profiles/configuration` | Current configuration snapshot |

**Profile `state`** — `active` when the box is exactly as the profile describes: every service it starts runs, every one it stops is stopped. `error` only for the profile **in effect**: a service it starts has failed, or one it stops keeps being restarted, and everything else is as it describes. For any other profile, a failed service counts as not running (`partial`, `inactive`); it shows only in the `services_failed` count of `profile_metrics`.

**Profile `critical`** — `true` when the profile starts a service flagged `critical` (the NAA and HQPlayer Embedded). The core derives it from the services; a `critical` written for a profile in `audio-config.json` is ignored.

**`POST /profiles/{profile_id}/activate`** takes an optional body `{ "push_endpoint": "<this device's push endpoint>" }` (at most 2048 characters, like `endpoint` at `/push/subscribe`): the *Profile Activated* push notification then goes to the other subscribed devices only. Without it, or with `null`, every subscribed device gets it. A deactivation sends no notification.

**Profile `runs_here`** — `false` when the profile starts a service that cannot run on this box (`services_not_here` below): it can never be made available, so show no tile for it. In every profile, `services_to_stop` and `services_status` leave those services out; `services_to_start` keeps them.

`GET /profiles/configuration` → `{ services, profiles, topology_link, services_not_here }`. `services` and `profiles` are the whole of `audio-config.json`. `services_not_here` names the services that cannot run on this box — not installed, and their software has no build for it or a conflicting package is installed (Roon Server on ARM, Roon Bridge beside Roon Server): show no tile for them. A service whose source could not be asked is not named.

### Performance — `/performance/*`
| Method | Path | Description |
|---|---|---|
| GET | `/performance/cpu/info` | Per-core governor and frequency |
| POST | `/performance/cpu/governor/set` | Apply a governor now |
| POST | `/performance/cpu/governor/save` | Persist the current governor |
| POST | `/performance/cpu/governor/systemd/create` | Reapply it at every boot |
| GET | `/performance/rt-processes` | Real-time scheduling per audio process → `[{ name, pid, running, policy, priority, is_rt, audio_threads, outranked }]`. With `audio_threads: true` (MPD), `policy` / `priority` / `is_rt` are those of the weakest of the threads that carry the sound — MPD makes them real time itself — not of the main thread. `outranked: true`: they are real time, and another thread of the program is real time at or above them and runs ahead of the sound |

**Benchmarks** — start a test, then poll it by `{test_id}`. **No UI screen calls
these today**; see `/docs` for their request/response shape (on a core that serves it).

| Method | Path | Description |
|---|---|---|
| POST | `/performance/latency/test/start` | Start a latency test (`cyclictest`) |
| GET | `/performance/latency/test/{test_id}/result` | Result |
| POST | `/performance/latency/test/{test_id}/cancel` | Cancel |
| POST | `/performance/network/test/start` | Start a network stability test (`iperf3`) |
| POST | `/performance/network/test/{test_id}/cancel` | Cancel |

For an iperf3 test, `iperf3_config.server` is an address or a host name, followed by `:port`
when the server does not listen on 5201 — `[address]:port` for an IPv6 address. One that names
no server — an empty field, a port that is not a number or outside 1–65535 — is refused with
422 before the test starts.

### Push notifications — `/push/*`
| Method | Path | Description |
|---|---|---|
| GET | `/push/vapid-public-key` | VAPID public key for subscription |
| POST | `/push/subscribe` | Register push subscription |
| DELETE | `/push/unsubscribe` | Remove subscription (query param: `endpoint`) |
| POST | `/push/test` | Send the test notification to one subscribed device |

`GET /push/vapid-public-key` → `{ public_key }`, or **503** when the box has no usable VAPID keys.

`POST /push/subscribe` → body `{ endpoint, keys: { p256dh, auth } }`; `endpoint` is an `https://` URL of at most 2048 characters (**422** beyond). The three routes above answer without a session.

`POST /push/test` → body `{ endpoint }`, **with** a session. Sends the test notification to that subscribed device only. **200** `{ success: true, message }` when the device's push service accepted it — whether it shows still depends on the device's own settings; **404** the endpoint is not subscribed; **502** the push service refused it or could not be reached; **503** the box has no usable VAPID keys. `detail` is a sentence to show the user as it is. A core without this route answers FastAPI's own **404** `{"detail": "Not Found"}`.

### System info — `/sysinfo/*`
| Method | Path | Description |
|---|---|---|
| GET | `/sysinfo/current` | CPU, memory, disk, network snapshot |
| GET | `/sysinfo/metrics` | Live metrics series |
| GET | `/sysinfo/system` | Host identity (kernel, distro, uptime) |
| GET | `/audio-hw/devices` | ALSA cards + USB interfaces (own group, not under `/sysinfo`) |
| GET | `/sysinfo/logs` | Journalctl logs for a unit |
| WS | `/sysinfo/terminal/ws` | Interactive PTY shell (WebSocket) |
| GET | `/sysinfo/status` | Aggregated health of the box |
| GET | `/sysinfo/cpu` | CPU model, cores, frequencies |
| POST | `/sysinfo/logs/stream/start` | Start streaming a unit's journal on SSE |
| POST | `/sysinfo/logs/stream/stop` | Stop streaming it |
| POST | `/sysinfo/actions/reboot` | Reboot the machine |
| POST | `/sysinfo/actions/restart-backend` | Restart the core |
| POST | `/sysinfo/actions/update` | Self-update the core to a newer release; admin **password** required |
| GET | `/sysinfo/update-status` | Current self-update progress (phase) |
| GET | `/sysinfo/support-report` | Full state snapshot for the owner to send to support; **admin-only** |

`GET /sysinfo/support-report` → one snapshot of the box, built on demand. Sections:

- `box` — `ag_version`, `build` (which build of the core runs: `{ version, arch, build_date, git_commit, git_branch }`, `null` when it carries none), `machine` (the model as its maker wrote it, `null` when it says none), `architecture`, `hostname`, `os`, `python`, `enabled_modules`.
- `licence` — `status` (the verdict: `trial | lifetime | starter | expired | version_expired | tampered | no_license`), `plan`, `device_id`, `days_remaining`, `activated_at`, `expires_at`, `version_scope`, `order_id` (its first group only, `AG-XXXX…`: the order id is the licence key), plus `online_check` `{ status, valid, checked, checked_at }`. No `.lic` content.
- `system` — `uptime`, `boot_time`, `load_average`, `memory`, `cpu`, `temperature`, `os_release`, `kernel`, and `network_interfaces` as `{ name, ipv4, ipv6, is_up }`. No MAC.
- `network` — `gateway`, `default_interface`, `lan_ip`, `dns_servers`, `clock` `{ timezone, ntp_service, ntp_synchronized, local_time }`, `links` (per interface `{ name, up, mtu, type: wired|wifi, carrier?, speed_mbps?, duplex?, bitrate?, signal_dbm?, ssid?, note?, addr_source? }`), `mdns` `{ service, announced }` and `reachability` `{ internet, license_server? }` — each a measured TCP probe `{ host, port, reachable, latency_ms | error }`. A read that failed carries `gateway_error` / `dns_error` instead of an absent key: a failed measurement is never rendered as "no default route". `addr_source` is `dynamic | static`, absent when the interface has no global IPv4 address; `dynamic` for the interface as soon as one of its addresses is leased. It means leased — not "will change": a router-side reservation also reads `dynamic`. `carrier`, for a wired interface that is up, is `false` when nothing is at the other end; `true` without `speed_mbps` is a link that has no speed (a bridge, a VPN). `mdns.announced` is the name the box is configured to answer to, `null` when it could not be read — never render `null` as "announces nothing". `mdns.service` is the systemd state of `avahi-daemon`.
- `web_ui` — how the interface is actually served, **probed against the running server**, never read from config: `scheme`, `port`, `reachable`, `ui_build` (the served `build.json`, with the same fields as `box.build`), `certificate` `{ subject, issuer, not_before, not_after, days_left, san_dns, san_ips, covers_lan_ip }` and `ca` `{ bootstrap_port, available, subject, not_before, not_after, fingerprint_sha256, issuer_matches, signature_verified }`. `covers_lan_ip` / `signature_verified` are `null` when undecidable, never `false`.
- `self_update` — `state` (the updater's own phase), `bootstrap_url` (the address the installed updater fetches the installer from, read from its script; `null` when it cannot be read), `download_token_present` (presence only) and `releases` `{ url, http_status, latency_ms, accessible, latest?, note? }`. `accessible` is the **measured** answer to "can this box see a release": `true` (with `latest`), `false`, or `null` when GitHub's anonymous rate limit makes it undecidable.
- `env_sanity` — whether the deployed `.env` carries what the code expects: `path` (the file pydantic actually loaded), `mode`, `world_readable`, `keys_present`, `expected_keys`, `missing`, `unknown`. **Names only, never values.** `missing` is an inventory — those keys run on `config.py` defaults — not an alarm.
- `storage` — `mounts` `{ mountpoint, for_paths, total_bytes, free_bytes, used_percent, read_only }` for `/`, `/var`, `/var/log`, `/tmp`, the backup dir, MPD's cache and every library root. `read_only` is set when the kernel remounted the filesystem read-only. An entry whose disk failed or did not answer carries `error` and none of the figures.
- `packages` — `{ id, label, status, installed_version, supported_here, availability, availability_reason, restart_needed }`. `availability` and `availability_reason` are those of `GET /packages/`: they say why a package cannot be installed here, where `supported_here` only says that it cannot. `restart_needed` is `true` when its service still runs the version before. No update check, so no apt refresh and no vendor calls.
- `services` — `managed` (the units AG drives that are installed on the box, and the interface's own, each `{ name, state, sub_state, enabled, masked }`), `failed_elsewhere` (every other failed unit, of any kind — a mount as well as a service —, each `{ name, state, sub_state, description }`) and `total_units` (services alone). What systemd left unanswered is said beside the rest: with `unit_files_error`, a stopped service may be missing from `managed` and `masked` is `null`; with `failed_units_error`, `failed_elsewhere` is empty for want of an answer.
- `audio_stack` — the `/audio-stack/status` payload: `outputs`, `selected_output`, per-service `{ service_id, config_path, configured, output, configured_device, pinned_device, output_in_use, device_matches_pin?, dop?, dsd_full_volume?, volume_on_dsd? }`, `library_sources`. An `output` whose `pinned_device` is `null` is chosen and not there now.
- `audio_live` — the audio path **as it is now**, not as configured: `cards` (ALSA cards with `usbid`, `usbbus`, `usb_speed_mbps`, `usb_version` — a DAC that came up Full-Speed instead of High-Speed is a silent degradation), `active_streams` `{ stream, direction, format, rate, channels, state, held_by }` (the bit-perfect proof), one for each stream a program has open, playing or not: `state` is the kernel's (`RUNNING`, `OPEN`…), `format`, `rate` and `channels` are empty while none is set, and `held_by` names the program, `null` when the kernel does not — the card refuses every other one meanwhile —, `cpu_governor`, `cpu_mhz` and `cpu_slowed`. `cpu_slowed` is `true` on a Raspberry Pi while its power-supply alarm is raised — `cpu_mhz` is then `null`, because the figure Linux gives there is the speed it asked for, not the one the processor runs at —, `false` while that alarm is quiet, and `null` on a machine without it, where `cpu_mhz` is the figure Linux gives. An unreadable `/proc/asound` sets `cards_error` rather than reading as "no DAC".
- `audio_tuning` — per audio unit, `load_state` first: `systemctl show` answers for a unit that does not exist on the box, with the defaults it *would* apply, so anything other than `loaded` means **no tuning fields are returned** for that unit (`ActiveState` cannot tell a stopped unit from an absent one). Only `not-found` means the software is absent — `masked`, `bad-setting`, `error` and `stub` all describe a unit file that **exists**, and a client must not render them as "not installed". For a loaded unit: what systemd is **configured** to apply against what the process **actually** carries: `configured` `{ nice, cpu_affinity, cpu_sched, cpu_sched_priority, io_class, io_priority, io_accounting, ip_accounting, drop_ins }` vs `live` `{ nice, cpu_sched, cpu_sched_priority, cpu_affinity, io }`, plus `restarts` (Restart=always masks crash loops), `started_at` (a date as `systemctl` writes one, on the box's clock as it is now set), `memory_bytes`, `cpu_used_seconds`. The difference between the two halves is a drop-in that did not apply.
- `av_peers` — the audio ecosystem around the box: `output` `{ kind: box | hqplayer | speaker, name?, protocol?, connected? }`, where the library plays (`protocol` and `connected` for a speaker), `upnp_renderers` / `upnp_servers` `{ name, host, is_local? }` and `cast_speakers` / `airplay_speakers` `{ name, model, host }` (same network segment only) — each of these five leaves `<key>_error` in its place when it could not be read —, `hqplayer` `{ configured_host, port, local, output, product?, engine_version?, available?, state?, probe?, error?, found_on_network }` — `configured_host`/`port` are the instance chosen in the HQPlayer card (never the settings' seed), `local` whether the box's own HQPlayer is the one played through, `output` whether library playback goes to HQPlayer, `probe` the TCP path to the card's instance (absent while the box's own is played through) and `roon` `{ configured_host, in_use, state?, zones?, probe?, found_on_network }` — `state` and `zones` as in `GET /library/roon-status`, absent on a box that does not use Roon. Both peers report what the **network** holds regardless of configuration. `roon.in_use` reads the pairing token: `roon_core_host` defaults to `127.0.0.1`, so a host alone never means "configured".
- `configs` — one entry per audio config: `{ service_id, path, exists, size_bytes, modified, mode, lines, dropped_comments, redacted, truncated, backups_total, last_backup }`. See the redaction contract below.
- `library` — `declared_roots`, `has_local_library`, `roots_detail` `{ path, exists, readable, empty?, mount?, not_mounted?, no_answer?, error? }`, and `mpd_database` `{ path, declared, exists?, size_bytes?, modified? }` where `declared` ∈ `declared | not_declared | config_unreadable` — an unreadable `mpd.conf` is not the same diagnostic as a database that was never built — plus `mpd_stats` `{ songs, albums, artists, state, volume, db_updated, mpd_error }` asked of MPD itself (`volume` is `null` or `-1` when MPD has none). `exists` and `readable` are `null` when the folder's disk did not answer (`no_answer`: after how long) or failed (`error`). `mount` `{ path, source, fstype }` is what serves the folder; `not_mounted` `{ path, source, state }` is a share or a disk that should be mounted there and is not — `mount` is then the box's own disk, and is not to be shown as the library's.
- `streaming` — per service (`qobuz`, `tidal`, `highresaudio`, `roon`): `true`, `false`, or **`null` when the probe could not run** (module not enabled, or it raised) — with the reason under `probe_errors: { service: reason }`, present only when there is one. `null` must render as *unknown*, never as "not signed in". Never a token. `no_subscription` lists the services signed in with an account that has no subscription, and is present only when there is one. **Every key is a service** except the metadata ones (`probe_errors`, `no_subscription`, `error`) — a client must exclude those rather than match a hardcoded service list, or a service the core adds later disappears from a section that still looks complete.
- `journal` — what went wrong over the last 7 days, redacted like the configs. `lines` is about the `units` listed beside it — those AG drives, the interface's, and any unit in failure: what systemd, `sudo` and the kernel logged at `warning` or above and, of what the programs print themselves, the lines that tell of trouble. `priority` is `warning`; a core that does not send it, or sends another, read systemd's errors alone. `kernel` is hardware trouble — USB, storage, power, heat —, from every boot the journal still holds. Both are in the order of the clock; a message written several times is folded into its first occurrence, annotated `[×N, last <timestamp>]`, and the lines below the first of a message are indented. `left_out` / `kernel_left_out` count the distinct messages that did not fit; `read_since` / `kernel_read_since` is the date the lines were read from when there were too many to read them all, else `null`. `boots` is `{ total, recent }`; `kept_since` is the date the journal starts at when it is younger than those 7 days — nothing is known of what came before —, else `null`. A sub-read that failed carries `error` / `kernel_error` / `boots_error`; the others are still returned.

**Secrets are redacted before the report is built.** Config files are reduced to their
effective directives — comments dropped except the Audiogravity marker, `#`/`//`/XML
alike — and any credential-shaped directive **or value** is replaced with `«redacted»`,
the directive **name** kept so the reader still learns the setting exists. API keys, the
JWT secret, CIFS credentials, streaming tokens, the `.lic` content and library contents
never appear: in what programs wrote (`journal`, `mpd_error`), a file or a folder of the library
reads `«file».flac` or `/mnt/music/…`. Each config entry carries `dropped_comments`, `redacted` and `truncated`
counts — a cut is never silent.

The payload carries `report_version` (**2** since the network/web/self-update/env/storage/
audio-live/audio-tuning/av-peers/journal sections were added); a client older or newer than
its core must state a section's absence rather than render an empty one as a negative finding.

A section the core could not collect, or that did not answer within 30 s, carries its own
`error` key instead of sinking the response; the call still returns **200**. On-demand only: it shells out (lsblk, findmnt,
dpkg), so it is not cached, polled or scheduled.

`POST /sysinfo/actions/restart-backend` answers **409** while the core is installing software, and `POST /sysinfo/actions/reboot` while anything is being installed on the box — by the core, from the Terminal, over SSH. Nothing is restarted; `detail` names what is being installed and is meant to be shown as is.

`POST /sysinfo/actions/update` body: `{ password, version?, token? }` → `{ status: "updating", from, to }`. Admin + **password** gated. Launches a **detached** updater (transient systemd unit) that reinstalls the core binary (to `version`, or latest when omitted), health-checks it, and **rolls back** on failure. `token` is an optional GitHub PAT for the private releases repo (Early Access); when omitted it falls back to the core's configured `RELEASE_DOWNLOAD_TOKEN`. Health-check requires the new binary to report the **target version** (not just answer `200`). Returns **409** if an update is already in progress (a crashed/stale in-progress state older than 15 min is ignored, so a dead updater can't wedge this), and while anything is being installed on the box — `detail` then names it, as for a refused reboot. Follow progress via `GET /sysinfo/update-status`.

`GET /sysinfo/update-status` → `{ phase, from?, to?, error?, updated_at? }` where `phase` ∈ `idle | starting | downloading | installing | verifying | done | rolled_back | failed`. Read from disk, so it survives the core restart mid-update. `error`, set on `rolled_back` and `failed`, is a sentence to show as it is — the installer's own reason when it stopped.

### Audio Stack — `/audio-stack/*`
Per-service minimal-config provisioning for the audio stack (mpd, upmpdcli, shairport).
Consumed by the first-time-setup modal + the editor's **Guided** mode in AUDIO
SERVICES CONFIGURATION. **Admin-only** — every endpoint requires an
administrator. **No licence needed**: setting the machine up is not a paid
feature, so the gate is about the role, not the edition.

| Method | Path | Description |
|---|---|---|
| GET | `/audio-stack/status` | Detected outputs, library sources, per-service pinned output + config state |
| GET | `/audio-stack/library-scan-status` | Whether MPD is currently indexing its database (post-library-change indicator) |
| POST | `/audio-stack/provision` | (Re)generate minimal configs — always overwrite-with-backup; admin **password** required |
| POST | `/audio-stack/output` | Targeted: change one service's audio output in place |
| POST | `/audio-stack/dop` | Targeted: turn DoP on or off for the output mpd plays on |
| POST | `/audio-stack/dsd-full-volume` | Targeted: bring the DAC mpd plays on to full volume during DSD, or leave it as set |
| POST | `/audio-stack/library` | Targeted: change mpd's music library in place |
| GET | `/audio-stack/mounts` | List UI-created network (CIFS) music mounts, with live mount state |
| POST | `/audio-stack/mounts` | Create + connectivity-test a CIFS mount; admin **password** required |
| DELETE | `/audio-stack/mounts/{slug}` | Remove a UI-created mount (units, credentials, mountpoint) |

`GET /audio-stack/status` → `{ outputs: [{ hw, card_name, usb_id, device_id, label, category, is_usb_dac, recommended }], library_sources: [{ kind: "usb"|"mount", label, path, uuid, fstype }], selected_output: { usb_id, card_name, device_id } | null, services: [{ service_id, config_path, regenerable, configured, output: { usb_id, card_name, device_id } | null, configured_device, pinned_device, output_in_use: { usb_id, card_name, device_id } | null, device_matches_pin?, dop?, dsd_full_volume?, volume_on_dsd? }] }`. `dop` is on the `mpd` entry only: whether DSD leaves for the output mpd plays on as DoP — as mpd says it when it plays on one output, else as its file says it for the output mpd starts on, or for the one pinned here (mpd stopped by a profile); `null` when neither can say. `dsd_full_volume` is on the `mpd` entry only too: whether the DAC of mpd's `output_in_use` has its own volume brought to full while it receives DSD (`POST /audio-stack/dsd-full-volume`) — `true` when nothing is set for that DAC; `null` when mpd's `output_in_use` is. `volume_on_dsd` is on the `mpd` entry only too: whether mpd's volume acts on DSD — its file turns DSD into PCM before the volume, with a global `audio_output_format` naming PCM bits. AG writes `"*:32:*"` on a box where none of mpd's outputs takes DSD as it is and DoP is off, and takes it out otherwise; `null` when the file cannot be read. `services` lists the services AG generates (mpd, upmpdcli, airplay — `regenerable: true`), then, on a box that declares it, **`hqplayerd`** (HQPlayer Embedded — `regenerable: false`): its file is the vendor's, and AG only ever sets its output there, so it has no first-time setup and no reset. `configured` is **true only when the file carries the AG marker** (not mere existence — distro packages ship defaults); for `hqplayerd`, whose file never carries it, it means it has an output (`output_in_use`), chosen here or on its own web page. `services[].output` is the per-service pinned output (null for upmpdcli / unset): the last one chosen with `/provision` or `POST /audio-stack/output`. `services[].output_in_use` is the one the service plays on, or would once started, wherever it was chosen — those two routes, `POST /steering/switch-output`, the file edited by hand —, and the one to show as chosen: as `outputs` describes it or, of a card that is not there now, `card_name` and `device_id` as the file names them, with `usb_id` `null` unless that card is the pinned one. It is the pinned output when the file does not say, and `null` when none was pinned either. `selected_output` is a back-compat single pin derived from the per-service map.

These three fields were added without bumping `report_version`, so a client must treat an **absent** key and a `null` one as different answers: absent means the core predates them and said nothing; `null` means it looked and found nothing. Rendering the first as the second asserts a fact the payload never carried.

An output's `hw` is `hw:CARD=<id>,DEV=<n>`, its card named by its ALSA id.
`configured_device` and `pinned_device` are two **different** facts and the gap between them is the point: `pinned_device` is the address the stored pin resolves to, `hw:CARD=<id>,DEV=<n>` (what AG believes it selected), `configured_device` is what the service is really playing on, as its file writes it — `hw:CARD=<id>,DEV=<n>`, or `hw:<card>,<device>` in a file written by hand or by an older AG; `device_matches_pin` compares the cards they reach. For MPD that is the block MPD has **enabled** — or, when MPD does not answer, the one its file starts on —, not the first block in `mpd.conf`. `device_matches_pin` is present **only when both are known**: a missing pin or an unparsable config is *unknown*, never "they agree". They drift apart when a config is hand-written or predates per-service pins, or when the output was changed with `POST /steering/switch-output`, which pins nothing; and that drift is exactly what a support report exists to surface.

`GET /audio-stack/library-scan-status` → `{ scanning: bool, job_id? }`. `scanning` is true while MPD's database `update` runs (its `updating_db` status field is set); `job_id` is that update's id when scanning. Best-effort — an unreachable MPD reports `{ scanning: false }` rather than erroring. The UI polls this (~1.5 s) after a library change (`/provision`, `/library`) to show a transient "indexing library" indicator and hide it once the scan settles; the indicator also probes it **once on mount**, so leaving and returning to the config tab mid-index re-attaches to the running scan instead of losing it. Admin-only.

`POST /audio-stack/provision` body: `{ card_name, usb_id?, device_id?, (music_directory | library_usb_uuid + library_fstype), regenerate?, services?, dop?, admin_password }`. `dop` (default `false`): mpd sends DSD to the chosen output as DoP; the other outputs keep it off. mpd's file also gets `audio_output_format "*:32:*"` — DSD turned into PCM before its volume — when none of the outputs it lists takes DSD as it is and DoP is off (`volume_on_dsd`) → `{ device, selected_output, music_directory, results: [{ service_id, status: "generated"|"regenerated"|"error", config_path?, backup_path?, restarted?, error? }] }`. **Always overwrites** the config, auto-backing up any existing file first (distro packages ship defaults, so an only-if-absent write never applied). **Both** the initial provision and per-service `regenerate` require the admin `admin_password` (verified — wrong/missing → **401**). Pins the chosen output for each targeted service that drives an ALSA device (mpd, airplay) — unless `audio-topology.json` cannot be read: the file is then left as it is and the pin is not recorded, so `status` keeps the previous one — and **triggers an MPD database rescan** when mpd's library is (re)generated — skipped when there is no library, since nothing would be walked.

`music_directory` carries **three distinct values**, and absence is not emptiness:

| Value | Meaning |
|---|---|
| absent (`null`) | Nothing is said about the library — the one mpd already has is **kept**. This is what a "reset to minimal" sends: it resets the rest, not your music. |
| **empty string** | The box deliberately has **no local library** — a streaming-only setup, an AirPlay receiver, a UPnP bridge. mpd's `music_directory` directive is **omitted**, never written empty (mpd refuses to start on `music_directory ""`, and on a relative path). Without the directive mpd starts, disables its database and still accepts streams. |
| a path | Used, after checks. |

A path that is given must be **absolute, existing, a directory, and readable by the account mpd runs as** — a directory this process can read is not necessarily one mpd can, and that failure is indistinguishable from an empty library once mpd is running. Any of those fails with **400** carrying a message written to be shown as-is. Checked **before** any side effect (output pin, ALSA index pin, USB mount), so a refusal never leaves the box half configured. Ignored entirely when `library_usb_uuid` is set.

`POST /audio-stack/output` body: `{ service_id, card_name, usb_id?, device_id? }` → `{ service_id, device, output }`. `service_id` is `mpd`, `airplay` or `hqplayerd`. Rewrites **only** the ALSA device directive of that service (via steering's device switcher) and pins the new per-service output (not when `audio-topology.json` cannot be read: the file is left as it is) — the rest of the config is preserved, but for mpd's DSD conversion, which follows the new card when mpd's file is rewritten (`volume_on_dsd`). An mpd whose file has several outputs is moved over its socket instead, without a restart (`POST /steering/switch-output` says what its file then takes). The service is restarted only if it runs: a stopped one stays stopped, and starts on the output chosen. For `hqplayerd` the output also becomes the sound card (`<output type="alsa">`) and nothing else changes — its rates, DSD included, are set in its own web interface; it is restarted only if it runs, never started, then given back the volume and the filters it had: the answer comes once it has them, a few seconds later. Admin-only, **no password**. **400** if the service has no ALSA output or the output cannot be resolved. For `mpd` with several outputs in its file, **400** too, with what to do in `detail`: when that file has none for this sound card, when mpd is stopped and the file is not one AG wrote, and when mpd runs but does not take the output. For `hqplayerd` running, **400** too, with what to do in `detail`: when another program holds that output or it is not there (nothing has changed then, and what plays goes on), and when HQPlayer has the output but does not answer or did not take its volume back (the output is then changed).

`POST /audio-stack/dop` body: `{ dop: bool }` → `{ service_id: "mpd", output, dop, restarted }`. Sets DoP on the output mpd plays on — for a DAC that decodes DoP but that Linux cannot send DSD to as it is: with it on, mpd tries DoP before native DSD. Only that output's `dop` line of mpd.conf is written (its old `dsd_usb` alias removed, the rest preserved), and mpd takes it without a restart, from the next time it opens the DAC; `restarted: true` when mpd refused that and was restarted to read its file instead. On a box where mpd turns DSD into PCM before its volume (`volume_on_dsd`), DoP on takes that out and DoP off may put it back: mpd is then restarted on its file (`restarted: true`), since it reads that format only when it starts — **500** when it does not restart. Admin-only, **no password**. **400** when mpd is not running, plays on several outputs at once or on none, reports no DoP setting for its output (not a sound card), or its file has no block of that output's name.

`POST /audio-stack/dsd-full-volume` body: `{ enabled: bool }` → `{ card_name, usb_id, dsd_full_volume }`. Sets, for the DAC of mpd's `output_in_use`, whether its own volume is brought to full while it receives DSD — as DSD or as DoP, from any player of the box — and given back when the DSD ends; never while the DSD reaches it converted to PCM. On (`true`) when nothing is set. Applies at once, a DSD track playing included, without a restart. Admin-only, **no password**. **400** when no output is known for mpd (`output_in_use` `null`), or `audio-topology.json` cannot be read (it is then left as it is).

`POST /audio-stack/library` body: `{ music_directory | library_usb_uuid + library_fstype }` → `{ service_id: "mpd", music_directory }`. Sets, **adds or removes** mpd's `music_directory` (mounting a USB drive by UUID if given) — outputs and bit-perfect flags preserved — restarts mpd, and **triggers an MPD database rescan** so the new library is indexed (the minimal config has `auto_update` off; the rescan runs in the background). Both directions are supported: attaching a library to a box that started without one, where there is no directive to rewrite, and **detaching** it again by sending no path — the directive is then removed rather than blanked, and no rescan is triggered since there is nothing to walk. The same path checks as `/provision` apply, with the same **400** and message. Admin-only, **no password**.

`GET /audio-stack/mounts` → `[{ slug, label, host, share, mountpoint, read_only, mounted, in_use }]`. Only the mounts **created from the UI** (recognised by their systemd-unit tag) — hand-made OS mounts are not listed (they already appear in `library_sources`). `mounted` is true only when the CIFS share is actually mounted (an armed idle automount — an `autofs` trap — reports **false**). `in_use` flags the share mpd's current `music_directory` lives on.

`POST /audio-stack/mounts` body: `{ label, host, share, username?, password?, read_only?, admin_password }` → the created mount (shape above, `mounted: true`). Installs a systemd `.mount`/`.automount` pair at `/mnt/<slug>` (slug derived from the label) and **actually mounts the share before answering** — the connectivity test, done as a non-blocking start + state poll (30 s budget) so a slow host can never leave an orphan mount behind a rollback. On failure everything is rolled back and the mount error is returned as **502**; validation errors are **400**; wrong `admin_password` is **401**. `username`/`password` are the **CIFS credentials** (both-or-neither; guest otherwise), stored only in a 0600 file — `admin_password` is always the AG admin's re-authentication, as on `/provision`. CIFS/SMB only (NFS is terminal-only by design). Creates are serialised server-side.

`DELETE /audio-stack/mounts/{slug}?force=` → **204**. Unmounts (verified) and removes the unit files, credentials and mountpoint. **404** for a slug AG does not manage — hand-made mounts are never touched. **409** when the share is mpd's current library or the unmount is busy (files open); retry with `?force=true` to lazy-unmount anyway — the UI drives this with an explicit confirm.

### Config Validation — `/config_validation/*`
Structural + semantic validation of the editable audio config files.

`/validate` needs **no licence**. `/validate-topology` **is** licence-gated (**403** on
Starter): it serves the Pipeline view.

| Method | Path | Description |
|---|---|---|
| POST | `/config_validation/validate` | Check `audio-config.json` with the rules the core loads it with |
| POST | `/config_validation/validate-topology` | Validate `audio-topology.json` data (structure errors + link/connector warnings) |

Both return `{ valid: bool, errors: [{ location, message, type }], warnings: [string], summary? }`.
For `validate`, the body is the file's content, read as the core reads the file: a body it
cannot read (`NaN`, `Infinity`, a lone surrogate) or that is not an object answers **200** with
`valid: false` and one `json_invalid` error. `errors` are what the core would refuse to load: a
missing or mistyped field, an unknown key (`appconfigfile`, `depends_on`, `topology_file`,
`added_by_upgrade` and `_comment` excepted), a profile naming a service the file does not declare,
a service twice in one list or both started and stopped by one profile, a `systemd_unit` that is
not a `.service`. `warnings` are the box's state — a service whose systemd unit is **not
installed** (its configuration file is then not looked for), an installed service whose
configuration file is missing — and a profile with nothing to start or stop.
For `validate-topology`, structural problems are blocking `errors`: an unknown device type, a
missing required field, a value of another type than the topology's model gives — anywhere in
the file, a device's services, connection, network interfaces and input ports and the pinned
`outputs` included (the core leaves such a value out when it reads the file, and draws the
rest). Numbers and yes/no are read leniently: `"1"` is the number 1, `"true"` a yes.
Broken references (`target_device_id`/`target_input_id`) and unmappable streamer connectors are
non-blocking `warnings` (the topology only feeds the signal-path view). The UI runs it before
saving from the topology editor — errors block the save, warnings ask for confirmation.

### Radio — `/radio/*`
| Method | Path | Description |
|---|---|---|
| GET | `/radio/search` | Search the Radio Browser catalogue |
| GET | `/radio/library` | Stations saved in My Live Radio |
| POST | `/radio/library` | Save a catalogue station |
| POST | `/radio/library/custom` | Save a hand-entered station |
| DELETE | `/radio/library/{station_uuid}` | Remove a saved station |
| PUT | `/radio/{station_uuid}` | Edit a saved station in place |
| GET | `/radio/favorites` | List favourites |
| POST | `/radio/favorites` | Add a favourite |
| DELETE | `/radio/favorites/{station_uuid}` | Remove a favourite |
| POST | `/radio/play` | Resolve a station URL and play it — body `{ station_uuid }` |

`GET /radio/search` takes `q`, `country_code`, `codec`, `tag` — at least one, or the page is
empty —, `limit` (1–200, default 50) and `offset`. `lossless_only=true` keeps the stations
that stream lossless: those the catalogue lists as FLAC or WAV, and those it lists as OGG,
UNKNOWN or with no codec whose own stream is read and turns out lossless. Such a search can
take up to about twelve seconds the first time; a station not read by then is left out, and
the same search asked again can return more. `total` is the number of stations in the page.
`hi_res_only` is the former name of `lossless_only` — deprecated, same filter.

A station — in `/radio/search`, and under `station` in `/radio/library` and `/radio/favorites`
— carries `verified_codec`, `verified_bits` and `verified_rate_hz`: the format read in its own
stream where the catalogue's `codec` cannot tell (it lists FLAC, Vorbis and Opus streams alike
as OGG). `verified_codec` is `FLAC`, `OGG` (Vorbis) or `OPUS`; `verified_bits` is given for a
lossless codec only. All three are `null` until the stream has been read — a list never starts
a reading, a lossless search and playing the station do. Show `verified_codec` in place of
`codec` when it is set; `codec` itself is never changed.

`POST /radio/play` follows the output selection like every other play path: same
destinations and same refusal statuses as `/library/queue` (see above). The stream is
badged `origin: "radio"`.

### Listening history — `/listening/*`
| Method | Path | Description |
|---|---|---|
| GET | `/listening/summary?period=` | What the box played over a period (Pro) — `period`: `7d`, `30d` (default), `12m`, `all`; any other value answers 422 |
| GET | `/listening/settings` | `{ recording, listens, since }` — whether the box records, the listens it counts (those in progress included), the local day it begins (`YYYY-MM-DD`, or null) |
| PUT | `/listening/settings` | Switch the recording — body `{ recording }`; answers the settings. Off, the listen in progress is dropped |
| DELETE | `/listening/history` | Erase the history — 204 |

The writes answer 403 to a guest account.

`GET /listening/summary` — the whole view in one answer. Days and months are the box's
local ones; a listen counts on the day it started, and in the hours it actually played. A
listen is at least 30 s actually played; a station is one listen however many songs it
announced. Roon and HQPlayer are not counted. Every figure counts the listens in progress
too, as they stand when the summary is read: read it again to see them move on.

| Field | Meaning |
|---|---|
| `period`, `unit` | The period asked; `unit` is `day` (`7d`, `30d`) or `month` (`12m`, `all`): what a `buckets` entry is |
| `recording` | Whether the box records |
| `since` | The local day the history begins (`YYYY-MM-DD`), or null while it is empty |
| `total_seconds`, `listens`, `albums`, `active_days` | Time listened, listens, distinct albums, days with at least one listen — over the period |
| `days` | Days the period spans, today included; for `all`, since `since` |
| `buckets[]` | `{ start, seconds }` — every day or month of the period, oldest first, empty ones included; `start` is its first day |
| `sources[]`, `outputs[]` | `{ label, seconds }`, largest first. `label` is the source's name as the player shows it (`Qobuz`, `Local Library`, a media server's name), or the output's (DAC, speaker); null when unknown |
| `quality[]` | `{ key, seconds }` — `dsd`, `hires` (above 16 bit or 48 kHz), `cd`, `lossy`, always in this order; then `unknown` when there is some |
| `genres[]` | `{ label, seconds, kind }`, largest first — `kind` `genre` (the first six), then `other` (the rest, added up) and `unknown`, whose `label` is null. `label` is a genre of the box's common list (`Soul & R&B`…) — or, for a file, its own word when no source uses it. A station, and anything played live, counts only under a genre of the list, else under `unknown` |
| `week_hours` | Seven arrays, Monday first, of 24 numbers — the local hours 0 to 23: seconds listened in that hour on average per week over the period, i.e. its time divided by how many times that weekday comes in the period (counted from `since` when the history began later). Pauses count in no hour. All zeros while nothing was recorded |
| `top_artists[]` | `{ artist, seconds, plays, cover_token }` — the five most listened, by time; for `all`, over the whole history. Broadcasts are not ranked. `cover_token` is the cover of the artist's most listened album over the whole history, whatever the period |
| `top_albums[]` | `{ album, artist, seconds, plays, cover_token }` — same. `cover_token` is the surest cover its listens gave — a picture where it is kept before a search by name — the latest among those |
| `top_tracks[]` | `{ title, artist, album, seconds, plays, cover_token }` — same; `cover_token` as for an album, else its album's |
| `recent[]` | The ten latest listens whatever the period: `{ started_at, seconds, title, artist, album, station, live, source, output, in_progress, cover_token }` — `started_at` in UTC; a broadcast has `live: true`, its `station` and no `title`. `in_progress: true` for a listen playing now, `seconds` being its time so far; those come first, then the others newest first. A listen paused, or whose source is gone a moment, is counted all the same, with `in_progress: false`. `cover_token` is its track's, as in `top_tracks[]`, else its album's; a broadcast's is the station's logo |

Every `cover_token` above is for `GET /audio_pipeline/cover?token=…`, and is null when none is known — a listen recorded before 0.9.77 has none until the same track or album is heard again.

### Audio software packages — `/packages/*`
| Method | Path | Description |
|---|---|---|
| GET | `/packages/` | List managed packages |
| GET | `/packages/{package_id}` | Package details |
| GET | `/packages/{package_id}/logs` | Buffered log of the current/last operation |
| GET | `/packages/{package_id}/versions` | The major lines this package offers, when it lets you choose |
| GET | `/packages/{package_id}/notices` | What the package asks to be read before installing — the vendor's licence |
| POST | `/packages/{package_id}/install` | Install — `?version=` to pick a line, `?accept_notices=true` once its terms are accepted, body `{ web_password }` for a package with a web interface |
| POST | `/packages/{package_id}/web_password` | Set the web interface password of an installed package that has none — body `{ web_password }` |
| POST | `/packages/{package_id}/uninstall` | Uninstall — `?purge=true` to delete its settings too |
| POST | `/packages/{package_id}/update` | Update one package |
| POST | `/packages/update_all` | Update every managed package |
| POST | `/packages/config/refresh` | Regenerate the packages config from the registry |

**`status`** — `not_installed`, `installing`, `installed`, `updating`, `uninstalling`, or
**`error`** while the last operation on the package failed: until the next one starts, or
until the version on the box changes (the package was dealt with outside
Audiogravi<sup>ty</sup>). `installed_version` stays the real one, so with `error` a version
means the previous one stayed (a failed update or uninstall), and none that nothing is
installed (a failed install). The `package_state` SSE event carries the same.

`available_version` comes from apt for packages that live in a repository, and **from the source itself** for those that do not — a downloaded `.deb` (HQPlayer NAA) is read from the vendor's own listing, and an AG-hosted bundle from the checksum manifest published beside it. Asking apt about those returns the version already installed, so a comparison against it always said "up to date". It stays `null` for a vendor that publishes no version at all (Roon): there, `installer_type` is `script` and updating means reinstalling the current build rather than comparing.

A few packages are **held to a major line**, because their major has to match something else on the system: HQPlayer NAA 6 does not work with HQPlayer 5. The line comes from the paired component when it can be reached — the NAA follows the HQPlayer it serves — and otherwise from the version already installed. A machine with nothing installed and nothing paired is offered the highest version published. `available_version` is therefore machine-specific for those packages, and equal to `installed_version` when their line holds no newer build. Every other package is offered the highest version published, as before.

Because the line can come from elsewhere, the version offered may be **older** than the one installed: that is how a machine that drifted onto the wrong line is brought back. **`available_is_older`** says so — true when the offered version is the older of the two, null when either is missing or cannot be ordered. Clients must not work the direction out by comparing the two strings: ordering Debian versions is not a string comparison, and a display that assumed it called a downgrade an update.

`GET /packages/` and `GET /packages/{package_id}` also return **`availability`** and **`availability_reason`**. `availability` is one of `available`, `unsupported` (the source genuinely publishes nothing for this box — permanent), `unknown` (the source could not be reached and has given no answer for this box in the last five days — worth retrying; until then its last answer stands, so `available` and `unsupported` can be up to five days old) or `blocked` (another installed package forbids it, e.g. Roon Server next to Roon Bridge). `availability_reason` is a short sentence for display, `null` when nothing is wrong. `is_supported` keeps its meaning — can this box install it — and is now derived from the same facts; the two extra fields exist because a greyed-out button needs to say **why**, and because "no build for your machine" and "we could not ask" are not the same answer. A **vendor verdict outranks a local one**: a package with no build for this architecture reports `unsupported` even when a conflicting package is also installed, since removing the other one would not make it installable. Package ids are `airplay`, `mpd`, `naa`, `hqplayerd`, `upmpdcli`, `roon` and `roonserver`. `naa` is the Signalyst Network Audio Adaptor (`networkaudiod`), the local daemon — **it was called `hqplayer` until 0.9.59**, which collided with `/hqplayer/*`, the remote player. The two are different machines. A **`required`** flag marks a package the box cannot work without: `POST /packages/{id}/uninstall` refuses it, and the interface offers no button for it. Only `mpd` sets it today — the local library, the queue, internet radio and all three streaming services play through MPD, so a box that lost it would keep an interface and lose the product. Stopping the service is still allowed, and is the way to run a box purely as a Roon endpoint or an HQPlayer NAA.

**`trial_notice`** is one sentence, in the vendor's own terms, naming what they limit until a licence key is entered — `null` for a package with no such limit. It is declared by the package, so a client shows it without knowing which package it is: before the install, and on the card afterwards. It exists because the core can **read** such a limit nowhere: HQPlayer Embedded without a licence stops taking commands 30 minutes after **the service starts** — not after the first note — while it keeps running and holds the DAC, and it writes nothing about that in any log, so `/hqplayer/status` reports it unavailable with no reason to give. Measured twice (2026-09-22), the second run playing nothing at all: last command accepted at 31.85 min of service uptime, refused at 32.19 min. Inferring the state from its signature is possible and tracked, not done.

A few more fields describe what happens around an install: **`web_credentials`** — `{ username, port, already_set }` for a package whose web interface needs a password (HQPlayer Embedded), `null` for the others; **`keeps_settings_on_uninstall`** — a plain uninstall keeps its settings, so deleting them too (`?purge=true`) is a choice to offer (true for the apt packages, false for a vendor script whose uninstall already deletes them); **`service_unit`** — the systemd unit of the package's service (`shairport-sync.service` for `airplay`), the name `POST /services/{service_name}/restart` takes — not `service_id`, which differs from it for `airplay`, `naa` and `roon` — and `null` for a package with no service; **`restart_needed`** — that service still runs what an install or update replaced — the program, or settings the core wrote — because it could not be restarted. After an install or update the core leaves the service as it stood: one that ran runs again, restarted on what was installed; one that was stopped, or disabled, stays so — what was asked of it through `/services` during the operation, a profile included, prevails. It is the one case where a client should offer to restart the service, by `service_unit`. The core asks systemd each time it describes the package, so the flag clears once the service restarted — whatever restarted it — or stopped, and every client reads the same; it is kept in the core's memory, so a core restart clears it too.

`GET /packages/{package_id}/versions` → `{ package_id, offers_choice, versions: [{ major, version, missing }], unavailable: [{ major, version, missing }] }`, newest line first and only the newest build of each. `offers_choice` mirrors **`offers_version_choice`** on the package itself, and is false for everything but HQPlayer Embedded, where the operator picks the line their licence covers. Each line's dependencies are checked with apt: a line this machine **cannot install** goes to `unavailable`, with `missing` naming what nothing provides — HQPlayer Embedded 5.17.2-48 needs `libgmpris` on Debian 13. `versions` holds the lines that can install, and also any whose dependencies could not be checked: "could not check" is not "cannot install", and the install checks again. A package that offers no choice answers with empty lists — asking is not an error. An empty `versions` **while `offers_choice` is true** means the vendor could not be reached. **403 for a guest.**

`GET /packages/{package_id}/notices?version=<v>` → `{ package_id, version, readable, notices: [{ title, body }] }`. The debconf notes the package would display while installing — screens Audiogravity never shows, because it installs with the noninteractive frontend. **Both Signalyst packages put their end-user licence agreement in one**, so it has to be shown before the install rather than skipped. Read from the package file itself, so it is always the vendor's current text; `version` reads the notes of the exact build about to be installed — **400** when that package offers no choice, or the vendor does not publish that version. **`readable: false`** means the package could not be read (vendor out of reach, a proxy dropping the Range header): `notices` is then empty for that reason and must **not** be taken for "nothing to accept". **403 for a guest.**

`POST /packages/{package_id}/install?version=<v>&accept_notices=true` installs that exact version. `version` is **refused** (`success: false`) for a package whose `offers_version_choice` is false, rather than ignored, and refused again if the vendor no longer publishes it — the version is matched against the listing at install time, not against the list shown earlier. Omit it to get what the package's own rule picks. **`accept_notices`** is required whenever the package shows terms (see `/notices`), and when they could not be read: without it the install is refused before anything happens. The core holds this, not the interface — the route answers anyone who calls it. Before downloading, the core also checks the package's dependencies with apt and the room it needs (root's free space, since dpkg runs as root, plus the download when it lands on the same disk); a package that fails either is refused with the reason in `message` and nothing changes on the box. The install is reported successful only once dpkg confirms the package is installed.

A package with **`web_credentials`** (HQPlayer Embedded) needs the password of its own web interface, sent in the **JSON body** as `{ "web_password": "…" }` — never in the query string, which ends up in access logs. It is required while `web_credentials.already_set` is false, and **refused** when it is true: existing credentials are never overwritten. A password for a package that has no `web_credentials` is refused too. Rules: 8 to 64 printable ASCII characters, no space, no leading `-`. The core sets it with the vendor's own tool right after the install, then restarts the service once so it reads it.

**Action results** — `install`, `update`, `uninstall`, `update_all` and `web_password` answer `PackageActionResult` `{ success, package_id, action, message, output, warning, restart_needed }`. **`success: true, warning: true`** means the package **is** installed or updated but a step after it was not done — its web password, its log space, its restart, putting its service back as it stood, or reading whether that service still runs the previous version — or apt removed other packages on the way (named in `message`); `message` says what is left to do. Show it as a warning: "failed" would deny the part that was done. **`restart_needed: true`** means the operation left the package's service running what it replaced — the program, or settings the core wrote — as its restart failed; the package's own `restart_needed` then says it for as long as it holds. An update that changed no version restarts nothing and leaves it `false`. `install`, `update` and `uninstall` are **refused** (`success: false`, reason in `message`, nothing changed) while the core is stopping or updating itself and, for a package installed through apt, while another installation is running on the box or an earlier one left the package manager interrupted — `message` then gives the command that repairs it.

`POST /packages/{package_id}/web_password` body `{ web_password }` sets the password on an **installed** package whose `web_credentials.already_set` is false — for when the install could not set it, or the package was installed another way — then restarts its service so it uses it. Same rules as at install. **Refused** (`success: false`, reason in `message`, nothing changed) for a package without `web_credentials`, one not installed, one whose credentials already exist (they are changed from the package's own web interface), or an unusable password. The password never appears in `message`, `output` or the operation log. **403 for a guest.**

`POST /packages/{package_id}/uninstall?purge=true` also deletes the package's configuration and data — for HQPlayer, every filter and modulator choice. Off by default, and deliberately a separate request: a plain uninstall is reversible, a purge is not.

**Simulation** — `install`, `update`, `uninstall` and `update_all` take **`?dry_run=true`**: the operation walks its steps and changes nothing on the box. No command runs: `success` says the steps went through — the URLs it would download from answer — not that the real operation will, since no dependency is resolved. `message` says it was a simulation and, for a purge, what it would have deleted; the operation log ends on that same sentence. The package keeps the status it had — the `package_state` events go to the in-progress status and back — and `restart_needed` is never set: nothing was installed, so nothing needs a restart.

`GET /packages/{package_id}/logs?after_seq=<n>` → `{ package_id, status, entries: [{ timestamp, level, message, seq }], last_seq }`. Log lines are pushed live as `package_log` SSE events; this route exists so a client that **missed** some — a reconnect, a backgrounded tab, a slow consumer — can recover them instead of staying stuck on the last line it received. `seq` is monotonic **per package and never restarts**, including across operations, so a client holding a stale cursor is never wrongly told it is up to date; pass the highest `seq` held as `after_seq` to fetch only what is missing. `last_seq` is the highest value held server-side, which tells a caught-up client where it stands even when `entries` comes back empty. The buffer holds the **last 500 lines** and is cleared when a new operation starts on that package — so do not call this before the operation has been POSTed, or the previous operation's log is returned. **404** on an unknown package id. `level` is one of `debug`, `info`, `success`, `warning`, `error`; output relayed from apt, dpkg or a vendor's own installer is always `info` (its wording is third-party and says nothing about severity — the verdict is the operation's own result line).

### License — `/license/*`
| Method | Path | Description |
|---|---|---|
| GET | `/license/status` | Current licence state — for a trial, `days_remaining` and `trial_days_total` (built-in floor, or a longer licence-server-signed override); for a licence carrying an end date, `expires_at` (detailed below) |
| GET | `/license/online-status` | Cached remote verification (detailed below) |
| GET | `/license/public-config` | Public config served by the licence server |
| POST | `/license/check` | Validate a key without applying it |
| POST | `/license/activate` | Self-service activation |
| POST | `/license/restore` | Bring back the licence bound to this box, without its key or its file (detailed below) |
| POST | `/license/upload` | Upload a licence file |
| DELETE | `/license/license` | Remove the installed licence; **admin-only** (detailed below) |

**`GET /license/status`** — `status` is one of `trial`, `lifetime`, `starter`, `expired`,
`version_expired`, `tampered`, `no_license`.

**`pro`** (boolean) — whether this box has the Pro edition open: `true` on `lifetime` and
`trial`, `false` on every other status. Read it rather than deriving it from `status`: it is
the rule every Pro route applies. A licence with no end date is not checked against the
clock; a trial or a licence with an end date is, and a clock the box cannot trust answers
`tampered`. What a box without Pro is refused: [Editions](#editions--what-a-box-without-pro-is-refused).

Two of them are easy to confuse and mean different things:

- **`expired`** — a licence that carried an end date and reached it. The customer paid; his
  term is over. The box keeps Starter, exactly like an expired trial.
- **`version_expired`** — a licence still valid in time, bought for an earlier major version.

**`expires_at`** (ISO date, inclusive) is present whenever a licence carries an end date —
both while it is still running and after it has ended. It is `null` on a perpetual licence,
which is the only kind that has no end.

The comparison is made in **UTC on both ends**, so a box and the licence server lapse a
licence at the same instant whatever timezone the box sits in. An `expires_at` present on a
licence is enforced **whatever its `plan` says**.

A licence still within its term keeps `status: "lifetime"` — the tier and the unlocked
features are unchanged, and `expires_at` travels with it. `version_expired` carries the same details as any other
licensed state (`expires_at`, `order_id`, `plan`), since a licence can be both version-locked
and time-limited.

**`plan`** is `"lifetime"` or `"term"` — it is **not** the raw `type` from the .lic file. The
licence server stamps `"trial"` on every document that carries an end date, including one
sold for a year, so relaying it unchanged showed a paying customer `Plan: trial`.

**`GET /license/online-status`** returns the cached result of the last remote
verification — refreshed every 24 h, and as soon as a licence is activated, restored or
uploaded. Once the licence is removed, it answers `status: "no_license"` at once.


```json
{
  "checked": true,
  "valid": true,
  "status": "valid",
  "order_id": "AG-XXXX-XXXX-XXXX-XXXX",
  "type": "lifetime",
  "expires_at": null,
  "issued": "2026-01-01T00:00:00Z",
  "checked_at": "2026-06-23T08:00:00Z",
  "announcements": [
    {
      "id": "uuid",
      "type": "version | promo | alert | info",
      "title": "Short display title",
      "body": "Optional longer description (nullable)",
      "url": "Optional call-to-action URL (nullable)"
    }
  ],
  "update": {
    "available": false,
    "latest": null,
    "mandatory": false,
    "notes_url": null
  }
}
```

`announcements` — broadcast messages from the license server, delivered via the
24 h check-in. Displayed in the AG Admin tab as dismissable banners
(`ag-announcement-banner`). Empty array when no active announcements exist or
when the license server is unconfigured. Delivery is **license-independent**: a
trial or expired box receives them too (they ride the public config channel, not
only a valid verification).

`update` — availability of a newer AG release, computed by the license server
(newer than this backend's version and within the box's major). When
an update applies: `{ "available": true, "latest": "0.9.11", "mandatory": false,
"notes_url": "…" }`. Defaults to `{ "available": false }` when up to date or the
license server is unconfigured/unreachable. **License-independent** like
`announcements`: a trial or expired box is notified too, bounded to its own major
(a cross-major jump stays a paid upgrade, never an auto-update). The backend only
surfaces this — it performs no version comparison and downloads nothing on its own.

**`POST /license/upload`** — multipart field `file`, a `.lic` of 8 KiB at most. Answers the
same body as `GET /license/status`.

- **400** `Invalid license file format.` — the file is not a JSON object (not JSON, not
  text, or a JSON string, number or list).
- **422** — refused, `detail` naming why: an ended term (with its date), another device, a
  signature that does not verify, a missing or unreadable end date.
- A box can have more than one Device ID, and takes the one its licence carries: `device_id` in
  the answer — and in every `/license/status` after it — can differ from the one before the
  upload.
- `/license/online-status` is checked again before the answer, for 5 s at most; past that it
  keeps its last result until the daily check.

**`POST /license/restore`** — no body. Asks the licence server for the licence bound to this
box and installs it as `POST /license/upload` does: same answer, same refusals, and
`device_id` can differ from the one before.

- **404** — no licence is bound to this box: none ever was, or support moved it to another
  machine or revoked it.
- **403** — the one bound to it has ended; `detail` gives the date.

**`DELETE /license/license`** — body `{ password }`, the signed-in admin's. The box goes back
to its trial if that is still running, to Starter otherwise; answers the same body as
`GET /license/status`. The key stays bound to this box: `POST /license/restore`, or
`POST /license/activate` with the key, brings the licence back, and only support moves a
licence to another machine. **401** on a wrong password, **404** when no licence is installed.

`/license/check`, `/license/activate` and `/license/restore` need the licence server. They
answer **429** when it has had too many requests from this address — wait a minute —, **502**
or **503** when it fails or does not answer, **503** when none is configured. As with its
refusals, `detail` says so in words meant for the person at the screen.


### Editions — what a box without Pro is refused

Starter plays the music on the box and the internet radio, through the box's DAC or a
network speaker, with the queue, the players and the sleep timer. Pro adds the streaming
services (Qobuz, Tidal, HIGHRESAUDIO), the UPnP media servers, Roon, HQPlayer — as the
output and its settings, the box's own HQPlayer Embedded and the NAA included — the
Pipeline, systemd tuning and Performance.

The core publishes the rule; a client reads it and keeps no list of its own:

| Field | Where | Meaning |
|---|---|---|
| `pro` | `GET /license/status` | This box has Pro |
| `pro` | each `sources[]` entry, and `PlayerState` | Browsing, queueing from or controlling this source is Pro (Roon, HQPlayer, a streaming service, a media server). On the state it reads the device the commands reach (`control_id`, else `source_id`) |
| `pro` | each `GET /audio_app_config/services` entry | This service's settings are Pro (`hqplayerd`, `naa`) |
| `pro` | each `GET /library/queue` item, and `PlayerState.queue_next` | A track of a streaming service: a box without Pro refuses it, and the player skips it |

On a box without Pro the core answers **403** — `detail`: `Full license required. …`, or
`This license ended on … Renew it to use this feature.` — to:

- every route of `/hqplayer/*` and `/performance/*`; `/audio_pipeline/*` but `cover` and
  `library-cover`; `/services/{name}/properties*`; `/listening/summary`; `/player/levels`;
  `/library/{roon,qobuz,tidal,highresaudio,upnp}-*`, and `POST /{qobuz,tidal,highresaudio}/connection`
  (with `/tidal/connection/submit` and `/qobuz/oauth/callback`);
- the `/library/*` routes given a Pro `source_id` (albums, search, queue, favourites,
  playlists), `/audio_pipeline/album-tracks` and `/audio_pipeline/control` for a Pro source,
  and `/player/source` for one. A source id is read with or without its `src_` prefix;
- `/player/control` when the command reaches Roon or HQPlayer;
- an address of a streaming service's track handed over as one — `/library/queue` (a "file"
  for the box's own queue), `/radio/play` (a station saved with it);
- `/steering/switch-output` for `hqplayer`, `hqplayerd`, `naa`, `roonbridge` and `roon`;
  `/audio_app_config/{hqplayerd,naa}/*` and `/audio-stack/output` for `hqplayerd`;
- the relays `/{qobuz,tidal,highresaudio}/stream/{id}` and `/library/remote-flac/*`: a player
  or a speaker fetching one gets the 403 — tracks queued while the box had Pro included. The
  box's MPD skips such a track and reports `Failed to decode "…/qobuz/stream/…"; got HTTP status 403`
  in the local output's `error`.

Starting and stopping a service (`/services/{name}/start|stop|…`) stays open on every
edition. `GET`/`DELETE /{qobuz,tidal,highresaudio}/connection` too: what an account is, and
forgetting it. And the listening history's switch and erase — `GET`/`PUT /listening/settings`,
`DELETE /listening/history`: the box records on every edition.

While a box without Pro runs its own HQPlayer (HQPlayer Embedded, holding the DAC), a play
on the box's own player is refused with what to do — **403** on `/library/queue`,
`/radio/play` and a `play` on `/player/control`: `HQPlayer Embedded runs on this box and holds
its DAC, and HQPlayer is part of the Pro edition. Stop HQPlayer Embedded from Services to play
here, or activate a license.` Nothing is ever sent to HQPlayer.

A `play` on `/player/control` that nothing in its queue can answer on a box without Pro is
refused **403**: the box's own queue holding only streaming tracks, or the network speaker's
holding only streaming tracks from the one it is on — `Only streaming tracks are left in the
queue, and streaming services are part of the Pro edition. Add music from the box or a station,
or activate a license.` A queue holding anything else is played: the streaming tracks are skipped.
Both refusals name the license, as the ones above do: their words are meant for the listener.

### Output steering — `/steering/*`
| Method | Path | Description |
|---|---|---|
| GET | `/steering/status` | Which service drives which ALSA device — for MPD on several outputs, the one it has enabled or, when it does not answer, the one it starts on, not the first of its configuration. `current_devices` gives each as the output lists give it, `hw:CARD=<id>,DEV=<n>`: equal to the `system_device_id` of the output it plays on. It also holds `hqplayer` — HQPlayer as the output —, the device of `hqplayerd`, only while HQPlayer plays through the box's own HQPlayer (as `POST /steering/switch-output` resolves `hqplayer`); absent while it streams to the NAA, whose output is the `current_device` of `networkaudiod` in `GET /audio_pipeline/current`. Each output of `available_outputs` is one a service can be switched to: its `system_device_id` is `hw:CARD=<id>,DEV=<n>`, and its `target_device_label` the label the topology gives the device the output feeds (`"Heed Abacus"`), `""` when it feeds none or that device has no label. `steerability` is `true` for each service whose output can be changed, among those the box declares: `mpd`, `airplay`, `hqplayerd`, `upmpdcli` — whose output is MPD's, and whose current device is MPD's — and `roonbridge`; never `naa` |
| POST | `/steering/switch-output` | Point a service at another output. For `mpd`, once the switch is applied, the network speaker selected as the output, if any, is deselected: the music plays on the box again; a switch refused or failed leaves it selected. What that speaker plays moves to the box first: from the track playing, at its place, paused if it was — taken up in the box's queue when the queue holds that track, what it lacks added after what they share. Refused by the box's player, the switch answers `success: false`, `error` *The music could not move there: …* with the reason, and the speaker stays selected and plays on. The answer carries `left_behind`, as the selection of a speaker does ([UPnP Renderer](#upnp-renderer--upnp-renderer)). `upmpdcli` moves MPD. MPD starts on the output chosen from then on: in a file AG wrote, the `enabled` lines follow the output in use, whoever changed it — AG or another MPD client —, and nothing else in it changes; an MPD found with no output on is given the one its file starts on. A service that is stopped stays stopped, and starts on the output chosen — but an MPD with a single output in its file, which is started when a network speaker is selected: the music comes back to it. What keeps MPD from the output — the cases of `POST /audio-stack/output` — answers `success: false`, with what to do in `error`. `hqplayer` — HQPlayer as the output — moves `hqplayerd` while the box's own HQPlayer runs, else it is the NAA's (`naa`), which answers **400** *The NAA's output is chosen in the HQPlayer that streams to it, not on this box*. `hqplayerd` is changed as by `POST /audio-stack/output`: it keeps its volume and its filters, and the same refusals answer **400**. HQPlayer's and Roon's (`roonbridge`) are Pro: **403** without it ([Editions](#editions--what-a-box-without-pro-is-refused)) |

### Service config editor — `/audio_app_config/*`
Editing a service's own configuration file needs **no licence** — except HQPlayer Embedded's
(`hqplayerd`) and the NAA's (`naa`), which are Pro: their entry carries `pro: true`, and their
routes answer **403** on a box without Pro ([Editions](#editions--what-a-box-without-pro-is-refused)).

The editable set and each file's location come from the core's service registry, **not**
from `audio-config.json`: its `appconfigfile` field is ignored. A path can only name one
directory, and the same file lives in `/etc` on a distro package and `/usr/local/etc` on a
source build — so whichever value shipped was wrong on the other platform. The core resolves
across both layouts instead. A service the core does not know has no editable config.

| Method | Path | Description |
|---|---|---|
| GET | `/audio_app_config/services` | Services whose config file is editable (from the core registry). `audio_output` is the device each one plays on — for MPD on several outputs, the one it has enabled or, when it does not answer, the one it starts on; `pro` whether its settings are Pro |
| GET | `/audio_app_config/{service_id}/config` | Read the config file (`?type=raw` for the file itself) |
| POST | `/audio_app_config/{service_id}/config` | Write it back; optionally restart the service |
| GET | `/audio_app_config/{service_id}/backups` | List the timestamped copies kept before each save |
| POST | `/audio_app_config/{service_id}/backups/{filename}/restore` | Restore one of them; optionally restart the service |

`service_id` is the key the box uses in `audio-config.json`: `mpd`, `airplay`, `naa`,
`upmpdcli`, and `hqplayerd` (HQPlayer Embedded) on a box that declares it. The adaptor is `naa` — **it was `hqplayer` until 0.9.59**, and the same ids are
what `/audio-stack/status`, `/audio-stack/output` and the `service-metrics` SSE events carry.

Every save takes a timestamped backup first; the two `backups` routes list and replay
them. Both write routes answer `restart_status`: `success`, `failed`, `not_requested`, or
**`not_running`** for `hqplayerd`, which is restarted only when it runs — it takes the DAC
as soon as it starts, so a save never starts it; the new file is read at its next start
(`restarted` is then false). Restarted by either route, it comes back at the volume it had,
or at that of the new file when it is lower; its other settings are those of the file. The
answer waits for it, and is a success even when HQPlayer does not answer afterwards. `mpd`
restarted by either route plays on the output its new file starts on: it is moved there first,
since it would otherwise keep that output off.

`hqplayerd`'s file is the vendor's XML, with commented examples in it: it is read in both
views, but written **as text only** — a structured save (`data`) is refused with **400**,
since it would rewrite the whole file and drop the comments. Its structured schema is empty.
It is written as the account that owns it (`hqplayer`), next to itself then renamed over
it, so HQPlayer can still save its own settings there.

Three contract details of the structured form (`?type=structured` / POST with `data`):
values of schema-declared **boolean** fields arrive as JSON booleans (not the file's
`0`/`1` strings) and are written back as the format's own spelling; a structured save
**preserves the `# Managed by AudioGravity` marker** when the file carried it (never adds
it — raw saves are untouched, the user controls the full text there); and upmpdcli's single
**Friendly Name** field maps to `avfriendlyname` (the name UPnP/AV control points display),
with `friendlyname` — the OpenHome renderer's name — derived server-side as `<name>-OH`.
Dissociating the two keys remains possible in raw mode only.

Each item of `GET /audio_app_config/services` carries three fields describing the state of
the software and of its file. All three default to the optimistic value, so a box that
cannot answer is never reported as missing something it has.

| Field | Meaning |
|---|---|
| `is_installed` | Whether systemd knows the service's unit (`LoadState != not-found`), read over D-Bus. `true` when it could not be determined — including when the box has no D-Bus. Same authority as the Services and Profiles tabs. |
| `state` | systemd `ActiveState` (`active`, `inactive`, `failed`…), `null` when unknown. Read here rather than from `GET /services/`, whose listing omits units that are loaded yet idle — `upmpdcli` among them — which left their tile with no status at all. |
| `file_exists` | Whether the configuration file is on disk. Distinct from `file_mtime`, which is also `null` when the file cannot be stat'ed: such a file is still served by `GET /{service_id}/config`, so it must not be reported as absent. |

The three are independent, and the UI acts on them separately: a package can be gone with
its configuration file left behind (`apt remove` without `--purge`), and an installed
service can have no file yet — writing one creates it.

### Other
| Method | Path | Description |
|---|---|---|
| GET | `/` | Root — service identity, and the `endpoints` map of what this core serves. `endpoints.docs` is present only when the interactive reference is switched on, which is how the interface decides whether to offer it |
| GET | `/health` | Backend health check |
| GET | `/status` | Backend status |
| GET | `/stats/tabs` | Per-tab counters, keyed by tab id: `profiles`, `services` and `audio-software`, each `{num, den}`. `profiles` and `services` leave out what cannot run on the box (`runs_here`, `services_not_here`), which has no tile. A tab whose source is unavailable carries no key at all — read every key as optional. No `admin` key: the connected-users counter it fed is gone from the sidebar |
| GET | `/sse/dashboard` | SSE stream the UI opens — every real-time update |


### Routes absent from `/docs`

Six real routes are deliberately kept out of the OpenAPI schema — a different thing from
the schema being unmounted altogether, which is what `API_DOCS_ENABLED=false` does. They are not for the
UI — they are called by a renderer or by the browser's `<img>`/`<audio>` tag — but they
exist, so hunting for them in Swagger is a dead end.

| Method | Path | Called by |
|---|---|---|
| GET | `/library/stream/{path}?sig=` | A network renderer fetching a local file (HMAC-signed, Range) |
| GET | `/audio_pipeline/library-cover/{path}?sig=` | A renderer fetching the cover of that file |
| GET | `/library/signed/{sig}/{path}` | HQPlayer fetching a local file (HMAC-signed, the extension last) |
| GET | `/library/flac/{sig}/{path}.flac` | HQPlayer fetching a local file AG converts to FLAC for it |
| GET | `/library/remote-flac/{sig}/{res}.flac` | HQPlayer fetching a media server's track AG converts to FLAC for it |
| POST | `/upnp-renderer/{udn}/notify` | The renderer's own GENA callback |

What HQPlayer is sent without a size does not come from the API: the box's relay serves it on a
port of its own — `HQPLAYER_RELAY_PORT` in the core's `.env`, 8010 by default — in HTTP/1.0, the
end of the body being the end of the connection. GET and HEAD, on four paths:

| Path, on the relay's port | What it serves |
|---|---|
| `/radio/relay/{sig}/{uuid}/stream.{mp3,flac}` | A station, as it is sent (HMAC-signed) |
| `/radio/relay/{sig}/{uuid}.flac` | A station converted to FLAC (HMAC-signed) |
| `/library/signed/{sig}/{path}.mp3` | An MP3 of the library: the API's path, on this port |
| `/tidal/stream/{track_id}` | A Tidal track while the box prepares it: the API's path, on this port, with the same **403** without Pro |

---

## SSE events

Every SSE stream stays open while its client listens. After `SSE_KEEPALIVE_INTERVAL` seconds
without an event (30 by default), `/sse/dashboard` and `/player/state` write a `: ping` comment
line; `/player/levels` writes one every 15 s. An SSE client ignores comment lines.

The SSE stream at `/sse/dashboard` emits JSON events. Key event types:

| Event type | Payload |
|---|---|
| `audio_pipeline` | Full pipeline topology update — same node shape as `GET /audio_pipeline/current`, `unmatched_outputs` included. Published when the pipeline changes and right after a command or an output switch, changed or not; a client joining the stream receives the last one published as its first event. A track that plays on is no change: its position and the bitrate a lossless file is read at move without a new event, and so do the signal and the rate of a Wi-Fi link, until the signal is 6 dB or more from the last one published; an event carries them all as they were when it was computed. `timestamp` is when it was computed, in universal time with its offset — `…Z` from `GET /audio_pipeline/current`, `…+00:00` on the stream: order two pipelines by the instant it names, never by its text |
| `services_metrics` | CPU/memory/IO per service. Five figures can be `null` — **absent, not zero** — for a **running** service whose counter is off: `memory_mb` when the kernel exposes no memory cgroup controller (the event's `memory_accounting` flag says which case the box is in), and `io_read_rate` / `io_write_rate` / `network_rx_rate` / `network_tx_rate` until *IO Accounting* / *IP Accounting* are enabled on the unit. `cpu_percent` and `tasks` are always measured. A **stopped** unit reports `0` for all of them — that silence is real. |
| `profile_metrics` | Profile activation result |
| `sysinfo` | CPU, memory, disk, network. **`cpu_throttled`**: one flag per entry of `cpu_per_core`, true when that CPU was slowed down since the previous event — for heat (Intel's throttle counters), or on a Raspberry Pi for an under-powered supply, which marks every core. `null` when the box measures neither, or on a Pi while its supply is fine: not measured, never "not throttled" |
| `renderer_status` | UPnP renderer connection state — see below |
| `cast_renderer_status` | Google Cast speaker state — the same payload as `renderer_status` (`renderer_udn` holding the Cast id), plus `renderer_host`. A deselected speaker publishes one with `renderer_udn: null` |
| `airplay_renderer_status` | AirPlay speaker state — the same payload as `cast_renderer_status`, `renderer_udn` holding the AirPlay id |
| `roon_zones` | `{ zones }`, Roon's zones as `GET /library/roon-zones` lists them. Published when a zone starts, loads, pauses or stops, comes, goes or changes its name, and when Roon is lost — empty then; not on a box without Pro. A client joining the stream receives the last one published |
| `usb_drive` | A USB drive plugged into the box or pulled out, as a message ready to show: `event` (`added` or `removed`), `level` (`success`, `info`, `warning` or `error`), `title`, `message`, `url` (the page a tapped notification opens) and `drive` (the drive's name). The same words go out as a push notification |
| `hqplayer_queue` | The tracks missing from the list sent to HQPlayer, once everything is sent — those it could not open, those that were not sent and why —, as a message ready to show: `id`, `level` (`warning`), `title`, `message`. The tracks have left the queue: read it again if it is on screen. A client joining the stream receives the last one published, for as long as that list is the one HQPlayer holds: show each `id`, a string, once |

---

**`renderer_status`** carries `connected`, `reachable`, `bypassed`, `renderer_name`,
`renderer_udn`, plus `transport_state`, `title`, `artist`, `position`, `volume`,
`queue_position`, `queue_total` and `queue_next_*`. **Use it — and `cast_renderer_status`
for a Cast speaker, `airplay_renderer_status` for an AirPlay one — for the connection cards
only**: the player reads the renderer's transport state and upcoming track from
`PlayerState.outputs[]` and `queue_next`, which are the single source of truth.

---

*For the complete schema of each request/response, run a local backend with
`API_DOCS_ENABLED=true` (the default in `.env.dev`) and open `/docs` (Swagger UI) or
`/redoc`.*
