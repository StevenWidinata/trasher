import type { ScanPhase } from '../scan/machine'

/** What Whiff is doing. Every mood is a pose in CSS (`.skunk[data-mood]`), so changing it is a cheap transform. */
export type SkunkMood = 'wait' | 'watch' | 'sniff' | 'ask' | 'sorted' | 'oops' | 'wave'

export function moodFor(phase: ScanPhase, cameraReady: boolean): SkunkMood {
  if (phase === 'correcting') return 'oops'
  if (phase === 'throwing') return 'sorted'
  if (!cameraReady) return 'wait'
  switch (phase) {
    case 'idle':
    case 'calibrating':
      return 'wait'
    case 'detecting':
      return 'watch'
    case 'locked':
    case 'classifying':
      return 'sniff'
    case 'needs-pick':
      return 'ask'
    case 'cooldown':
      return 'sorted'
  }
}
