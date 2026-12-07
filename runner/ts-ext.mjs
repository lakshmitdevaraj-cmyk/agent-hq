// Lets Node load the app's lib/ files directly (the runner and the tests). They use extensionless relative imports
// ("./blobs"), which esbuild (the Netlify build) resolves but Node's own loader does not; this adds ".ts" when the
// plain name is not found. Must be imported (and finished) BEFORE anything that pulls in lib/ files: load those with a dynamic import() after it.
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    try { return next(specifier, context); } catch (e) {
      if (e?.code === "ERR_MODULE_NOT_FOUND" && /^\.\.?\//.test(specifier) && !/\.[cm]?[jt]s$/.test(specifier)) return next(`${specifier}.ts`, context);
      throw e;
    }
  },
});
