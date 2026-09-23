import * as vscode from "vscode";
import { computeChangeMetrics, shouldBlock } from "./diff";
import { detectEngines, engineById } from "./engines";

export const EXTENSION_ID = "autoshield.autoshield";

/** Languages this extension registers as a formatter for. */
const SUPPORTED_LANGUAGES = [
  "javascript",
  "javascriptreact",
  "typescript",
  "typescriptreact",
  "json",
  "jsonc",
  "css",
  "scss",
  "less",
  "html",
  "vue",
  "markdown",
  "yaml",
  "graphql",
];

function selectedEngine(): string {
  return vscode.workspace.getConfiguration("autoshield").get<string>("engine", "prettier");
}

function thresholdConfig() {
  const cfg = vscode.workspace.getConfiguration("autoshield");
  return {
    maxChangedLines: cfg.get<number>("maxChangedLines", 50),
    maxChangedRatio: cfg.get<number>("maxChangedRatio", 0.8),
  };
}

function workspaceCwd(): string {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd();
}

/** True when autoshield is the configured default formatter for `lang`. */
function isDefaultFormatter(lang: string): boolean {
  const cfg = vscode.workspace.getConfiguration("[" + lang + "]");
  return cfg.get<string>("editor.defaultFormatter") === EXTENSION_ID;
}

function log(message: string): void {
  void vscode.window.showInformationMessage(`[autoshield] ${message}`);
}

export function activate(context: vscode.ExtensionContext): void {
  // A manual overwrite requesting one formatting pass that ignores the threshold.
  let overwriteTarget: vscode.Uri | undefined;

  const provider: vscode.DocumentFormattingEditProvider = {
    async provideDocumentFormattingEdits(document, _options, token): Promise<vscode.TextEdit[]> {
      if (token.isCancellationRequested) {
        return [];
      }
      const eng = engineById(selectedEngine());
      if (!eng) {
        return [];
      }
      if (!(await eng.isAvailable(workspaceCwd()))) {
        log(`Engine "${selectedEngine()}" is not available in this workspace; skipping.`);
        return [];
      }
      const formatted = await eng.format(document);
      if (token.isCancellationRequested || formatted === undefined) {
        return [];
      }
      const original = document.getText();
      if (formatted === original) {
        return [];
      }

      const forced = overwriteTarget !== undefined && overwriteTarget.toString() === document.uri.toString();
      if (forced) {
        overwriteTarget = undefined;
      }

      if (!forced) {
        const metrics = computeChangeMetrics(original, formatted);
        if (shouldBlock(metrics, thresholdConfig())) {
          log(
            `Blocked formatting: would change ${(metrics.ratio * 100).toFixed(0)}% of the file ` +
              `(${Math.min(metrics.changedLines, metrics.totalLines)} lines), over the threshold. ` +
              `Use "Format now" to force it.`
          );
          return [];
        }
      }

      const full = new vscode.Range(document.positionAt(0), document.positionAt(original.length));
      return [vscode.TextEdit.replace(full, formatted)];
    },
  };

  const formatterDisposable = vscode.languages.registerDocumentFormattingEditProvider(SUPPORTED_LANGUAGES, provider);
  context.subscriptions.push(formatterDisposable);

  // ---- Commands -----------------------------------------------------------

  context.subscriptions.push(
    vscode.commands.registerCommand("autoshield.overwrite", async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        return;
      }
      overwriteTarget = editor.document.uri;
      await vscode.commands.executeCommand("editor.action.formatDocument");
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("autoshield.setDefault", async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        return;
      }
      try {
        // Opens VS Code's own formatter picker ("Format Document With..."), whose
        // "Configure Default Formatter..." item persists the choice. Programmatic
        // writes to [lang].editor.defaultFormatter are blocked by design.
        await vscode.commands.executeCommand("editor.action.formatDocument.multiple");
      } catch {
        void vscode.window.showInformationMessage(
          "No formatter choice shown. If only Autoshield formats this language it is " +
            "already the default; otherwise pick it via 'Configure Default Formatter...'."
        );
      }
    })
  );

  // ---- Status bar + menu ---------------------------------------------------

  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBar.command = "autoshield.statusMenu";

  function refreshStatus(): void {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      statusBar.text = "$(shield) autoshield";
      statusBar.tooltip = "Autoshield: safe autoformatter";
      statusBar.show();
      return;
    }
    const active = isDefaultFormatter(editor.document.languageId);
    statusBar.text = active ? "$(shield) autoshield" : "$(shield) autoshield !";
    statusBar.tooltip = active
      ? "Autoshield is the active formatter. Click for options."
      : "Autoshield is NOT the active formatter for this language. Click to make it the default.";
    statusBar.show();
  }
  refreshStatus();

  context.subscriptions.push(statusBar);
  context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(refreshStatus));

  context.subscriptions.push(
    vscode.commands.registerCommand("autoshield.statusMenu", async () => {
      const editor = vscode.window.activeTextEditor;
      const lang = editor?.document.languageId ?? "current language";
      const isActive = editor ? isDefaultFormatter(editor.document.languageId) : true;

      const overwriteItem: vscode.QuickPickItem = {
        label: "$(pencil) Format now (ignore threshold)",
        description: "One-time manual overwrite",
      };
      const switchItem: vscode.QuickPickItem = {
        label: "$(arrow-swap) Switch formatter engine",
        description: `current: ${selectedEngine()}`,
      };
      const setDefaultItem: vscode.QuickPickItem = {
        label: "$(shield) Choose Autoshield as active formatter",
        description: `for ${lang} (opens VS Code's picker)`,
      };

      const items: vscode.QuickPickItem[] = [overwriteItem, switchItem];
      if (editor && !isActive) {
        items.push(setDefaultItem);
      }
      if (items.length === 0) {
        return;
      }

      const picked = await vscode.window.showQuickPick(items, {
        placeHolder: "Autoshield",
      });
      if (!picked) {
        return;
      }

      if (picked === overwriteItem) {
        await vscode.commands.executeCommand("autoshield.overwrite");
        return;
      }
      if (picked === setDefaultItem) {
        await vscode.commands.executeCommand("autoshield.setDefault");
        return;
      }
      if (picked === switchItem) {
        // Sub-menu: pick a detected engine.
        const detected = await detectEngines(workspaceCwd());
        const engineItems: vscode.QuickPickItem[] = detected.map((e) => ({
          label: e.label,
          description: e.available ? (e.id === selectedEngine() ? "active" : "available") : "(not available)",
        }));
        const choice = await vscode.window.showQuickPick(engineItems, {
          placeHolder: "Choose the wrapped formatter engine",
          matchOnDescription: true,
        });
        if (!choice) {
          return;
        }
        const chosen = detected.find((e) => e.label === choice.label);
        if (chosen && chosen.available) {
          await vscode.workspace.getConfiguration("autoshield").update("engine", chosen.id, vscode.ConfigurationTarget.Workspace);
          void vscode.window.showInformationMessage(`Autoshield now wraps ${chosen.label}.`);
        } else if (chosen && !chosen.available) {
          void vscode.window.showWarningMessage(`${chosen.label} is not available in this workspace.`);
        }
      }
    })
  );
}

export function deactivate(): void {
  // No explicit teardown needed beyond subscription disposal.
}