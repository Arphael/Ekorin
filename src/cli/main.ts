// ekorin CLI entry: dispatches to the command modules. `run` is in-process so tests can drive it.
import { CliError, type Io } from './workspace.ts';
import { doctor, setup } from './commands/setup.ts';
import { init } from './commands/init.ts';
import { source } from './commands/source.ts';
import { install } from './commands/install.ts';
import { contract } from './commands/contract.ts';
import { verify } from './commands/verify.ts';
import { examples } from './commands/examples.ts';
import { brief } from './commands/brief.ts';
import { compose, preview, render, scene } from './commands/compose.ts';
import { check, cut, history } from './commands/cut.ts';
import { pack } from './commands/pack.ts';
import { kit } from './commands/kit.ts';
import { variant } from './commands/variant.ts';
import { layer } from './commands/layer.ts';
import { skill } from './commands/skill.ts';
import { studio } from './commands/studio.ts';

export const USAGE = `Usage: ekorin <command>

  setup                                      install FFmpeg and Chromium in Ekorin's own folder
  doctor                                     what is missing to run Ekorin, and how to get it
  init <project>/<film> [--dir <path>]       create a film in projects/<project>/films/<film>
  source <repo> <ref> [--package <path>]     extract the frontend at <ref> into target/
         [--dev-command <cmd>] [--dev-url <url>]
  source --restore [<repo>]                  target/ again, at the commit in source.json
  brief check [--render]                     validate brief.md (--render: pending decisions fail)
  install [--ignore-scripts]                 install target/ dependencies (runs the repo's install scripts unless skipped)
  contract infer|show|approve <route>        simulated API contract of a route
  verify <route>                             run routes/<route>/steps.json against the simulated API
  compose <route> [--force]                  initial composition/timeline.json from the route's steps
  compose <route> --template <launch|spotlight|steps>  a film from composition/story.json, its pieces measured in the app
  compose diff --since-agent [--json]        what changed (by id) since the agent's last commit
  compose reframe                            the composition in the brief's new format, to be framed again
  compose apply <ops.json>                   the agent's edits as operations; exit 3 on conflict
  scene new <intro|text|outro> <id>          free scene composition/scenes/<id>.html from a template
  layer convert <id>                         a live layer to editable shapes (fidelity guard SSIM >= 0.99)
  preview [--port <n>]                       serve the composition for the browser (Ctrl+C stops)
  render --preview [--fps <n>] [--workers <n>] [--name <x>]   MP4 in film/previews/
  studio [--port <n>]                        Ekorin Studio, the composition editor (127.0.0.1:47817)
  check                                      automatic checks (doc 02 §7) on the composition's keyframes
  cut [--workers <n>]                        versioned cut film/vNNN/ when brief, evidence and checks pass
  history                                    HISTORY.md: what changed in each cut
  kit                                        cover, stills, subtitles, loop and texts of the last cut, in film/vNNN/kit/
  variant <film> --format <9:16|16:9|1:1|4:5> [--platforms <a,b>] [--template <name>]   the same story in another frame
  pack                                       zip of the film with its last cut, to deliver it or go on elsewhere
  skill install <claude|codex> [--project <folder>] [--force]   teach an agent to make films with Ekorin
  examples export <name> <dir> [--route a|b|c|all]
`;

const COMMANDS: Record<string, (args: string[], io: Io) => Promise<number> | number> = {
  setup, doctor, init, source, install, contract, verify, examples, brief, compose, scene, layer, studio, preview, render, check, cut, history, kit, pack, variant, skill,
};

export async function run(argv: string[], io: Io): Promise<number> {
  const [name, ...args] = argv;
  if (!name || name === '--help' || name === '-h' || name === 'help') { io.log(USAGE); return name ? 0 : 1; }
  const cmd = COMMANDS[name];
  if (!cmd) { io.error(`unknown command "${name}"\n\n${USAGE}`); return 1; }
  try {
    return await cmd(args, io);
  } catch (e) {
    if (e instanceof CliError || (e as { code?: string }).code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
      io.error(`ekorin ${name}: ${(e as Error).message}`);
      return 1;
    }
    throw e;
  }
}
