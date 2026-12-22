# Rules for agents

Read [CONTRIBUTING.md](CONTRIBUTING.md) first. It holds the setup, the code rules, the checks and the commit format.

## Pull requests

- Follow [the pull request template](.github/PULL_REQUEST_TEMPLATE.md). Keep its headings and their order.
- Keep the description short. Write the problem in one or two sentences, then a short list of changes.
- Add before and after pictures for each visible change. Use real captures from the running app, never a mock-up.
- Add performance numbers when a change can affect speed. Run `pnpm perf` on `main` and on the branch, and put both medians under "Before and after".
- Never claim a speed improvement without those numbers.
- Tick a check only after you run it. Write what you did not test under "Not tested".

## Issues

- Follow the template that fits: [bug](.github/ISSUE_TEMPLATE/bug.yml) or [feature](.github/ISSUE_TEMPLATE/feature.yml). The `gh` command skips the forms, so copy each field label as a heading.
- Keep it short. One issue holds one problem.
- Add a picture when the problem is visible. Add the measured time when the problem is speed.
- Never open a public issue for a security problem. See [SECURITY.md](SECURITY.md).
