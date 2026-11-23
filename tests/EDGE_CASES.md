# Edge cases (spec section 6) → tests

Every case below has at least one automated test. Run with `pnpm test` (unit) and `pnpm test:e2e` (browser).

| # | Case | Tests |
|---|---|---|
| 1 | False triggers (anecdotes, jokes, admin talk) | `tests/unit/session.test.ts` › "edge case 1: false triggers" › "jokes, anecdotes and admin talk draw nothing"; `tests/unit/gate.test.ts` › "off-topic talk scores below the match threshold"; `tests/unit/demo.test.ts` › "...ignores jokes, students and code-mixed speech" |
| 2 | Ambiguous phrases | `tests/unit/session.test.ts` › "edge case 2" › "passes the last 3 AI elements and the cursor to the gate" |
| 3 | Repetition becomes an update (1 diagram / node / 20 s) | `tests/unit/session.test.ts` › "edge case 3: repetition becomes an update"; `tests/unit/demo.test.ts` › "...updates on repetition..."; `tests/unit/confusion.test.ts` › "repetition with addition (F2 rule)" |
| 4 | Partial transcripts: ghost on partials, commit on finals, hysteresis | `tests/unit/gate.test.ts` › "never commits on a partial, even at 0.99", "decide: hysteresis"; `tests/unit/session.test.ts` › "high confidence: ghost on the partial, commit on the final" |
| 5 | Code-mixed speech skipped | `tests/unit/gate.test.ts` › "skips code-mixed speech by language or low ASR confidence (edge case 5)"; `tests/unit/session.test.ts` › "edge case 5: code-mixed speech" |
| 6 | Mid-sentence correction | `tests/unit/session.test.ts` › "edge case 6" › "'scratch that' undoes the last AI shape", "a correction with no AI shape on the board does nothing"; `tests/unit/gate.test.ts` › "detects corrections and their tail" |
| 7 | Student questions rejected; D draws the answer | `tests/unit/session.test.ts` › "edge case 7: student questions"; `tests/unit/confusion.test.ts` › "edge 7: a student question is rejected by the voice check and hints D"; e2e `tests/e2e/demo.spec.ts` › "D draws what was said" |
| 8 | Network drop: local board, AI paused, audio buffered | `tests/unit/session.test.ts` › "edge case 8: network drop"; `tests/unit/audio.test.ts` › "offline audio buffer (network drop)"; `tests/unit/degradation.test.ts` › "sync down: local-first, AI paused until the network returns" |
| 9 | Z undo (atomic) + 3 dismissals mute a node | `tests/unit/session.test.ts` › "edge case 9" (3 tests); `tests/unit/degradation.test.ts` › "annotate creates a note plus connector; Z removes both in one step" |
| 10 | Idle ASR closes and reopens | `tests/unit/session.test.ts` › "edge case 10: idle ASR"; e2e `tests/e2e/demo.spec.ts` › "Play still works after the page sat idle past the ASR idle timeout" |
| 11 | Off-script teaching: quiet, drift logged, D offers "draw anyway?" | `tests/unit/session.test.ts` › "edge case 11" › "stays quiet, logs drift, and D offers 'draw anyway?' as a ghost" |
| 12 | Overlapping speech gives previews only | `tests/unit/session.test.ts` › "edge case 12: overlapping speech"; `tests/unit/confusion.test.ts` › "edge 12: overlap or low voice gives previews only"; `tests/unit/gate.test.ts` › "verifier down or overlap => ghost only" |
| 13 | Projector differences: safe frame, canvas coords, min font | `tests/unit/safeFrame.test.ts` (all); `tests/unit/freeSpace.test.ts` › "stays inside the safe frame even when the stroke is outside it" |
| 14a | Slow / fast speakers | `tests/unit/session.test.ts` › "slow speakers get a longer window and more end-of-sentence silence; fast speakers less", "opens with briefing keyterms and a rate-adapted endpointing value" |
| 14b | Mic grabbed by someone else | `tests/unit/session.test.ts` › "mic grabbed by someone else: per-segment check rejects and the badge flips back" |
| 14c | Session expiry during a lecture | `tests/unit/authClient.test.ts` › "auth client: session expiry never interrupts a class" (4 tests); `tests/unit/preflight.test.ts` › "flags a session token that expires before the class ends" |
| — | Overlapping layout / library miss | `tests/unit/freeSpace.test.ts` › "never overlaps existing boxes (overlapping layout) and keeps the gap"; `tests/unit/formula.test.ts` › "avoids existing content (no overlapping layout)"; `tests/unit/degradation.test.ts` › "a node with no cached component becomes a freeform ghost, never a direct commit"; `tests/unit/library.test.ts` › "lays out boxes and arrows with dagre without overlaps" |

Limits: the voice check in cases 7, 12 and 14b is tested with a fake verifier. The real Eagle verifier is not wired yet (see `ROADMAP.md`), so in a live lecture these cases currently fall back to ghost-only.
