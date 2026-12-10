---
section: renderer-authors
---

- **New built-in check `link-shape`, and one route primitive, `orthogonalSpline`** (#821). `link-shape` reads the path data of every link marked `data-projections-route` and fails a diagonal run, a curve that isn't a quarter turn, a turn whose radius isn't the kit's `routeRadius` (unless it meets another turn, the route's start or its lead-in) and a corner without a turn. The one exception is a brief S for a sideways shift under two turns (two matching bends and a short slant, no longer than two turns along the route); a longer one is reported as a swoop. Draw routes with the kit's `orthogonalSpline`, `sBend` or `smoothRoute`, which keep it by construction; `briefShape` and `briefSpline` draw a brief S on its own. `RouteOptions.radius` and `roundedSpline`'s `radius` argument are removed; `RouteOptions.joined` marks an S that continues a route.
