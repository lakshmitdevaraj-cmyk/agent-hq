// UAT round 4, B4: the grey secondary text (tokens --fg2 and --muted) is easy to read on every plain surface, light and dark.
// 4.5:1 is the asked-for minimum; the old greys already reached it and were still hard to read, so the bar here is 7:1.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../../../src/app.css", import.meta.url), "utf8");
const blocks = {
  light: css.match(/\n:root \{([\s\S]*?)\n\}/)[1],
  "dark (system)": css.match(/:root:not\(\[data-theme="light"\]\) \{([\s\S]*?)\n  \}/)[1],
  "dark (chosen)": css.match(/\n:root\[data-theme="dark"\] \{([\s\S]*?)\n\}/)[1],
};
const token = (block, name) => block.match(new RegExp(`--${name}: (\\d+) (\\d+) (\\d+);`)).slice(1).map(Number);
const lum = (rgb) => rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

for (const [theme, block] of Object.entries(blocks)) {
  test(`${theme}: secondary text on page, card and inset is at least 7:1, and stays quieter than the main text`, () => {
    for (const bg of ["page", "card", "inset"]) {
      for (const fg of ["fg2", "muted"]) assert.ok(ratio(token(block, fg), token(block, bg)) >= 7, `--${fg} on --${bg}: ${ratio(token(block, fg), token(block, bg)).toFixed(2)}`);
      const [main, second, third] = ["fg", "fg2", "muted"].map((n) => ratio(token(block, n), token(block, bg)));
      assert.ok(main > second && second > third, `order on --${bg}`);
    }
  });
}
