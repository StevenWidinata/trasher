import type { Classification, Classifier } from '../scan/classifier'
import { CONFIDENCE_FLOOR } from '../scan/machine'
import { blend, type Lesson } from './knn'

/**
 * Wraps the model: its answer, adjusted by the items you sorted by hand or
 * corrected (see knn.ts).
 */
export class LearningClassifier implements Classifier {
  private base: Classifier
  private lessons: () => readonly Lesson[]

  constructor(base: Classifier, lessons: () => readonly Lesson[]) {
    this.base = base
    this.lessons = lessons
  }

  get ready(): boolean {
    return this.base.ready
  }

  async classify(image: HTMLCanvasElement): Promise<Classification> {
    const r = await this.base.classify(image)
    const lessons = this.lessons()
    if (!r.scores || !r.embedding || !r.category || lessons.length === 0) return r
    const b = blend(r.scores, r.embedding, lessons, r.embeddedBy)
    if (b.weight === 0) return r
    // Credit the lessons only when they changed what happens to the item.
    const assisted =
      b.category !== r.category || (r.confidence < CONFIDENCE_FLOOR && b.confidence >= CONFIDENCE_FLOOR)
    return {
      ...r,
      category: b.category,
      confidence: b.confidence,
      scores: b.scores,
      assisted,
      model: { category: r.category, confidence: r.confidence },
    }
  }
}
