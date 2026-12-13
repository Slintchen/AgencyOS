import type { FastifyInstance } from "fastify";
import { createRequire } from "node:module";
import { ApiError } from "./platform/errors.js";
import { isOldPath, ownsPath, type AnyModule, type ModuleRegistry } from "./sdk/index.js";

export type PublishedContract = {
  paths: Record<string, Record<string, unknown>>;
};

export class RulesUnavailable extends ApiError {
  constructor(module: Pick<AnyModule, "name">) {
    super(503, "INTERNAL_ERROR", `${module.name}暂不可用，请稍后重试。`);
  }
}

// Fastify's own loader checks for a plugin (Fastify version, required decorators and plugins,
// plugin name), run here inside the module's boundary instead of by the loader, where a failure
// would stop the whole platform. Internal to Fastify 5; package-lock pins the version.
const { registerPlugin } = createRequire(import.meta.url)("fastify/lib/plugin-utils.js") as {
  registerPlugin(this: unknown, plugin: unknown): boolean;
};
// Only these markers stay on the wrapper the loader sees; plugin-meta is checked by the wrapper.
const loaderSymbols = ["skip-override", "fastify.display-name"].map((s) => Symbol.for(s));
// Arguments of each request hook before Fastify's `done`; payload hooks also return a payload.
const requestHooks: Record<string, number> = {
  onRequest: 2,
  preParsing: 3,
  preValidation: 2,
  preHandler: 2,
  preSerialization: 3,
  onError: 3,
  onSend: 3,
  onResponse: 2,
  onTimeout: 2,
  onRequestAbort: 1,
};
const payloadHooks = new Set(["preParsing", "preSerialization", "onSend"]);
const routeMethods = new Set(["get", "head", "post", "put", "delete", "options", "patch", "all"]);
// What `all` registers, as far as an alias is concerned.
const allMethods = ["GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"];
/** The methods, URL and options of a route call: `route(options)` or `get(url, [options,] handler)`. */
function routeCall(prop: string, args: any[]) {
  if (prop === "route") {
    const { url, path, method, ...options } = args[0] ?? {};
    return { methods: [method].flat().map(String), url: url ?? path, options };
  }
  const [url, second, third] = args;
  const options =
    typeof second === "function"
      ? { handler: second }
      : { ...second, ...(typeof third === "function" ? { handler: third } : {}) };
  return { methods: prop === "all" ? allMethods : [prop.toUpperCase()], url, options };
}
// Settings that would apply to every route if a module set them on the app itself.
const appWide = new Set([
  "setErrorHandler",
  "setNotFoundHandler",
  "addContentTypeParser",
  "removeContentTypeParser",
  "removeAllContentTypeParsers",
  "setSchemaErrorFormatter",
  "setReplySerializer",
  "setValidatorCompiler",
  "setSerializerCompiler",
  "setSchemaController",
]);

type Boundary = {
  module: AnyModule;
  /** The platform's app: settings that would reach every route are refused on it. */
  root: unknown;
  fail: (err: unknown) => void;
  failed: () => boolean;
  /** Half of Fastify's plugin timeout, so a hanging plugin fails its module, not the loader. */
  pluginTimeoutMs: number;
  /**
   * The module's onReady hooks, collected while it starts and run as its last start-up step:
   * the module is ready only once they have passed. Hooks added later go to Fastify.
   */
  startup: { open: boolean; onReady: (() => Promise<unknown>)[] };
  /**
   * For a route the module adds (a method and its full URL), the old URL the platform also
   * serves it at as a deprecated alias, if the module moved there from it.
   */
  oldUrl: (method: string, url: string) => string | undefined;
};

