// ekorin variant <film> --format <f>: a sibling of this film, told by the same story in another frame. Its
// pieces are measured and placed again in the app; nothing is cropped from the MP4.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { CliError, findWorkspace, startHistory, type Io } from '../workspace.ts';
import { PLATFORMS, parseBrief, setInBrief } from '../../brief/brief.ts';
import { FORMATS } from '../../compose/reframe.ts';
import { STORY_TEMPLATES, type StoryTemplate } from '../../compose/story.ts';
import { compose } from './compose.ts';

const KEPT = ['brief.md', 'source.json', '.gitignore', 'routes', 'assets', 'audio', 'projection', 'composition/story.json', 'composition/index.html', 'composition/styles.css'];

export async function variant(args: string[], io: Io): Promise<number> {
  const { values, positionals: [name] } = parseArgs({ args, allowPositionals: true, options: { format: { type: 'string' }, platforms: { type: 'string' }, template: { type: 'string' } } });
  if (!name || !values.format) throw new CliError('usage: ekorin variant <new film> --format <9:16|16:9|1:1|4:5> [--platforms <a,b>] [--template <name>]');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new CliError('the new film: lowercase letters, digits and dashes');
  const size = Object.hasOwn(FORMATS, values.format) ? FORMATS[values.format] : null;
  if (!size) throw new CliError(`--format: one of ${Object.keys(FORMATS).join(', ')}`);
  const platforms = values.platforms?.split(',').map((p) => p.trim()).filter(Boolean), unknown = platforms?.filter((p) => !PLATFORMS.includes(p)) ?? [];
  if (unknown.length) throw new CliError(`--platforms: ${unknown.join(', ')} is not one of ${PLATFORMS.join(', ')}`);

  const ws = findWorkspace(io.cwd), storyFile = join(ws, 'composition', 'story.json');
  if (!existsSync(storyFile)) throw new CliError('a variant needs composition/story.json: this film has no story to tell in another frame (ekorin compose reframe changes the frame of a film made by hand)');
  const story = JSON.parse(readFileSync(storyFile, 'utf8')) as { route: string; template?: string }, template = values.template ?? story.template;
  if (!template || !STORY_TEMPLATES.includes(template as StoryTemplate)) throw new CliError(`--template: one of ${STORY_TEMPLATES.join(', ')}`);
  const dir = join(dirname(ws), name);
  if (existsSync(dir)) throw new CliError(`${dir} already exists`);

  mkdirSync(join(dir, 'composition'), { recursive: true });
  try {
    for (const f of KEPT) if (existsSync(join(ws, f))) cpSync(join(ws, f), join(dir, f), { recursive: true });
    const brief = join(dir, 'brief.md'), text = readFileSync(brief, 'utf8'), had = (parseBrief(text).data as { campaign?: { platforms?: unknown } } | null)?.campaign?.platforms;
    const moved = platforms && JSON.stringify(platforms) !== JSON.stringify(had);
    writeFileSync(brief, setInBrief(text, [
      [['video', 'format'], values.format], [['video', 'resolution'], size], [['decisions', 'video.format'], 'pending'], [['decisions', 'video.resolution'], 'pending'],
      ...(moved ? [[['campaign', 'platforms'], platforms], [['decisions', 'campaign.platforms'], 'pending']] as [string[], unknown][] : []),
    ]));
    startHistory(dir, `variant of ${basename(ws)} in ${values.format}`);
  } catch (e) { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); throw e; }
  io.log(`Created ${dir}, from the story of ${basename(ws)}${platforms ? '' : ', for the same platforms'}. What was changed by hand in ${basename(ws)}'s composition does not come along.`);

  // The same app, installed as it is here: nothing is downloaded and none of its scripts run.
  const next = `cd ${dir}, then ekorin source --restore, ekorin install and ekorin compose ${story.route} --template ${template}`;
  try { cpSync(join(ws, 'target'), join(dir, 'target'), { recursive: true, verbatimSymlinks: true }); }
  catch (e) {
    rmSync(join(dir, 'target'), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    io.log(`The app could not be copied (${(e as Error).message.split('\n')[0]}). To finish it: ${next}`);
    return 1;
  }
  try { await compose([story.route, '--template', template], { ...io, cwd: dir }); }
  catch (e) { throw e instanceof CliError ? new CliError(`the film is in ${dir}, but not composed yet: ${e.message}`) : e; }
  io.log('Its format is pending in brief.md: ekorin cut waits until it is confirmed or delegated.');
  return 0;
}
