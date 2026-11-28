import type { FastifyInstance } from "fastify";
import { ApiError } from "./platform/errors.js";
import type { AnyModule, ModuleRegistry } from "./sdk/index.js";

export type PublishedContract = {
  paths: Record<string, Record<string, unknown>>;
};

export class RulesUnavailable extends ApiError {
  constructor(module: Pick<AnyModule, "name">) {
    super(503, "INTERNAL_ERROR", `${module.name}暂不可用，请稍后重试。`);
  }
}

const pluginSymbols = ["skip-override", "fastify.display-name", "plugin-meta"].map((s) =>
  Symbol.for(s),
);

/**
 * The app as one module sees it. Plugins it registers (at any depth) and its onReady hooks run
 * inside the module's boundary: a failure there is reported with `fail` and never reaches
 * Fastify's loader, which would otherwise fail `ready()` for the whole platform. Once the
 * module has failed, its plugins and hooks that have not run yet are skipped.
 */
function isolate(target: any, fail: (err: unknown) => void, failed: () => boolean): any {
  const callback = (run: (done: (err?: unknown) => void) => unknown) =>
    new Promise<void>((resolve, reject) => {
      const result = run((err) => (err ? reject(err) : resolve())) as Promise<unknown> | undefined;
      if (result && typeof result.then === "function") result.then(() => resolve(), reject);
    });
  const guardPlugin = (plugin: any) => {
    const guarded = async (instance: unknown, opts: unknown) => {
      if (failed()) return;
      try {
        // A plugin given as an import() promise loses fastify-plugin's skip-override here.
        const fn =
          typeof plugin === "function" ? plugin : ((await plugin).default ?? (await plugin));
        const scoped = isolate(instance, fail, failed);
        await (fn.length >= 3 ? callback((done) => fn(scoped, opts, done)) : fn(scoped, opts));
      } catch (err) {
        fail(err);
      }
    };
    // fastify-plugin's markers decide encapsulation, name and version checks; keep them.
    if (typeof plugin === "function")
      for (const symbol of pluginSymbols)
        if (symbol in plugin) Object.assign(guarded, { [symbol]: plugin[symbol] });
    return guarded;
  };
  const guardHook = (hook: any) =>
    async function (this: unknown) {
      if (failed()) return;
      try {
        await (hook.length >= 1 ? callback((done) => hook.call(this, done)) : hook.call(this));
      } catch (err) {
        fail(err);
      }
    };
  const proxy: any = new Proxy(target, {
    get(t, prop) {
      if (prop === "register")
        return (plugin: unknown, opts?: unknown) => {
          const result = t.register(guardPlugin(plugin), opts);
          return result === t ? proxy : result;
        };
      if (prop === "addHook")
        return (name: string, hook: unknown) => {
          t.addHook(name, name === "onReady" ? guardHook(hook) : hook);
          return proxy;
        };
      const value = Reflect.get(t, prop, t);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        const result = value.apply(t, args);
        return result === t ? proxy : result;
      };
    },
  });
  return proxy;
}

/**
 * Which modules are running. A module is ready once its `register` has returned and the plugins
 * it registered have loaded; any failure on the way, or later in one of its onReady hooks,
 * leaves the platform and the other modules running and this module unavailable (503).
 */
export function startedModules(app: FastifyInstance) {
  const started = new Map<string, unknown>();
  const failed = new Set<string>();
  const fail = (module: AnyModule, err: unknown) => {
    started.delete(module.id);
    if (failed.has(module.id)) return;
    failed.add(module.id);
    app.log.error({ err, module: module.id }, "Rules module did not initialize");
  };
  return {
    ready: (module: AnyModule) => started.has(module.id),
    /** The module's instance; a 503 naming the module when it is not running. */
    require(module: AnyModule): unknown {
      if (!started.has(module.id)) throw new RulesUnavailable(module);
      return started.get(module.id);
    },
    /** The app to hand this module. */
    appFor: (module: AnyModule): FastifyInstance =>
      isolate(
        app,
        (err) => fail(module, err),
        () => failed.has(module.id),
      ),
    /** Starts the modules at once and marks each ready once it and its plugins have loaded. */
    async start(modules: readonly AnyModule[], register: (module: AnyModule) => Promise<unknown>) {
      const results = await Promise.all(
        modules.map(async (module) => {
          try {
            return { instance: await register(module) };
          } catch (err) {
            fail(module, err);
            return null;
          }
        }),
      );
      // Loads every plugin the modules registered. Guarded, a failing one only fails its module.
      await app.after();
      modules.forEach((module, i) => {
        const result = results[i];
        if (result && !failed.has(module.id)) started.set(module.id, result.instance);
      });
    },
  };
}

const httpMethods = ["GET", "POST", "PATCH", "PUT", "DELETE"] as const;

// Initialization may stop after some handlers were attached. All such handlers are gated,
// and any contracted routes that were never attached get the same unavailable response.
export function registerUnavailableRoutes(
  app: FastifyInstance,
  contract: PublishedContract,
  registry: ModuleRegistry,
  ready: (module: AnyModule) => boolean,
) {
  for (const [path, operations] of Object.entries(contract.paths)) {
    const url = "/api/v1" + path.replace(/\{([^}]+)\}/g, ":$1");
    const module = registry.forRoute(url);
    if (!module || ready(module)) continue;
    for (const method of httpMethods) {
      if (Object.hasOwn(operations, method.toLowerCase()) && !app.hasRoute({ method, url }))
        app.route({
          method,
          url,
          async handler() {
            throw new RulesUnavailable(module);
          },
        });
    }
  }
}
