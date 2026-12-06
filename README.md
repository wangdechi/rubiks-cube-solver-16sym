# Rubik's Cube Solver — 16-Symmetry Phase-1 Database

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A solver for the [make.fun bounty "Build the best Rubik's Cube solver, 6 December 2026"](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206): given 10 scrambled cubes it finds short solutions within a 60-second budget.

## How it works

The key idea is a **symmetry-reduced phase-1 distance table**. Instead of the usual three weak phase-1 pruning tables, this solver builds one joint `(twist, flip, slice)` table quotiented by the 16 cube symmetries that keep the UD axis fixed, by BFS out to depth 9 at startup. That gives *exact* phase-1 distances (states beyond depth 9 report 10, still an admissible bound), which makes the phase-1 search strong enough to reach 17-move solutions where a plain two-phase search stalls at 19.

On top of that:

- Short "premove" prefixes (1–3 moves) are ranked by prefix length + exact phase-1 distance of the resulting cube, and the cheapest ones are searched first for a shorter total solution.
- The search runs from 6 views (3 axis rotations × the cube and its inverse).
- A plain two-phase search with the same tables is kept as a guaranteed fallback.
- Every budget is a node count, never a wall-clock time, so the output is deterministic.

## Measured results (local, Node 22, 10 cubes each)

| Set | Score / 1,000,000 | Avg moves | Wall |
| --- | --- | --- | --- |
| New practice set (this round) | 787,974 | 17.60 | ~32 s |
| Previous practice set | 798,217 | 17.10 | ~27 s |
| Fresh random 10-cube set | 803,717 | 17.00 | ~27 s |

All 10 cubes solved in every set, solutions independently replayed and verified, and repeated runs are byte-identical. For comparison, the six-view two-phase solver submitted earlier in this round scores 700,906 (avg 19.10) on the new practice set.

## Entry format

Single file `main.ts` at the repo root, Node 22, no dependencies. Reads `/input/<id>/cube.txt` (54 facelets, Kociemba order U R F D L B) and writes `/output/<id>/solution.txt` for each of the 10 instances.
