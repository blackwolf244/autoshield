# Autoshield

A safe autoformatter for VS Code. It wraps a real formatting engine (Prettier built-in, or the workspace's Biome CLI) and **blocks the formatting pass when it would introduce too many changes**.

The idea: a formatter is great, but if a file is far from canonical the formatter will rewrite half of it in one go. Autoshield collapses that into a decision — either the change is small (apply it) or the change is large (refuse, tell you, and let you force it once consciously).

## How it works

1. **Detect engines.** Autoshield knows about Prettier (bundled, always available) and Biome (detects `node_modules/.bin/biome` or a global `biome`).
2. **Act as a formatter.** Autoshield registers itself as a document formatter. Once you make it the default formatter for a language, "Format Document" goes through the shield.
3. **Shield the change.** When triggered, autoshield runs the wrapped engine, diffs the result against the current text, and:
   - applies the change if the diff is under the threshold, or
   - refuses (returns no edits) and notifies you if the diff is over the threshold.

## Making Autoshield the default (required)

Autoshield only shields a language when it is that language's **default formatter**. Installing the extension alone does nothing — VS Code keeps running your existing formatter (e.g. Prettier) for a language until you assign Autoshield to it. This step is **required**; without it the shield never runs.

For each language you want protected, do one of the following:

**Via VS Code** — open a file, run *Format Document* (or right-click → *Format Document With…*), pick **Autoshield**, then *Configure Default Formatter…* → **Autoshield**.

**Via `settings.json`** — a language-scoped override outranks any global `editor.defaultFormatter`:

```json
{
  "editor.formatOnSave": true,
  "[typescriptreact]": { "editor.defaultFormatter": "autoshield.autoshield" },
  "[typescript]":     { "editor.defaultFormatter": "autoshield.autoshield" }
}
```

> VS Code deliberately blocks extensions from writing `[lang].editor.defaultFormatter` programmatically (so extensions can't silently take over a language), which is why this assignment must be done by you.

## Status bar

A shield button on the bottom-right opens a menu with:

- **Format now (ignore threshold)** — a one-time manual overwrite that force-formats regardless of the shield.
- **Switch formatter engine** — pick which engine autoshield wraps (Prettier / Biome).
- **Choose Autoshield as active formatter** — *dynamic*; only appears when autoshield is not currently the default formatter for the active language. Opens VS Code's "Format Document With…" picker so you can assign it (see *Making Autoshield the default* above; VS Code won't let an extension set this itself).

## Configuration

| Setting                    | Default | Meaning                                                            |
| -------------------------- | ------- | ------------------------------------------------------------------ |
| `autoshield.engine`        | `prettier` | The wrapped engine: `prettier` or `biome`.                    |
| `autoshield.maxChangedLines` | `50`   | Block when more than this many lines would change. `0` disables.  |
| `autoshield.maxChangedRatio` | `0.8`  | Block when the fraction of changed lines exceeds this. `0` disables. |

Blocking happens when *either* of the two enabled checks fires.

## Development

```sh
npm install
npm run compile     # tsc -> out/
```

Run the extension with **F5** (launch config in `.vscode/launch.json`). The threshold/diff logic is pure and unit-tested via `test/diff.test.mjs`.

## Caveats

- Biome support shells out to the workspace's `biome` binary; if it isn't installed, Biome is reported as unavailable and Prettier remains the safe fallback.
- A file the wrapped engine cannot parse is left untouched (no formatting) rather than fought over.