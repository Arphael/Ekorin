# Projects

One folder per app: its repository and, in `films/`, its films (`ekorin init <project>/<film>`). Git ignores the films; `ekorin pack` puts one in a zip with its last cut, which is extracted in this folder ([more](../docs/cli.md#films-and-their-zip)).

| Bundle | Contents |
| --- | --- |
| `gear/repo.bundle` | Gear Catalog, the version the current films use |
| `weekly/repo.bundle` | Weekly Schedule |

A `.bundle` is a whole Git repository in one file, because Git does not track a repository inside another. The working copy next to it (`gear/repo/`) is ignored. To recreate it after cloning Ekorin:

```
git clone -c core.autocrlf=false projects/gear/repo.bundle projects/gear/repo
```

To add another app, clone it to `projects/<project>/repo` and make its bundle with the command below. The bundle holds the app's code and whole history: think twice before adding a private one.

After committing in a working copy, update its bundle. From `projects/gear/repo`:

```
git bundle create ../repo.bundle HEAD --branches --tags
```

These versions cannot be exported again with `ekorin examples export`: the examples have changed since.
