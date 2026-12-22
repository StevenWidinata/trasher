import { useGSAP } from '@gsap/react'
import gsap from 'gsap'
import { useImperativeHandle, useRef, useState, type Ref } from 'react'
import { CATEGORIES, nextPaint, PAINTS, type CategoryId, type Counts } from '../data/categories'
import { useMediaQuery } from '../lib/useMediaQuery'
import { Truck } from './Truck'

gsap.registerPlugin(useGSAP)

export interface YardHandle {
  /** Screen rectangle of a truck's hopper opening, the throw target. */
  hopperRect(id: CategoryId): DOMRect | null
  /** Send the truck on its run: off, repaint, back. */
  run(id: CategoryId): Promise<void>
}

const FIRST_PAINTS = Object.fromEntries(
  CATEGORIES.map((c, i) => [c.id, i % PAINTS.length]),
) as Counts

interface YardProps {
  ref?: Ref<YardHandle>
  counts: Counts
  /** Tapping a truck sorts the current item into it. */
  onPick: (id: CategoryId) => void
  pickable: boolean
  asking: boolean
  /** While fixing the last sort: the truck it went into by mistake. */
  fixFrom: CategoryId | null
}

export function Yard({ ref, counts, onPick, pickable, asking, fixFrom }: YardProps) {
  const root = useRef<HTMLDivElement>(null)
  const movers = useRef<Partial<Record<CategoryId, HTMLDivElement>>>({})
  const [paints, setPaints] = useState<Counts>(FIRST_PAINTS)
  const [away, setAway] = useState<CategoryId | null>(null)
  const twoRows = useMediaQuery('(max-width: 720px)')
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')

  const { contextSafe } = useGSAP({ scope: root })

  const repaint = (id: CategoryId) => setPaints((p) => ({ ...p, [id]: nextPaint(p[id]) }))

  const run = contextSafe((id: CategoryId): Promise<void> => {
    const mover = movers.current[id]
    const yard = root.current
    if (!mover || !yard) return Promise.resolve()

    if (reduced) {
      repaint(id)
      return new Promise((resolve) => window.setTimeout(resolve, 450))
    }

    const svg = mover.querySelector('svg')
    const wheels = mover.querySelectorAll('.truck-wheel')
    const yr = yard.getBoundingClientRect()
    const mr = mover.getBoundingClientRect()
    const offRight = yr.right - mr.left + 32
    const offLeft = -(mr.right - yr.left + 32)
    const pull = Math.max(8, mr.height * 0.14)

    setAway(id)
    return new Promise((resolve) => {
      gsap
        .timeline({
          defaults: { ease: 'power2.inOut' },
          onComplete: () => {
            gsap.set(mover, { clearProps: 'transform,zIndex' })
            setAway(null)
            resolve()
          },
        })
        .set(mover, { zIndex: 5 })
        .set(wheels, { transformOrigin: '50% 50%' })
        // The load lands: the body dips on its rear axle.
        .to(svg, { rotation: -2.5, transformOrigin: '70% 85%', duration: 0.12, yoyo: true, repeat: 1, ease: 'power1.out' })
        // Pull out of the bay into the near lane.
        .to(mover, { y: pull, x: 14, scale: 1.05, duration: 0.42 })
        .to(wheels, { rotation: '+=90', duration: 0.42 }, '<')
        // Drive off to the right, past the other trucks.
        .to(mover, { x: offRight, duration: 0.8, ease: 'power2.in' })
        .to(wheels, { rotation: '+=900', duration: 0.8, ease: 'power2.in' }, '<')
        // Off screen: it comes back from the depot in a new paint.
        .add(() => repaint(id))
        .set(mover, { x: offLeft }, '+=0.35')
        .to(mover, { x: 14, duration: 0.9, ease: 'power2.out' })
        .to(wheels, { rotation: '+=900', duration: 0.9, ease: 'power2.out' }, '<')
        // Reverse into the bay.
        .to(mover, { x: 0, y: 0, scale: 1, duration: 0.5 })
        .to(wheels, { rotation: '-=110', duration: 0.5 }, '<')
    })
  })

  useImperativeHandle(
    ref,
    () => ({
      hopperRect: (id) => movers.current[id]?.querySelector('.truck-hopper')?.getBoundingClientRect() ?? null,
      run,
    }),
    [run],
  )

  const rows = twoRows ? [CATEGORIES.slice(0, 4), CATEGORIES.slice(4)] : [CATEGORIES]

  return (
    <section className="yard" ref={root} aria-label="Garbage trucks" data-asking={asking || undefined}>
      {rows.map((row, r) => (
        <div
          className="dock"
          key={r}
          // Every bay is the same width, so a shorter row keeps full-size trucks.
          style={{ gridTemplateColumns: `repeat(${row.length}, minmax(0, ${100 / rows[0].length}%))` }}
        >
          {row.map((c) => (
            <button
              type="button"
              className="bay"
              key={c.id}
              onClick={() => onPick(c.id)}
              disabled={!pickable || fixFrom === c.id}
              aria-label={
                fixFrom
                  ? `Move the last item to the ${c.name.toLowerCase()} truck`
                  : `Sort into the ${c.name.toLowerCase()} truck, ${counts[c.id]} sorted`
              }
              data-fix-from={fixFrom === c.id || undefined}
            >
              <div
                className="truck-mover"
                ref={(el) => {
                  if (el) movers.current[c.id] = el
                }}
              >
                <Truck category={c} paint={paints[c.id]} />
              </div>
              <div className="bay-caption">
                <span className="bay-name">{c.name}</span>
                <span className="bay-count">
                  {away === c.id ? 'On a run' : fixFrom === c.id ? 'Sorted here' : `${counts[c.id]} sorted`}
                </span>
              </div>
            </button>
          ))}
        </div>
      ))}
    </section>
  )
}
