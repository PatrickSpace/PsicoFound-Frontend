import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { parse, compileStyle } from "@vue/compiler-sfc";
import postcss from "postcss";

test("patient active styling never becomes a global light-theme rule", () => {
  const filename = "src/components/Navigation/NavDrawer.vue";
  const { descriptor } = parse(readFileSync(filename, "utf8"));
  const result = compileStyle({ source: descriptor.styles[0].content,
    filename, id: "data-v-drawer-test", scoped: true });
  assert.deepEqual(result.errors, []);
  const root = postcss.parse(result.code);
  let patientRule = false;
  root.walkRules(rule => {
    assert.notEqual(rule.selector.trim(), ".v-theme--light");
    if (rule.selector.includes(".app-nav-drawer--patient") &&
        rule.selector.includes(".v-list-item--active") &&
        rule.nodes.some(node => node.prop === "background" && node.value.includes("#edfaf4"))) {
      patientRule = true;
    }
  });
  assert.equal(patientRule, true);
});
