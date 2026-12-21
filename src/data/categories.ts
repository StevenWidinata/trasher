export type CategoryId =
  | 'organic'
  | 'plastic'
  | 'paper'
  | 'glass'
  | 'metal'
  | 'hazardous'
  | 'residual'

export interface Category {
  id: CategoryId
  name: string
  /** Text painted on the truck's signboard. */
  plate: string
  /** Fleet code stencilled on the cab door. */
  fleet: string
  /** Signboard colour: fixed, it is what tells the trucks apart. */
  color: string
  /** Text colour on the signboard, picked for contrast. */
  ink: string
  examples: string
}

export const CATEGORIES: readonly Category[] = [
  { id: 'organic', name: 'Organic', plate: 'ORGANIC', fleet: 'OR-1', color: '#5f9e4a', ink: '#0f1a0b', examples: 'Food scraps, peels, leaves' },
  { id: 'plastic', name: 'Plastic', plate: 'PLASTIC', fleet: 'PL-2', color: '#e8c547', ink: '#1f1a06', examples: 'Bottles, bags, wrappers, cups' },
  { id: 'paper', name: 'Paper', plate: 'PAPER', fleet: 'PA-3', color: '#4a86cf', ink: '#07121f', examples: 'Cardboard, newspaper, cartons' },
  { id: 'glass', name: 'Glass', plate: 'GLASS', fleet: 'GL-4', color: '#4fb3a9', ink: '#061816', examples: 'Jars, bottles, broken glass' },
  { id: 'metal', name: 'Metal', plate: 'METAL', fleet: 'ME-5', color: '#b9c1ca', ink: '#14171a', examples: 'Cans, foil, bottle caps' },
  { id: 'hazardous', name: 'E-waste & hazardous', plate: 'E-WASTE', fleet: 'HZ-6', color: '#d9534a', ink: '#1f0705', examples: 'Batteries, phones, cables, bulbs' },
  { id: 'residual', name: 'Residual', plate: 'RESIDUAL', fleet: 'RS-7', color: '#8d7b68', ink: '#140f0a', examples: 'Diapers, tissues, ceramics, mixed' },
]

export const CATEGORY_BY_ID = Object.fromEntries(CATEGORIES.map((c) => [c.id, c])) as Record<
  CategoryId,
  Category
>

/**
 * Body paints a truck can come back from the depot in. Muted municipal
 * liveries, so the signboard keeps its job of telling the categories apart.
 */
export const PAINTS: readonly { name: string; body: string; rib: string; light: boolean }[] = [
  { name: 'Depot white', body: '#d9d6cf', rib: '#bdb9b0', light: true },
  { name: 'Olive drab', body: '#6b7046', rib: '#575b38', light: false },
  { name: 'Harbour navy', body: '#2f4a6b', rib: '#253b56', light: false },
  { name: 'Oxide red', body: '#8a3f2e', rib: '#713325', light: false },
  { name: 'Forest', body: '#2f5a43', rib: '#254836', light: false },
  { name: 'Sand', body: '#b49c72', rib: '#9a845e', light: true },
  { name: 'Slate', body: '#56606b', rib: '#464e57', light: false },
  { name: 'Signal orange', body: '#c8682c', rib: '#a85623', light: true },
]

export type Counts = Record<CategoryId, number>

export const EMPTY_COUNTS = Object.fromEntries(CATEGORIES.map((c) => [c.id, 0])) as Counts

export function nextPaint(current: number): number {
  // Always a different paint from the one it left with.
  const step = 1 + Math.floor(Math.random() * (PAINTS.length - 1))
  return (current + step) % PAINTS.length
}
