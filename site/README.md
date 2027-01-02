# snowy

This is the static Astro site for snowy. It is a single landing page with the Mac download button.

The repo root is a pnpm workspace, so add `--ignore-workspace` to every pnpm command in this folder.

Run `pnpm --ignore-workspace install --frozen-lockfile` to install dependencies.
Run `pnpm --ignore-workspace dev` to start the development server.
Run `pnpm --ignore-workspace test` to check the scroll positions.
Run `pnpm --ignore-workspace build` to build the site in `dist/`.

Build from a checkout of the repo. Astro reads the agent commands and small wallpaper previews from the app source. The product images are captures of the built renderer with demo data.

The download button links to the dmg on the GitHub release. After a new release is public, change `VERSION` in `src/release.ts`.
