# Security

**Please don't open a public issue for a security problem.** [Report it privately](https://github.com/dills122/scorecade/security/advisories/new) instead. Only the maintainers can see it there.

It helps to say which package and version it is, what somebody could do with it, and how to see it happen. Leave out other people's data and working tokens.

Fixes go into the newest version only, and the [changelog](CHANGELOG.md) names them.

## What to expect of it

- **Scores can be faked.** They come from the player's browser, so a determined person can send any number that the limits allow. The service makes that tedious and easy to undo. This is known and isn't a security problem.
- **There are no accounts.** Somebody who was blocked can start again as a new player, and somebody on the same network with the same kind of browser can post under a name they saw. This is known too.
- **These are security problems:** a name or score that runs code on somebody's page, a way to act as another player or to read their key, a way for somebody else to use the moderation commands, and a secret that ends up in a log, a message or a published file.
