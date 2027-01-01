import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { parse, compileStyle } from "@vue/compiler-sfc";
import postcss from "postcss";

test("role palette and active drawer styling stay scoped to the drawer", () => {
  const filename = "src/components/Navigation/NavDrawer.vue";
  const { descriptor } = parse(readFileSync(filename, "utf8"));
  const result = compileStyle({ source: descriptor.styles[0].content,
    filename, id: "data-v-drawer-test", scoped: true });
  assert.deepEqual(result.errors, []);
  const root = postcss.parse(result.code);
  let active = false;
  const palettes = new Set();
  root.walkRules(rule => {
    assert.notEqual(rule.selector.trim(), ".v-theme--light");
    if (rule.selector.includes(".app-nav-drawer--patient")) palettes.add("patient");
    if (rule.selector.includes(".app-nav-drawer--psychologist")) palettes.add("psychologist");
    if (rule.selector.includes(".app-nav-drawer") && rule.selector.includes(".v-list-item--active") &&
        rule.nodes.some(node => node.prop === "background" && node.value === "var(--drawer-active-bg)")) active = true;
  });
  assert.deepEqual([...palettes].sort(), ["patient", "psychologist"]);
  assert.equal(active, true);
});
