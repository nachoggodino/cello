# Cello documentation

[Open the Playground](https://playcello.app) · [Run the first example](../README.md#a-reproducible-example) · [Browse a larger workbook](examples/feature_showcase.cel)

## The format

| Question                                           | Document                                                                              |
| -------------------------------------------------- | ------------------------------------------------------------------------------------- |
| What should remain true as Cello evolves?          | [Bylaws](../BYLAWS.md) — three guiding principles                                     |
| How do I write a workbook?                         | [Syntax guide](SYNTAX.md) — a worked example with formulas, views, layout and imports |
| How should an implementation interpret a file?     | [Specification](SPEC.md) — the normative rules for `.cel`                             |
| Which rules have implementation and test coverage? | [Compliance](COMPLIANCE.md) — code and test references                                |

## Using Cello

- [Command line](CLI.md) — validate, evaluate, format, render and serve files.
- [Public API](PUBLIC_API.md) — load WebAssembly, call the runtime and grant access to external files.
- [Diagnostics](ERROR_MODEL.md) — interpret warnings, errors and strict mode.
- [Editor integrations](EDITOR_PACKAGES.md) — share an editing session between React views.
- [Syntax highlighting](SYNTAX_HIGHLIGHTING.md) — reuse the TextMate grammar and language configuration.
- [VS Code](https://github.com/nachoggodino/cello/tree/main/apps/vscode) — edit files, open previews and use the Workbench.

## Maintaining the implementation

[Architecture](ARCHITECTURE.md) · [Contributing](https://github.com/nachoggodino/cello/blob/main/CONTRIBUTING.md) · [Performance](https://github.com/nachoggodino/cello/blob/main/docs/PERFORMANCE.md) · [Release procedure](https://github.com/nachoggodino/cello/blob/main/docs/RELEASE.md)

The standalone authoring package carries a copy of the specification and a shorter reference. After changing the specification, review the authoring reference, run `npm run docs:sync` and verify with `npm run docs:check`.
