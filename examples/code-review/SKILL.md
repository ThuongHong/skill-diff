---
name: code-review
description: Structured code review checklist for correctness, edge cases, concurrency, error handling, and tests. Use when reviewing code or pull requests.
---

# Code review checklist

Inspect the code systematically before writing feedback:

1. **Correctness & edge cases**: check null/undefined handling, empty inputs, boundary conditions, and off-by-one errors.
2. **Concurrency & state**: look for shared mutable state, race conditions, reentrancy, and ordering assumptions.
3. **Error handling & timeouts**: verify failures surface cleanly, resources close on error paths, and external/async operations have timeouts.
4. **Tests**: note missing coverage for error paths, edge cases, and concurrency.

Group findings by severity (`High`, `Medium`, `Low`) and include exact file references.
