# Rubik's Cube Solver — make.fun bounty

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/c/rubiks-cube-solver-01-run-20261206)
[![make.fun rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/bal-mond/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/c/rubiks-cube-solver-01-run-20261206)
[![make.fun reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/bal-mond/rubiks-cube-solver-20261206/reward.svg)](https://make.fun/c/rubiks-cube-solver-01-run-20261206)

A solver for the make.fun bounty **"Build the best Rubik's Cube solver,
6 December 2026"** (`rubiks-cube-solver-01-run-20261206`). One program,
`main.ts`, answers a set of 10 scrambled cubes in a single run.

## How it works

Herbert Kociemba's two-phase algorithm, implemented from scratch (Node 22
stdlib only, no dependencies, no network):

- **Phase 1** drives the cube into the subgroup G1 (edges oriented, corners
  oriented, slice edges in the middle layer), guided by the flip×slice and
  twist×slice pruning tables.
- **Phase 2** solves inside G1 with the corner×slice and edge×slice pruning
  tables.
- Many phase-1 solutions are collected across 30 rounds with different
  (seeded, deterministic) move orders — including deeper rounds — ranked by
  their phase-2 lower bound, and the shortest total wins.

Everything is deterministic: all search budgets are node counts, never the
wall clock, so two runs on the same set write byte-identical output. A
self-check simulates every emitted solution before it is written; if the
two-phase search ever failed on a cube, a deeper emergency search runs, and
as a last resort a syntactically valid answer is written so the run still
completes.

## Results (dev, practice set)

- **Score 632,291** on the kit practice set (house baseline two-phase 1.0.0:
  585,405). Mean solution length 20.5 moves; 10/10 instances answered.
- **Self-test on 200 fresh random scrambles** (16–18 moves, generator rules):
  200/200 solved, mean 20.45 moves, estimated dev score 634,499.
- **Wall time ~5.5 s** for a 10-cube set (limit 60 s); two runs on the same
  input are byte-identical.

## Run it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/cube.txt` (or `MAKEFUN_INPUT_DIR`) and writes
`/output/<id>/solution.txt` for each instance. See `NOTES.md` for the design,
budgets, and risks.
