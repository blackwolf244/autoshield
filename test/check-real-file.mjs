// Real-file check: format PolygonDrawingGuide.tsx with the bundled prettier
// and see what the shield would do. Pure node, no vscode.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import prettier from "prettier";
import { computeChangeMetrics, shouldBlock } from "../out/diff.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const file = path.join(here, "fixtures", "PolygonDrawingGuide.tsx");
const original = fs.readFileSync(file, "utf8");

const formatted = await prettier.format(original, { parser: "typescript", filepath: file });

const m = computeChangeMetrics(original, formatted);
const cfg = { maxChangedLines: 50, maxChangedRatio: 0.8 };
const block = shouldBlock(m, cfg);

console.log("original lines :", m.totalLines);
console.log("changed lines  :", m.changedLines);
console.log("change ratio   :", m.ratio.toFixed(3));
console.log("threshold      :", JSON.stringify(cfg));
console.log("SHOULD BLOCK   :", block);
console.log("formatted identical length:", formatted.length === original.length);
