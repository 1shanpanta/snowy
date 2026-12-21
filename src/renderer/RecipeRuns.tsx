import type { RecipeRun } from '../shared/recipes'
import './recipes.css'

/** One card for each recipe an agent reported: where it is now, and the next step where it will stop. */
export default function RecipeRuns({ runs }: { runs: RecipeRun[] }) {
  if (runs.length === 0) return null
  return (
    <section>
      <h2>Recipes</h2>
      {runs.map((run) => (
        <div className="recipe" key={`${run.client}/${run.recipe}`}>
          <div className="name">
            {run.recipe} <span className="dim">on {run.site} · {run.client}</span>
          </div>
          <div>
            Step {run.step} of {run.total}: {run.text}
            {run.stop && <span className="stop-now"> · stopped here, waiting for you</span>}
          </div>
          <div className="dim">
            {run.nextStop ? `Next stop: step ${run.nextStop.step}, ${run.nextStop.text}` : 'No more stops'}
          </div>
        </div>
      ))}
    </section>
  )
}
