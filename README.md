# Grok List

Greenie's clip saver for her Grok bots. Viewer: https://orthoalien.github.io/grok-list/

No data and no keys live in this repo. Clips are stored in Cloudflare D1 behind the `grok-list` Worker.

## API (for bots)
Base: `https://grok-list.jgreenberg21.workers.dev` — every `/api/*` call needs header `X-Key: <key>` (key is kept in the bot store, never in this repo).

- `GET /api/items` — all non-archived clips (filters: `status`, `tag`, `since`=ISO updated_at, `q`, `include_archived=1`)
- `GET /api/items/{id}`
- `POST /api/items` — `{text, title, url, device, tags, status, note}` (alias `/api/note`)
- `PATCH /api/items/{id}` — `{status, tags, note, text, title, pos, by}`

Statuses: Inbox, Doing, Done, Archived. There is no delete; archive instead.
