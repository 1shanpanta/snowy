# snowy

This is the static Astro site for snowy. It is a single landing page with the Mac download button.

The repo root is a pnpm workspace, so add `--ignore-workspace` to every pnpm command in this folder.

Run `pnpm install --ignore-workspace` to install dependencies.
Run `pnpm dev --ignore-workspace` to start the development server.
Run `pnpm build --ignore-workspace` to build the site in `dist/`.

The download button links to `/snowy-0.1.1-arm64.dmg`. The dmg is not committed: copy the release dmg into `public/` before a local test.
The dmg is 126 MB. Cloudflare allows 25 MiB per file, so host the dmg outside the site assets.
