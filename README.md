# Rubik's Cube solver

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/faridmuse/rubiks-cube-solver-01/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/faridmuse/rubiks-cube-solver-01/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver in one dependency-free TypeScript file, built for
make.fun's "Build the best Rubik's Cube solver, 6 December 2026" bounty.
It implements Herbert Kociemba's two-phase algorithm from scratch: a cubie
model with Kociemba coordinates (twist, flip, slice edges, corner/edge
permutations), move and pruning tables built at startup by BFS, phase 1 to
the subgroup G1 by iterative deepening, then phase 2 inside G1. The search
keeps the shortest solution found within a fixed node budget per cube
(20M nodes), so it is deterministic — no clock, no randomness, no network —
and two runs write the same bytes.

On the kit's practice set it solves all 10 cubes (lengths 18–21 moves,
mean 19.7) for a score of **667,388 of 1,000,000**, above the house
baseline's first-solution two-phase score.

## Run

Node 22 runs `node main.ts`. It reads each scrambled cube from
`/input/<id>/cube.txt` and writes its move string to
`/output/<id>/solution.txt` (moves separated by spaces, half-turn metric).
For a local run, point it at directories instead:

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

The whole run (tables + 10 cubes) takes about 13 seconds on one CPU,
inside the 60-second wall budget for the set.
