# Error Model

## Parse stage

- Non-row lines in native Cello sheets are skipped with `warning` diagnostics.
- Invalid or non-flat JSON sheets degrade to a single text data row plus an `error` diagnostic.
- Parser strict mode (`parse(..., { strict: true })`) throws only on parser `error` diagnostics (warnings do not throw).

## Evaluate stage

- If HyperFormula is missing, evaluation is skipped and a warning diagnostic is added.
- Engine initialization/evaluation failures and cell-level syntax, reference, and
  runtime failures use distinct stable `error` diagnostic codes.
- `evaluate(..., { strict: true })` rethrows evaluation errors.

## Render stage

- `render(text, { strict })` delegates to parser/evaluator strictness.
- `render(text, { evaluate: false })` skips evaluation and renders formula text.
- Tolerant rendering can return HTML with recoverable diagnostics. Ambiguous sheet or alias identities prevent rendering even in tolerant mode.
- In strict mode, parser or evaluation errors also stop rendering. Warnings alone do not.

## Practical contract

- `diagnostics` are the canonical error/warning channel in non-strict mode.
- Strict mode is for CI/validation workflows where failure must be explicit.
