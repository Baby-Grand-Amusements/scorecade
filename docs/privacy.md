# What is stored

A starting point for telling your players what happens to their data. It describes `@scorecade/service` and `scorecade` as they come. Anything your host, proxy or database keeps besides is up to them, such as access logs with addresses in them, or backups.

## By the service

| Data | Kept for |
|---|---|
| The name a player chose | Until they choose "Remove my scores" |
| Their all-time bests, and the ten before each | Until they choose "Remove my scores" |
| Their daily bests | 14 days |
| Their weekly bests | 8 weeks |
| Each run: the game, the scores, the time and the player | 7 days, so that it only counts once |
| A hash of a random key that their browser made up | Until they choose "Remove my scores" |
| A keyed hash of their network, browser and operating system | 30 days after they last played or chose a name from there |
| Whether the owner blocked them, or the service flagged them because many new players came from one connection | Until they choose "Remove my scores" |

"Remove my scores" deletes all of this at once, except that a run was used, without whose it was. It only works in the browser where the player first chose their name. Someone who cleared that browser and got their scores back by name can let go of them, but not delete them. They have to ask you: the owner's command `delete` removes the same as the button does. `block` only takes a player off every board, and keeps what is stored.

These times count from the daily `cleanup()`, so nothing is deleted if it is never called.

**Network addresses are never stored or logged.** The keyed hash is there to recognize someone who cleared their browser, and to notice one connection that makes many players. The address can't be read back from it without the service's secret.

A name is the only thing players type. They could use their real one, so the form is a good place to suggest otherwise: `text: { … }` in `createScores` changes its wording.

## In the player's browser

In `localStorage`, until they clear their browser's data:

- Up to five players, each with a name, a public id and the random key. "Remove my scores" removes the current one.
- Their best score on each board.
- Runs that are waiting for a name or a connection, twenty at most.

No cookies are used, and nothing is sent anywhere but to the address in `url`. Without a `url`, nothing leaves the browser, and the scores themselves are kept there too.
