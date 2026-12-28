# Scores

The scoring service for my games, on Cloudflare. It comes from [`@scorecade/cloudflare`](https://github.com/dills122/scorecade/tree/main/packages/cloudflare), which explains all of this.

| Command | |
|---|---|
| `npm run dev` | Runs it on this computer, with a database of its own in `.local/` |
| `npm run plan` | Shows what a deploy would change |
| `npm run deploy` | Changes it, and asks before each step |
| `npm run check` | Checks the live service from the outside |
| `npm run mod` | Lists the commands to take down scores and names |

**Back up `infra/terraform.tfstate` somewhere private after each deploy,** such as in a password manager. It says what belongs to this service, and it holds a secret, so git ignores it. Without it nothing can be changed until everything is imported by hand.
