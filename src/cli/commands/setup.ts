// ekorin setup and ekorin doctor: the programs Ekorin needs besides Node and Git (src/tools.ts).
import { ffmpegAvailable, installChromium, installFfmpeg, tools } from '../../tools.ts';
import { CliError, type Io } from '../workspace.ts';

export async function setup(_args: string[], io: Io): Promise<number> {
  try {
    if (process.platform === 'win32' && !ffmpegAvailable()) {
      io.log('Downloading FFmpeg (about 260 MB)...');
      await installFfmpeg();
    }
    io.log('Checking Chromium...');
    installChromium();
  } catch (e) { throw new CliError((e as Error).message); }
  return doctor([], io);
}

export async function doctor(_args: string[], io: Io): Promise<number> {
  const all = await tools();
  io.log(`ok       Node ${process.versions.node}`);
  for (const t of all) io.log(t.ok ? `ok       ${t.name}` : `missing  ${t.name}: ${t.fix}`);
  return all.every((t) => t.ok) ? 0 : 1;
}
