import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { resolve } from 'node:path';
const root = process.cwd();
export default defineConfig({ plugins:[vue()], resolve: { alias: [
  {find: /^firebase\/functions$/, replacement: resolve(root, 'tests/help-menu-fixture/functions.js')},
  {find: /^firebase\/firestore$/, replacement: resolve(root, 'tests/help-menu-fixture/firestore.js')},
  {find: /^@\/plugins\/Firebase\/(firebase|firestore)(\.js)?$/, replacement: resolve(root, 'tests/help-menu-fixture/firebase.js')},
  {find: '@', replacement: resolve(root, 'src')},
]}});
