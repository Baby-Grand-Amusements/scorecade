import { safeStorage } from '../../src/device.ts'
import { ScoreError } from '../../src/errors.ts'
import { newId } from '../../src/players.ts'
import { browserStorage } from '../../src/storages/browser.ts'
import type { Board, ScoreStorage } from '../../src/types.ts'

// Runs in the page. A stand-in for a server, behind the same functions a developer would write. It can be
// slow, or down, or fail at one thing, and it counts what it was asked. It outlives a reload.
export function remote() {
  const at = (daysAgo: number) =>
    browserStorage({ device: safeStorage(() => localStorage), prefix: 'server', now: () => Date.now() - daysAgo * 86_400_000 })
  const real = at(0)
  let rivals = 0
  const lab = {
    delay: 0,
    down: false,
    fail: '',
    asked: [] as string[],
    count: (text: string) => lab.asked.filter((line) => line.startsWith(text)).length,
    storage: {} as ScoreStorage,
    rival(name: string, value: number, board: Board, daysAgo = 0) {
      const player = { id: newId().slice(0, 13) + String(++rivals).padStart(3, '0'), name, key: '' }
      return at(daysAgo).save({ game: 'demo', run: { id: newId(), at: Date.now() - daysAgo * 86_400_000 }, player, scores: { [board.id]: value }, boards: { [board.id]: board } })
    }
  }
  const answer = (name: string, act: (request: any) => unknown) => async (request: any) => {
    lab.asked.push(request.board ? `${name} ${request.board.id} ${request.period}` : name)
    if (lab.delay) await new Promise((resolve) => setTimeout(resolve, lab.delay))
    if (lab.down || lab.fail === name) throw new TypeError('Failed to fetch')
    return act(request)
  }
  lab.storage = {
    save: answer('save', real.save) as ScoreStorage['save'],
    top: answer('top', real.top) as ScoreStorage['top'],
    rank: answer('rank', real.rank) as Required<ScoreStorage>['rank'],
    forget: answer('forget', real.forget) as Required<ScoreStorage>['forget'],
    rename: answer('rename', (request) => {
      if (request.name.startsWith('rude')) throw new ScoreError('name-refused')
      return real.rename(request)
    }) as Required<ScoreStorage>['rename']
  }
  return lab
}
