/**
 * Enforce the mechanical rules of DESIGN.md in the renderer: the 0.25rem (4px) grid, the
 * type scale and case, role colour tokens, radii and depth, and each theme's palette.
 *
 * Tailwind generates any multiple of `--spacing`, fractions included (`p-1.5` is 6px), and
 * every palette colour, so the theme alone cannot keep components in the design language;
 * this catches what it lets through.
 */

import { readdirSync, readFileSync } from "node:fs";
import { extname, join, relative } from "node:path";

import { themeProblems } from "./palettes.ts";

const projectRoot = join(import.meta.dirname, "..");
const rendererRoot = join(projectRoot, "src");
const themeRoot = join(rendererRoot, "theme");

const SPACING_UTILITY =
  "-?(?:p|px|py|ps|pe|pt|pr|pb|pl|m|mx|my|ms|me|mt|mr|mb|ml|gap|gap-x|gap-y|space-x|space-y|w|h|size|min-w|min-h|max-w|max-h|top|right|bottom|left|inset|inset-x|inset-y|translate-x|translate-y|basis|scroll-m|scroll-p)";

interface Rule {
  /** A directory under src where the pattern is fine. */
  allowedIn?: string;
  pattern: RegExp;
  /** Return a message when the match is off-grid, or null when it is fine. */
  check: (match: RegExpExecArray) => string | null;
}

const offGrid = (px: number) => px % 4 !== 0;

const classRules: Rule[] = [
  {
    check: (m) => `fractional spacing \`${m[0]}\` is off the 4px grid`,
    pattern: new RegExp(`(?<![\\w-])${SPACING_UTILITY}-\\d+\\.\\d+(?![\\w.])`, "g"),
  },
  {
    check: (m) => (offGrid(Number(m[1])) ? `\`${m[0]}\` is off the 4px grid` : null),
    pattern: new RegExp(`(?<![\\w-])${SPACING_UTILITY}-\\[(\\d+)px\\]`, "g"),
  },
  {
    check: (m) => `\`${m[0]}\`: use the type scale (text-xs … text-xl)`,
    pattern: /(?<![\w-])text-\[\d+(?:\.\d+)?(?:px|rem)\]/g,
  },
  {
    check: (m) => `\`${m[0]}\`: use leading-<n> so the line-height lands on the grid`,
    pattern: /(?<![\w-])leading-(?:none|tight|snug|normal|relaxed|loose)(?![\w-])/g,
  },
  {
    check: (m) => (offGrid(Number(m[1])) ? `icon \`${m[0]}\` is off the 4px grid` : null),
    pattern: /\bsize=\{(\d+)\}/g,
  },
];

const PALETTE =
  "white|black|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
const COLOR_UTILITY =
  "bg|text|border|border-[trblxy]|from|via|to|ring|outline|fill|stroke|caret|decoration|divide|placeholder";

