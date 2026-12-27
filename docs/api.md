# The API of a scoring service

What `url` in `createScores` talks to. `@scorecade/service` answers these requests, and so can a server of your own.

Everything is under the address in `url`, which may have a path: with `https://my-site.com/scores` the first request below goes to `https://my-site.com/scores/v1/runs`. Bodies and answers are JSON. A body is at most 2,048 bytes and has only the fields shown.

## Who is asking

- **The page.** Browsers send the page's address as `Origin`. The service answers only pages it knows, with `Access-Control-Allow-Origin` set to that address, and `OPTIONS` requests before a write. The library never sends cookies and doesn't follow redirects.
- **The player.** `Authorization: Player <key>`, with 32 characters from 0-9 and a-f that their browser made up. Whoever has the key is the player, so it never goes in an address, and a service keeps only a hash of it.

## A run

A ticket proves when a run began. Ask for one when play begins:

```http
POST /v1/runs
{ "game": "ann-space-race" }
```

```json
{ "ticket": "eyJ2IjoxLCJpZCI6Ij…" }
```

The status is 201. A ticket is any text of your choice. The library keeps it with the run and sends it back.

## A name

Players need a name before their first score is saved. This also renames them.

```http
PUT /v1/player
Authorization: Player <key>
{ "handle": "Ann", "fresh": false }
```

```json
{ "id": "9f2c51d0a7e34b18", "handle": "Ann", "tag": "B18", "joined": false }
```

- `id` is public and shows on boards. `tag` is its last three characters, in capitals.
- `joined` is true if the player already existed, because someone with this name was here before on the same connection. Such a browser can post for them, but not rename or remove them.
- `fresh: true` asks for a new player in any case. The library sends it when someone else on the same browser has the name. It may be left out.

## A score

One run can count for several boards. If one of its scores is refused, none is saved.

```http
POST /v1/scores
Authorization: Player <key>
{ "ticket": "<ticket>", "scores": { "score": 18450 } }
```

```json
{ "boards": { "score": { "today": 1, "week": 1, "all": 1, "newBest": true } } }
```

The ranks are those of the player's best, which can be from an earlier run. `newBest` is true if it is this one. Sending the same run again gets the same answer, so a lost answer does no harm.

## A board

`period` is `today` (the default), `week` or `all`. `limit` is 1 to 50, and 10 if left out.

```http
GET /v1/boards/ann-space-race/score?period=week&limit=5
```

```json
{
  "board": { "name": "High score", "format": "points", "better": "high" },
  "rows": [{ "rank": 1, "id": "9f2c51d0a7e34b18", "handle": "Ann", "tag": "B18", "value": 18450 }]
}
```

`board` also has `unit` or `labels` if the board does. Days and weeks follow UTC, and weeks start on Monday. Rows can be up to 15 seconds old.

The player's own place, for when they are further down:

```http
GET /v1/boards/ann-space-race/score/me?period=week
Authorization: Player <key>
```

```json
{ "rank": 1, "value": 18450 }
```

Without a score it is `{ "rank": null }`. Ranks past 1,000 all say 1,001.

## Leaving

Removes the player and all their scores. A browser that only joined the player lets go of them instead.

```http
DELETE /v1/player
Authorization: Player <key>
```

The status is 204, also if there was nothing to remove.

## When something is refused

The answer is `{ "error": "<code>" }`, with nothing more about why. The last column is what the library does.

| Code | Status | | Then |
|---|---|---|---|
| `bad_request` | 400 | A field is missing, extra or wrong | Gives up on the run or name |
| `key_required` | 401 | No player's key, or not a real one | As offline |
| `origin_refused` | 403 | The page isn't one of the service's sites | As offline |
| `not_found` | 404 | No such game, board or address | As offline, and says which in the console |
| `handle_required` | 409 | The player has no name here yet | Asks for a name, and keeps the run |
| `ticket_used` | 409 | Someone else already used this ticket | Gives up on the run |
| `ticket_expired` | 410 | The run began more than a day ago | Gives up on the run |
| `too_large` | 413 | The body has more than 2,048 bytes | Gives up on the run or name |
| `handle_refused` | 422 | This name isn't allowed | Asks for another |
| `score_refused` | 422 | The score can't be real | Gives up on the run |
| `ticket_invalid` | 422 | The ticket isn't from here | Gives up on the run |
| `slow_down` | 429 | Too many requests this minute | Keeps the run, and tries again later |
| `unavailable` | 503 | Something is wrong on the server | As offline |

**As offline** means the run stays on the device and is sent on a later visit, for up to a day. Any other answer, or none, counts as offline too.
