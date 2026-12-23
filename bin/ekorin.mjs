#!/usr/bin/env node
// Runs the TypeScript sources directly (Node 24 strips types). A published package needs a JS build,
// because Node does not strip types under node_modules.
if (Number(process.versions.node.split('.')[0]) < 24) {
  console.error(`ekorin needs Node 24 or later (this is ${process.versions.node}): https://nodejs.org`);
  process.exit(1);
}
const { run } = await import('../src/cli/main.ts').catch((e) => {
  if (e.code !== 'ERR_MODULE_NOT_FOUND' || !/Cannot find package/.test(e.message)) throw e;
  console.error('ekorin: its dependencies are not installed: run "npm run setup" in the Ekorin folder');
  process.exit(1);
});

process.exitCode = await run(process.argv.slice(2), {
  cwd: process.cwd(),
  log: (s) => console.log(s),
  error: (s) => console.error(s),
});
