## `verify-application-request-rs` in Rust

![verify-application-request-rs report card](card.svg)

| | |
| --- | --- |
| Unit | `src/security/application-auth.ts` (TypeScript/JavaScript) |
| Recorded cases matched | 236 / 236 |
| Speedup, call included | 1.6x (geometric mean) |
| Fallback to the original | 0.0% (0 of 236 cases) |
| Switched on | on |

| Function | Cases | Original per call | Rust per call | Speedup |
| --- | ---: | ---: | ---: | ---: |
| `verifyApplicationRequest` | 236 | 19.0 µs | 11.8 µs | 1.6x |

Measured with `rust-anything report` on AMD Ryzen 5 7520U with Radeon Graphics, 8 cores, Linux: `diff` replays every recorded case, `bench` times them on both sides as callers call them. Reproduce: `rust-anything diff` and `rust-anything bench` in the crate folder.
