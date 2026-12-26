import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const x402Src = fs.readFileSync(path.join(root, "src/x402.js"), "utf8");
const stripeSrc = fs.readFileSync(path.join(root, "src/stripe.js"), "utf8");
const workerSrc = fs.readFileSync(path.join(root, "src/worker.js"), "utf8");

// Strip local relative imports in worker.js so dist/worker.js is a single ES module for Cloudflare Workers
const cleanedWorker = workerSrc
  .replace(/import\s*\{[\s\S]*?\}\s*from\s*["']\.\/x402\.js["'];\s*/g, "")
  .replace(/import\s*\{[\s\S]*?\}\s*from\s*["']\.\/stripe\.js["'];\s*/g, "");

const bundle = [
  "// Auto-generated single-file Cloudflare Worker bundle for payrail-x402",
  x402Src,
  stripeSrc,
  cleanedWorker,
].join("\n\n");

fs.mkdirSync(path.join(root, "dist"), { recursive: true });
fs.writeFileSync(path.join(root, "dist/worker.js"), bundle, "utf8");
console.log(`Built dist/worker.js (${bundle.length} bytes)`);
