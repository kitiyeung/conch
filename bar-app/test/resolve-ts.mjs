// Lets node --test load the app's extensionless TypeScript imports ("./wrap" -> "./wrap.ts") and the "@shared/*"
// alias from tsconfig.json ("@shared/address" -> "../shared/address.ts").
import { register } from "node:module";

const shared = new URL("../shared/", import.meta.url).href;

register(
  "data:text/javascript," +
    encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier.startsWith("@shared/")) specifier = ${JSON.stringify(shared)} + specifier.slice(8);
  try {
    return await next(specifier, context);
  } catch (err) {
    if (/^(\\.|file:)/.test(specifier) && !specifier.endsWith(".ts")) return next(specifier + ".ts", context);
    throw err;
  }
}`),
);
