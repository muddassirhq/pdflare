// In-memory Store, for tests and local runs.

import type { App, AppFont, Store } from "./apps.ts";

export function memoryStore(): Store {
  const apps = new Map<string, App>();
  const use = new Map<string, Map<string, number>>();
  const fonts = new Map<string, Map<string, { font: AppFont; data: Uint8Array }>>();
  return {
    async list() {
      return [...apps.values()].map((a) => ({ ...a }));
    },
    async get(name) {
      const a = apps.get(name);
      return a ? { ...a } : null;
    },
    async byKeyHash(hash) {
      const a = [...apps.values()].find((x) => x.keyHash === hash);
      return a ? { ...a } : null;
    },
    async put(app) {
      apps.set(app.name, { ...app });
    },
    async remove(name) {
      apps.delete(name);
      use.delete(name);
      fonts.delete(name);
    },
    async bump(name, day) {
      const days = use.get(name) ?? new Map<string, number>();
      days.set(day, (days.get(day) ?? 0) + 1);
      use.set(name, days);
    },
    async usage(name, month) {
      return Object.fromEntries([...(use.get(name) ?? [])].filter(([d]) => d.startsWith(month + "-")));
    },
    async fonts(name) {
      return [...(fonts.get(name)?.values() ?? [])].map((f) => ({ ...f.font })).sort((a, b) => a.file.localeCompare(b.file));
    },
    async fontData(name, file) {
      return fonts.get(name)?.get(file)?.data ?? null;
    },
    async putFont(name, font, data) {
      const m = fonts.get(name) ?? new Map();
      m.set(font.file, { font: { ...font }, data });
      fonts.set(name, m);
    },
    async removeFont(name, file) {
      fonts.get(name)?.delete(file);
    },
  };
}