const designRules: Rule[] = [
  {
    check: (m) => `\`${m[0]}\`: size in units; page columns are max-w-180 (DESIGN.md: Density)`,
    pattern: /(?<![\w-])max-w-(?:\d?xs|sm|md|lg|\d?xl|prose)(?![\w-])/g,
  },
  {
    allowedIn: join("components", "layout"),
    check: () => "`app-titlebar`: use layout/SidebarFrame (DESIGN.md: Layout)",
    pattern: /(?<![\w-])app-titlebar(?![\w-])/g,
  },
  {
    check: () =>
      "`<select>`: use ui/Select; native menus are drawn by the OS (DESIGN.md: Components)",
    pattern: /<select\b/g,
  },
  {
    check: (m) =>
      `\`${m[0]}\`: rounded (controls), rounded-lg (floating layers) or rounded-full (dots and avatars) only (DESIGN.md: Shape)`,
    // Sides and corners of the allowed radii are fine: `rounded-l`, `rounded-t-lg`.
    pattern:
      /(?<![\w-])rounded-(?!(?:(?:[tb][lr]|[tblr])(?:-(?:lg|full))?|lg|full)(?![\w-]))[a-z0-9-]+/g,
  },
  {
    check: (m) => `\`${m[0]}\`: the system sans for UI, font-mono for code (DESIGN.md: Type)`,
    pattern: /(?<![\w-])font-serif(?![\w-])/g,
  },
  {
    check: (m) => `\`${m[0]}\`: font-normal, font-medium or font-semibold only (DESIGN.md: Type)`,
    pattern: /(?<![\w-])font-(?:thin|extralight|light|bold|extrabold|black)(?![\w-])/g,
  },
  {
    check: (m) => `\`${m[0]}\`: the scale ends at text-xl (DESIGN.md: Type)`,
    pattern: /(?<![\w-])(?:[a-z]+:)?text-(?:[2-9]xl|2xs)(?![\w-])/g,
  },
  {
    check: (m) => `\`${m[0]}\`: sentence case, no letter-spacing (DESIGN.md: Type)`,
    pattern: /(?<![\w-])(?:uppercase|tracking-[a-z0-9[\].-]+)(?![\w-])/g,
  },
  {
    check: (m) =>
      `\`${m[0]}\`: themes own light and dark; components use role tokens (DESIGN.md: Themes)`,
    pattern: /(?<![\w-])(?:dark:|scheme-[a-z-]+)/g,
  },
  {
    check: (m) => `\`${m[0]}\`: use a role colour token (DESIGN.md: Tokens)`,
    pattern: /(?<![\w-])[a-z-]+-\[(?:#|rgb|hsl|oklch|color-mix)[^\]]*\]/g,
  },
  {
    check: (m) => `\`${m[0]}\`: use a role colour token (DESIGN.md: Tokens)`,
    pattern: new RegExp(`(?<![\\w-])(?:${COLOR_UTILITY})-(?:${PALETTE})(?:-\\d+)?(?![\\w-])`, "g"),
  },
  {
    check: (m) =>
      `\`${m[0]}\`: shadow-overlay on floating layers only (DESIGN.md: Shape and depth)`,
    pattern: /(?<![\w-])shadow(?!-overlay(?![\w-]))(?:-[\w[\]().,/#-]+)?(?![\w-])/g,
  },
];

const cssRules: Rule[] = [
  {
    // 1px and 2px are hairlines and accent edges; 0px is nothing.
    check: (m) => {
      const px = Number(m[1]);
      return px > 2 && offGrid(px) ? `\`${m[0]}\` is off the 4px grid` : null;
    },
    pattern: /(?<![\w.#-])(\d+)px\b/g,
  },
];

function* sourceFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      yield* sourceFiles(path);
    } else if ([".ts", ".tsx", ".css"].includes(extname(entry.name))) {
      yield path;
    }
  }
}

function lineOf(text: string, index: number): number {
  return text.slice(0, index).split("\n").length;
}

const problems: string[] = themeProblems();
for (const file of sourceFiles(rendererRoot)) {
  const text = readFileSync(file, "utf8");
  // index.css and theme/ define the tokens, so only the grid applies there.
  const definesTokens = extname(file) === ".css" || file.startsWith(themeRoot);
  const rules = definesTokens
    ? [...(extname(file) === ".css" ? cssRules : []), ...classRules]
    : [...classRules, ...designRules];
  for (const rule of rules) {
    if (rule.allowedIn && file.startsWith(join(rendererRoot, rule.allowedIn))) continue;
    for (const match of text.matchAll(rule.pattern)) {
      const message = rule.check(match as RegExpExecArray);
      if (message) {
        problems.push(`${relative(projectRoot, file)}:${lineOf(text, match.index)}  ${message}`);
      }
    }
  }
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  console.error(`\ncheck-design: ${problems.length} violation(s) of DESIGN.md`);
  process.exit(1);
}
console.log("check-design: ok");
