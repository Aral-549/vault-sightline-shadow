# Product

Vault Sightline Shadow shows what fixed cameras saw in one room, and where they were blind. Demo modes: right-click peel (1), live blind-spot guard (2), camera-coverage planner (5).
Modes 3 and 4, DORI px/m and the Honesty Score are parked. Do not add them.

## Honesty rule (highest priority)
- Never invent unseen content. If no camera sees a person, draw a pin, never a body. If no camera sees a surface, draw it as shadow.
- Never draw a pose, hands or objects that no camera saw.
- The "camera views" are renders of the room scan. Say so in the UI. No footage was invented.
- The scene scale is a guess, +/-20%. Show that note while the basis is GUESS.
- State limits in plain words in the UI and README: no ceiling scan, guessed camera mounts, box proxies.

## Aid, not evidence
The 3D view is a demonstrative aid only. Each event keeps the camera name and time so a person can open the original frame.

## Non-biometric
No faces, gait, skin or hair colour. Subjects are `Subject A` and `Subject B`, drawn as neutral shapes.

## Users
A security planner or auditor who reads a result and must trust it. Plain labels, numbers with units, shape plus colour for status, reduced-motion respected.

## Source of truth
Behaviour is defined by `contracts/`. If code and a contract disagree, the contract wins until a person changes it.
