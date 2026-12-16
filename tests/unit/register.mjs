// Loaded with `node --import ./tests/unit/register.mjs --test ...` (see the
// test:unit script in package.json). It lets the tests import the app's own
// TypeScript from src/lib, with no build step and no extra packages.
import { register } from "node:module";

// Months, due dates and interest days are worked out in local time, as in
// the users' browsers in India (no daylight saving), so the results don't
// depend on the machine running the tests.
process.env.TZ = "Asia/Kolkata";

register("./ts-hooks.mjs", import.meta.url);
