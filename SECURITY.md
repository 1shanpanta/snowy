# Security

snowy lets an agent control a browser that holds real logins. Treat each report with care.

## Report a problem

Use GitHub private vulnerability reporting: open the Security tab of this repository and choose "Report a vulnerability".

Do not open a public issue for a security problem.

## What counts

- A page, or an agent, that reaches app IPC or the agent socket without approval.
- A write by an agent without the press-and-hold approval.
- A way for an agent to take the user's focus, or to see a tab it does not own.
- A key, cookie or login that leaves its space or its file.
- A path that escapes a files-panel root.
