import type { CategoryId } from '../data/categories'

export interface Classification {
  category: CategoryId | null
  confidence: number
}

export interface Classifier {
  /** False until a trained model is loaded. */
  readonly ready: boolean
  classify(image: HTMLCanvasElement): Promise<Classification>
}

/**
 * Stand-in until the trained model ships (phase 3). It never guesses: it
 * reports "unsure", so the station asks the person to pick the truck.
 */
export const noModelClassifier: Classifier = {
  ready: false,
  classify: async () => ({ category: null, confidence: 0 }),
}
