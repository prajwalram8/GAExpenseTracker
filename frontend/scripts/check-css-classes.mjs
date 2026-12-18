import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(FRONTEND_ROOT, 'src');
const STYLES_DIR = path.join(SRC_DIR, 'styles');

function walkFiles(dir, predicate) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, predicate));
    } else if (predicate(full)) {
      results.push(full);
    }
  }
  return results;
}

function collectDefinedCssClasses() {
  const defined = new Set();
  const cssFiles = walkFiles(STYLES_DIR, (p) => p.endsWith('.css'));

  for (const file of cssFiles) {
    const raw = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    // Extract selectors by removing innermost declaration blocks `{ ... }` without nested `{`.
    let stripped = raw;
    let prev = '';
    while (stripped !== prev) {
      prev = stripped;
      // Replace inner blocks like `{ color: red; }` while preserving `@media (...) { ... }` headers.
      stripped = stripped.replace(/\{[^{}]*\}/g, ' ');
    }
    // Remove @media / @keyframes headers just in case.
    stripped = stripped.replace(/@[a-zA-Z-]+[^{;\n]*/g, ' ');

    for (const m of stripped.matchAll(/\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g)) {
      defined.add(m[1]);
    }
  }
  return defined;
}

function extractTokensFromTemplate(templateBody) {
  const tokens = [];
  // 1. Collect quoted string literals inside ${ ... } expressions, ignoring equality operands (`=== 'foo'`).
  for (const exprMatch of templateBody.matchAll(/\$\{([\s\S]*?)\}/g)) {
    const exprWithoutComparisons = exprMatch[1].replace(/(?:===?|!==?)\s*(?:'[^']*'|"[^"]*")/g, '');
    for (const strMatch of exprWithoutComparisons.matchAll(/(?:'([^']*)'|"([^"]*)")/g)) {
      const lit = (strMatch[1] ?? strMatch[2] ?? '').trim();
      for (const tok of lit.split(/\s+/)) {
        if (tok) tokens.push(tok);
      }
    }
  }
  // 2. Collect literal chunks outside ${ ... }.
  const outer = templateBody.replace(/\$\{[\s\S]*?\}/g, ' ');
  for (const tok of outer.split(/\s+/)) {
    if (tok) tokens.push(tok);
  }
  return tokens;
}

function lineNumberAt(text, index) {
  return text.slice(0, index).split('\n').length;
}

function collectUsedCssClasses() {
  const usages = [];
  const sourceFiles = walkFiles(
    SRC_DIR,
    (p) =>
      (p.endsWith('.ts') || p.endsWith('.tsx')) &&
      !p.includes(`${path.sep}__tests__${path.sep}`) &&
      !p.endsWith('.test.ts') &&
      !p.endsWith('.test.tsx'),
  );

  for (const file of sourceFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(FRONTEND_ROOT, file);

    // Match className="..." or className={'...'}
    for (const m of content.matchAll(/className=(?:"([^"]*)"|\{'([^']*)'\}|\{"([^"]*)"\})/g)) {
      const val = m[1] ?? m[2] ?? m[3] ?? '';
      const line = lineNumberAt(content, m.index ?? 0);
      for (const tok of val.trim().split(/\s+/)) {
        if (tok) usages.push({ cls: tok, file: rel, line });
      }
    }

    // Match className={`...`}
    for (const m of content.matchAll(/className=\{`([\s\S]*?)`\}/g)) {
      const line = lineNumberAt(content, m.index ?? 0);
      for (const tok of extractTokensFromTemplate(m[1])) {
        usages.push({ cls: tok, file: rel, line });
      }
    }

    // Match className={[...].filter(Boolean).join(' ')} or variables ending in Class/Classes/cls
    for (const m of content.matchAll(
      /(?:(?:Class|Classes|className)\s*=\s*\[([\s\S]*?)\]|\bcls:\s*(['"])([^'"]+)\2)/g,
    )) {
      const line = lineNumberAt(content, m.index ?? 0);
      if (m[3]) {
        for (const tok of m[3].trim().split(/\s+/)) {
          if (tok) usages.push({ cls: tok, file: rel, line });
        }
      } else if (m[1]) {
        for (const lit of m[1].matchAll(/(?:'([^']*)'|"([^"]*)")/g)) {
          const val = (lit[1] ?? lit[2] ?? '').trim();
          for (const tok of val.split(/\s+/)) {
            if (tok) usages.push({ cls: tok, file: rel, line });
          }
        }
      }
    }
  }
  return usages;
}

const defined = collectDefinedCssClasses();
const usages = collectUsedCssClasses();
const missing = usages.filter((u) => !defined.has(u.cls));

if (missing.length > 0) {
  console.error(
    `CSS class verification failed: ${missing.length} class reference(s) have no matching selector in src/styles/*.css:`,
  );
  for (const item of missing) {
    console.error(`  - ${item.file}:${item.line} -> .${item.cls}`);
  }
  process.exit(1);
}

console.log(`CSS class check passed (${usages.length} static references matched against ${defined.size} selectors).`);
