/** Where an agent is in a recipe. Steps count from 1. `nextStop` is the next step after this one that has stop set. */
export type RecipeRun = {
  client: string
  recipe: string
  site: string
  step: number
  total: number
  text: string
  /** True when the agent is on a step where it must ask the user first. */
  stop: boolean
  nextStop: { step: number; text: string } | null
}
