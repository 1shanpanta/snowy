# Contributing

## Set up

You need macOS, Node and pnpm 11.

```sh
pnpm install
pnpm dev
```

## Before you open a pull request

Run all five. Each must pass. `pnpm perf` needs the build first.

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm perf
```

Devices need `idb` and `idb_companion` for iOS input, and the Android SDK for Android.

## Rules

- Keep a change small. One pull request does one thing.
- Add a test for new logic. A test must fail when the code is wrong.
- Pin every dependency to an exact version. Add a dependency only when the standard library or the platform cannot do the job.
- Keep comments short. Delete dead code.
- A page view must never get the app IPC. It gets no preload script either, except `agent-page.ts` in an agent tab, which only turns off `window.print()`.
- Check the sender and the arguments of every IPC event in main.
- An agent action must never take the user's focus.
- Do not put personal paths, host names, e-mail addresses or tokens in code, tests or docs.

## Commits

Use a bracket prefix, lower case, no period.

`[init]` `[add]` `[edit]` `[fix]` `[remove]` `[refactor]` `[style]` `[config]` `[docs]`

Example: `[fix] close the card when the agent disconnects`

## Pull requests

- Use the template.
- A visible change needs a before and after picture from the running app.
- Say what you tested, and what you did not test.

## Security

Do not open a public issue for a security problem. See [SECURITY.md](SECURITY.md).
