// Your sites and games, and where their scores are kept. Both the server and the commands use these.
import { DatabaseSync } from 'node:sqlite'
import { sqliteStore } from '@scorecade/service/sqlite'

export const config = {
  // Where your games are played. Pages anywhere else are refused.
  sites: ['https://ann.github.io'],
  games: {
    // The game in examples/plain. The boards are the same as in the game.
    'dead-centre': {
      boards: { score: { name: 'High score' } },
      // Five stops of at most 100 points, and nobody can press five times in half a second.
      limits: { score: { max: 500, minSeconds: 0.5 } }
    }
  }
}

export const store = sqliteStore(new DatabaseSync('scores.db'))
