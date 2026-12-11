// How much work crossing tests have done: routing's polish budget (`routePolishTests`) and the kit's performance budgets
// (`test/performance.test.mjs`) read it; not exported.

/**
 * Samples of route pairs whose bounds met, so their segments were tested (both routes' samples, once per pair tested);
 * segment pairs whose bounds met, so their sides were compared; and points tested against ignored ones.
 */
export const crossingWork = {walked: 0, compared: 0, proximity: 0}