const apiPath = (url: string) => {
  const path = url.split("?")[0];
  return path.startsWith("/api/v1/") ? path.slice("/api/v1".length) : null;
};
/** `run` settled, or a rejection after `ms` (0: no limit); `run` is left to finish quietly. */
async function within(run: Promise<unknown>, ms: number, message: string) {
  run.catch(() => {});
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise((_, reject) => {
    if (ms > 0) timer = setTimeout(() => reject(new Error(message)), ms);
  });
  try {
    return await Promise.race([run, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
const isPromiseLike = (value: any): value is PromiseLike<unknown> =>
  !!value && typeof value.then === "function";
// Fastify takes `{ default: plugin }` (a bundled or compiled module) as the plugin itself.
const unbundle = (plugin: any) =>
  plugin && typeof plugin === "object" && typeof plugin.default === "function"
    ? plugin.default
    : plugin;
// Calls that start or stop the server are the platform's alone.
const serverControl = new Set(["ready", "listen", "close"]);
const callback = (run: (done: (err?: unknown, value?: unknown) => void) => unknown) =>
  new Promise<unknown>((resolve, reject) => {
    const result = run((err, value) => (err ? reject(err) : resolve(value))) as
      Promise<unknown> | undefined;
    if (result && typeof result.then === "function") result.then(resolve, reject);
  });

/**
 * The app as one module sees it. Everything the module adds stays inside its boundary:
 * - plugins it registers, at any depth, are checked and run by a wrapper, so a failing check,
 *   plugin or timeout fails only the module (Fastify's loader keeps any plugin error and fails
 *   `ready()` for the whole app, even when the register was awaited and caught);
 * - routes must lie under its prefixes; request hooks run only for requests under them; any of
 *   its hooks stops running once the module has failed (close hooks still run, to clean up);
 * - settings that would apply to every route are refused on the platform's app;
 * - its `after` callbacks and function-form plugin options run inside the boundary too, a plugin
 *   given as an import() promise is encapsulated as Fastify would encapsulate it, and it may
 *   not start or stop the server.
 */
function isolate(target: any, boundary: Boundary): any {
  const { module, fail, failed } = boundary;
  const owns = (url: string | undefined) => {
    const path = url === undefined ? null : apiPath(url);
    return path !== null && ownsPath(module, path);
  };
  const guardPlugin = (plugin: any, parent: any) => {
    const guarded = async (instance: unknown, opts: unknown) => {
      if (failed()) return;
      try {
        const fn = plugin;
        registerPlugin.call(parent, fn);
        const scoped = isolate(instance, boundary);
        const run = fn.length >= 3 ? callback((done) => fn(scoped, opts, done)) : fn(scoped, opts);
        await within(
          Promise.resolve(run),
          boundary.pluginTimeoutMs,
          `A plugin of ${module.id} did not start in time`,
        );
      } catch (err) {
        fail(err);
      }
    };
    // fastify-plugin's encapsulation and display name still apply; its metadata is checked above.
    if (typeof plugin === "function")
      for (const symbol of loaderSymbols)
        if (symbol in plugin) Object.assign(guarded, { [symbol]: plugin[symbol] });
    return guarded;
  };
  const guardHook = (name: string, hook: any) => {
    const arity = requestHooks[name];
    if (arity !== undefined) {
      if (hook.constructor?.name === "AsyncFunction" && hook.length > arity)
        throw new Error(`${module.id}: async ${name} hook must not take a done callback`);
      return function (this: unknown, ...args: any[]) {
        const payload = payloadHooks.has(name) ? args[2] : undefined;
        if (failed() || !owns(args[0]?.url)) return Promise.resolve(payload);
        const own = args.slice(0, arity);
        const result =
          hook.length > arity
            ? callback((done) => hook.call(this, ...own, done))
            : Promise.resolve(hook.apply(this, own));
        return result.then((value) =>
          payloadHooks.has(name) && value !== undefined ? value : payload,
        );
      };
    }
    if (name === "onClose" || name === "preClose")
      return async function (this: unknown, ...args: unknown[]) {
        try {
          const own = name === "onClose" ? args.slice(0, 1) : [];
          await (hook.length > own.length
            ? callback((done) => hook.call(this, ...own, done))
            : hook.apply(this, own));
        } catch (err) {
          fail(err);
        }
      };
    if (name === "onReady" && boundary.startup.open) {
      boundary.startup.onReady.push(() =>
        hook.length >= 1 ? callback((done) => hook.call(target, done)) : hook.call(target),
      );
      return null;
    }
    if (name === "onReady" || name === "onListen")
      return async function (this: unknown) {
        if (failed()) return;
        try {
          await (hook.length >= 1 ? callback((done) => hook.call(this, done)) : hook.call(this));
        } catch (err) {
          fail(err);
        }
      };
    if (name === "onRoute" || name === "onRegister")
      return function (this: unknown, ...args: any[]) {
        if (failed() || (name === "onRoute" && !owns(args[0]?.url))) return;
        try {
          hook.apply(this, args);
        } catch (err) {
          fail(err);
        }
      };
    return hook;
  };
  // Fastify evaluates function-form options (with the plugin's instance) before the plugin runs.
  const guardOptions = (opts: unknown) =>
    typeof opts !== "function"
      ? opts
      : (instance: unknown) => {
          if (failed()) return {};
          try {
            return opts(isolate(instance, boundary));
          } catch (err) {
            fail(err);
            return {};
          }
        };
  // Fastify resolves an import() promise and only then reads the plugin's encapsulation marker.
  // This loader shares its parent's context (skip-override), so the plugin it registers there
  // keeps exactly the encapsulation it would have had.
  const importLoader = (pending: PromiseLike<unknown>, opts: unknown) => {
    // Handled from now on: a failed import is reported when the loader awaits it.
    pending.then(undefined, () => {});
    const loader = async (instance: any) => {
      if (failed()) return;
      try {
        const load = async () => {
          const fn = unbundle(await pending);
          if (!failed()) await instance.register(guardPlugin(fn, instance), opts);
        };
        await within(
          load(),
          boundary.pluginTimeoutMs,
          `A plugin of ${module.id} did not load in time`,
        );
      } catch (err) {
        fail(err);
      }
    };
    return Object.assign(loader, {
      [Symbol.for("skip-override")]: true,
      [Symbol.for("fastify.display-name")]: `${module.id} import()`,
    });
  };
  const guardAfter = (func: any) => async (err: unknown) => {
    if (err) throw err; // not this module's: its own plugins never pass errors on
    if (failed()) return;
    try {
      const run =
        func.length >= 3
          ? callback((done) => func(null, proxy, done))
          : func.length === 2
            ? callback((done) => func(null, done))
            : func(null);
      await within(
        Promise.resolve(run),
        boundary.pluginTimeoutMs,
        `An after callback of ${module.id} timed out`,
      );
    } catch (error) {
      fail(error);
    }
  };
  const checkRoute = (url: unknown) => {
    const full = String(target.prefix ?? "") + String(url ?? "");
    if (!owns(full)) throw new Error(`Module ${module.id} may not serve ${full}`);
    // A module that moved serves its old paths only as aliases of the new ones, which the
    // platform adds; so an old path never answers differently from its new one.
    if (isOldPath(module, apiPath(full)!))
      throw new Error(`Module ${module.id} serves ${full} only as a deprecated alias`);
  };
  // The deprecated alias at the old path of a route the module just added, on the same
  // instance, with the same options and handler.
  const addAlias = (prop: string, args: any[]) => {
    const { methods, url, options } = routeCall(prop, args);
    const prefix = String(target.prefix ?? "");
    const full = prefix + String(url ?? "");
    const kept = methods.flatMap((method) => {
      const old = boundary.oldUrl(method, full);
      return old ? [{ method, old }] : [];
    });
    if (!kept.length) return;
    const old = kept[0].old;
    if (!old.startsWith(prefix))
      throw new Error(`Module ${module.id}: the alias ${old} of ${full} lies outside ${prefix}`);
    target.route({
      ...options,
      method: kept.map((k) => k.method),
      url: old.slice(prefix.length),
    });
  };
  const proxy: any = new Proxy(target, {
    get(t, prop) {
      if (prop === "register")
        return (plugin: unknown, opts?: unknown) => {
          const options = guardOptions(opts);
          const result = isPromiseLike(plugin)
            ? t.register(importLoader(plugin, options))
            : t.register(guardPlugin(unbundle(plugin), t), options);
          return result === t ? proxy : result;
        };
      if (prop === "after")
        return (func?: unknown) => {
          if (typeof func !== "function") return t.after();
          t.after(guardAfter(func));
          return proxy;
        };
      if (typeof prop === "string" && serverControl.has(prop))
        return () => {
          throw new Error(`Module ${module.id} may not call ${prop}: the platform runs the server`);
        };
      if (prop === "addHook")
        return (name: string, hook: unknown) => {
          const guarded = guardHook(name, hook);
          if (guarded) t.addHook(name, guarded);
          return proxy;
        };
      if (typeof prop === "string" && appWide.has(prop) && t === boundary.root)
        return () => {
          throw new Error(`Module ${module.id} may call ${prop} only inside its own plugin`);
        };
      const value = Reflect.get(t, prop, t);
      if (typeof value !== "function") return value;
      return (...args: any[]) => {
        const route = prop === "route" || (typeof prop === "string" && routeMethods.has(prop));
        if (prop === "route") checkRoute(args[0]?.url ?? args[0]?.path);
        else if (route) checkRoute(args[0]);
        const result = value.apply(t, args);
        if (route) addAlias(prop as string, args);
        return result === t ? proxy : result;
      };
    },
  });
  return proxy;
}

/**
 * Which modules are running. A module is ready once its `register` has returned, the plugins it
 * registered have loaded and its onReady hooks have passed; any failure on the way leaves the
 * platform and the other modules running and this module unavailable (503).
 */
export function startedModules(
  app: FastifyInstance,
  oldUrl: (module: AnyModule, method: string, url: string) => string | undefined = () => undefined,
) {
  const started = new Map<string, unknown>();
  const failed = new Set<string>();
  const startups = new Map<string, Boundary["startup"]>();
  const pluginTimeoutMs = Math.floor((app.initialConfig.pluginTimeout ?? 10000) / 2);
  const fail = (module: AnyModule, err: unknown) => {
    started.delete(module.id);
    if (failed.has(module.id)) return;
    failed.add(module.id);
    app.log.error({ err, module: module.id }, "Rules module did not initialize");
  };
  return {
    ready: (module: AnyModule) => started.has(module.id),
    // Data-only packages have no code, routes, register hooks or plugins to run.
    activatePackage(id: string) {
      started.set(id, {});
    },
    /** The module's instance; a 503 naming the module when it is not running. */
    require(module: AnyModule): unknown {
      if (!started.has(module.id)) throw new RulesUnavailable(module);
      return started.get(module.id);
    },
    /** The app to hand this module. */
    appFor(module: AnyModule): FastifyInstance {
      const startup = { open: true, onReady: [] };
      startups.set(module.id, startup);
      return isolate(app, {
        module,
        root: app,
        fail: (err) => fail(module, err),
        failed: () => failed.has(module.id),
        pluginTimeoutMs,
        startup,
        oldUrl: (method, url) => oldUrl(module, method, url),
      });
    },
    /** Starts the modules at once: register, plugins, onReady hooks; then marks each ready. */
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
      await Promise.all(
        modules.map(async (module, i) => {
          const startup = startups.get(module.id);
          for (const hook of startup?.onReady ?? []) {
            if (failed.has(module.id)) break;
            try {
              await within(hook(), pluginTimeoutMs, `An onReady hook of ${module.id} timed out`);
            } catch (err) {
              fail(module, err);
            }
          }
          if (startup) startup.open = false;
          const result = results[i];
          if (result && !failed.has(module.id)) started.set(module.id, result.instance);
        }),
      );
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
