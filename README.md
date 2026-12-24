# Ekorin

Turns the working interface of a web app into an editable film. Ekorin runs the real app, checks that each step of the story works, and composes the film from its real pieces: titles, movement, light and transitions. You edit it in Ekorin Studio, in the browser, or in a JSON file.

Status: in development, tested on Windows only.

## What you need

- Windows 10 or 11
- [Node.js](https://nodejs.org) 24 or later
- [Git](https://git-scm.com)
- About 1.5 GB of free disk space

The rest is installed inside Ekorin's folder: FFmpeg, Chromium and the packages. An FFmpeg or a browser you already have is neither used nor changed.

## Set up

```powershell
git clone https://github.com/Arphael/Ekorin.git
cd Ekorin
npm run setup
npm link
```

`npm run setup` downloads FFmpeg and Chromium into `.tools/` and ends with a list of what is ready. `npm link` lets you type `ekorin` in any folder; without it, write `node <Ekorin's folder>\bin\ekorin.mjs` instead. `ekorin doctor` tells you at any time if something is missing.

If PowerShell answers that running scripts is disabled, write `npm.cmd` and `ekorin.cmd` instead of `npm` and `ekorin`.

## Your first film

This makes a film of Weekly Schedule, one of the two example apps. Run it from Ekorin's folder.

1. Create the film and bring in the app:

   ```powershell
   ekorin init weekly/first-film
   cd projects\weekly\films\first-film
   ekorin source ..\..\repo.bundle route-a/v1.0
   ekorin install
   ```

2. Copy the story of the example: its steps, and the data the app will receive instead of calling a server.

   ```powershell
   Copy-Item -Recurse ..\..\..\..\examples\weekly-schedule-react\contracts\route-a\v1.0 routes\route-a
   ekorin contract show route-a
   ekorin contract approve route-a
   ```

3. Check that every step works in the real app:

   ```powershell
   ekorin verify route-a
   ```

4. Compose the film and render a preview:

   ```powershell
   ekorin compose route-a
   ekorin render --preview
   ```

   The film is in `film\previews`. It is a plain walk through the app: the starting point to edit.

5. Edit it in Studio. Open the link it prints; Ctrl+C in the terminal closes it.

   ```powershell
   ekorin studio
   ```

When the film is ready, `ekorin cut` makes a numbered version in `film\v001`, and `ekorin pack` puts it in a zip with everything needed to go on editing it. It asks for the decisions still open in `brief.md` and stops if a text cannot be read, falls outside the safe area or, being marked as important, has no evidence behind it.

The example app uses port 5174 (Gear Catalog, the other one, uses 5173): close anything else that is using it.

## A film of your own app

Use `ekorin source <folder of its repository> <branch or tag>` in step 1. In step 2, write `routes\<route>\seed.json` with the data and `steps.json` with the story, and let `ekorin contract infer <route>` draft the rest. The app's code runs on your computer: read [Running someone else's project](docs/cli.md#running-someone-elses-project) before using one you do not trust.

## Where things are

| Folder | Contents |
| --- | --- |
| `projects/` | One folder per app, with its repository and its films ([more](projects/README.md)) |
| `examples/` | The source code of the two example apps |
| `docs/cli.md` | Every command |
| `docs/design/` | How Ekorin works, and the format of the film's files |
| `src/`, `studio/` | Ekorin and Ekorin Studio |

Your films stay on your computer: Git ignores them, and Ekorin never pushes anything. To deliver one, or to take it to another computer, use `ekorin pack` ([more](docs/cli.md#films-and-their-zip)).

## Developing Ekorin

`npm run setup` installs only what Ekorin needs to work. To change Studio (`npm run build:studio`) or run the tests, install the rest, and the packages of the two example apps:

```powershell
npm ci
npm ci --prefix examples/gear-catalog-vue
npm ci --prefix examples/weekly-schedule-react
npm test
```

They use ports 5173 and 47901, and take several minutes.

## License

[MIT](LICENSE). The Inter typeface has its own: [SIL Open Font License](src/compose/runtime/fonts/LICENSE.txt).
