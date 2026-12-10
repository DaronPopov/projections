// How many routing passes ran to the end and how many stopped early, for the kit's performance budgets
// (`test/performance.test.mjs`); not exported.

/**
 * Routing passes that routed every relationship, those that stopped once the gap had to grow anyway, and the routes
 * searched for round the boundaries on the grid (see `boundaryRoute`).
 */
export const routingWork = {routed: 0, stopped: 0, boundaryRoutes: 0}
