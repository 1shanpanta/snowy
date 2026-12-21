# snowy

This is the static Astro site for snowy. It is a single landing page with the Mac download button.

The repo root is a pnpm workspace, so add `--ignore-workspace` to every pnpm command in this folder.

Run `pnpm install --ignore-workspace` to install dependencies.
Run `pnpm dev --ignore-workspace` to start the development server.
Run `pnpm build --ignore-workspace` to build the site in `dist/`.

The download button links to the dmg on the GitHub release. After a new release is public, change `VERSION` in `src/release.ts`.
