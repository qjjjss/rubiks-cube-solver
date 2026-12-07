# Rubik's Cube solver

Entry for make.fun's "Build the best Rubik's Cube solver, 6 December 2026" — one program
that answers a set of 10 scrambled 3x3x3 cubes as short as it can, in 60 seconds.

## How it works

Herbert Kociemba's two-phase algorithm, implemented from scratch in `main.ts` (no
dependencies, no copied solver code):

- **Phase 1** searches into the subgroup `<U, D, R2, F2, L2, B2>` (twist, flip and slice
  coordinates, with pruning tables built by breadth-first search at startup).
- **Phase 2** searches optimally inside that subgroup (corner and U/D-edge permutation
  coordinates, also pruned by BFS tables).
- Instead of stopping at the first solution (like the house baseline, cubejs at its first
  solution of at most 22 moves), it keeps searching for the **shortest** solution it can find
  inside a fixed **node budget** — deterministic, it counts nodes, never the clock — over both
  the cube and its inverse, and keeps the shorter of the two.

## Running it

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

It reads `$MAKEFUN_INPUT_DIR/<id>/cube.txt` (54 facelet letters, Kociemba order U R F D L B)
and writes `$MAKEFUN_OUTPUT_DIR/<id>/solution.txt` (moves separated by spaces, half-turn
metric). The grader runs it as `node /bot/main.ts` with no network on a read-only filesystem;
the program only reads the input directory and writes the output directory.

`NODES_PER_VIEW` (default 10,000,000) sets the search budget per view. Two runs on the same
input write the same bytes.

## Measured results

Official checker points (`200 + 800 * min(1, par/moves)^2` per cube, score = 1000 x mean):

| set | this solver | house baseline (two-phase 1.0.0) |
|---|---|---|
| practice set (10 cubes) | 698,131 — 19.20 moves avg, 19 s | 585,405 — 21.70 moves avg |
| 30 random 16–18-move scrambles | 700,403 — 19.10 moves avg | 578,467 — 21.80 moves avg |

All answers valid (every cube solved). The whole 10-cube run takes about 19 seconds on one
CPU, well inside the 60-second budget; the node budget bounds the work, so harder cubes take
no longer.

## Submitting

This directory is the repository to submit: `main.ts` at the root plus this README and the
MIT `LICENSE`. It must be a public GitHub repository created after the competition opened,
and the entry is submitted with the competition kit's CLI (`node cli/makefun.mjs submit`)
before 2026-12-08 00:00 UTC. No registration, submission or payment was made while building
it.
