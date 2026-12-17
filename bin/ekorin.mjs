#!/usr/bin/env node
// Runs the TypeScript sources directly (Node 24 strips types). A published package needs a JS build,
// because Node does not strip types under node_modules.
import { run } from '../src/cli/main.ts';

process.exitCode = await run(process.argv.slice(2), {
  cwd: process.cwd(),
  log: (s) => console.log(s),
  error: (s) => console.error(s),
});
