// Your sites and games. All settings are described at
// https://github.com/dills122/scorecade/tree/main/packages/service#settings

/** @type {import('@scorecade/cloudflare').ServiceConfig} */
export default {
  // Where your games are played, such as 'https://ann.github.io', without a path. Pages anywhere else are
  // refused. While "npm run dev" runs, pages on your own computer are let in as well.
  sites: [],

  games: {
    'my-game': {
      // The same list as in the game. You can also import it from one of the game's own files.
      boards: { score: { name: 'High score' } }

      // Refuses scores that can't be real: above the highest there is, or after too short a run. Leave
      // plenty of room.
      // limits: { score: { max: 100000, minSeconds: 20 } }
    }
  }
}
