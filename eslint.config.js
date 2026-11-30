// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ["dist/*", "node_modules.*/**"],
  },
  {
    files: ["scripts/test-*.cjs"],
    languageOptions: { globals: { __dirname: "readonly" } },
    // Node fixtures drive hooks through their own runtime rather than a React renderer.
    rules: { "react-hooks/rules-of-hooks": "off" },
  },
]);
