import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { fileURLToPath, URL } from "node:url";
const local = path => fileURLToPath(new URL(path, import.meta.url));
export default defineConfig({
  root: local("./admin"),
  envDir: local("./"),
  publicDir: false,
  plugins: [vue()],
  resolve: { alias: [
    { find: "@/components/Layout/Layoutmain.vue", replacement: local("./src/admin/AdminLayout.vue") },
    { find: /^@\/services\/adminService(?:\.js)?$/, replacement: local("./src/admin/adminService.js") },
    { find: /^@\/services\/paymentService(?:\.js)?$/, replacement: local("./src/admin/paymentService.js") },
    { find: "@", replacement: local("./src") }
  ] },
  build: {outDir: local("./dist-admin"), emptyOutDir:true, sourcemap:false}
});
