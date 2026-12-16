# Port `verifyApplicationRequest` to Rust

`verifyApplicationRequest` (`src/security/application-auth.ts:86`) took 37% of `node /tmp/ultima-workload.mjs`. Port it, and only it, in `src/port.rs` of this crate (/home/artixkrieger/Downloads/Ultima Panel/rust/verify-application-request-rs). The bindings, the recorded cases and `rust-anything.json` are generated: leave them as they are.

## Rules

- Match the original exactly on every recorded case in `cases.jsonl`: values, errors and their messages, edge cases (empty input, Unicode, large numbers). Read the original first; port its behavior, not a cleaner idea of it.
- No `unwrap`, `expect` or `panic!` outside tests; no `unsafe` without a `// SAFETY:` comment.
- Keep helpers private; only the unit's functions are `pub`.

## Loop

```sh
rust-anything build .
rust-anything diff .     # every recorded case must match
rust-anything gate .     # fmt, clippy, tests, unsafe, API, diff
```

Done when `diff` matches every case and `gate` passes. Do not switch the port on; `rust-anything go` does that once both pass.
