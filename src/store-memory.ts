// In-memory Store, for tests and local runs.

import type { App, Store } from "./apps.ts";

export function memoryStore(): Store {
  const apps = new Map<string, App>();
  const use = new Map<string, Map<string, number>>();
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
    },
    async bump(name, day) {
      const days = use.get(name) ?? new Map<string, number>();
      days.set(day, (days.get(day) ?? 0) + 1);
      use.set(name, days);
    },
    async usage(name, month) {
      return Object.fromEntries([...(use.get(name) ?? [])].filter(([d]) => d.startsWith(month + "-")));
    },
  };
}
