# Decisions

A decision stays here until it changes. A change adds one line that says what changed and why. Never delete an old line.

## Frozen

| Decision | Why |
| --- | --- |
| Agents work in background tabs and never take focus. | This is the main goal of snowy. |
| An agent sees only tabs it opened and tabs the user shared. | A leaked key must not expose the user's tabs. |
| The first click or type needs a press and hold. It then lasts 10 minutes. | One approval for each task window is enough. An approval for each click is too slow. |
| Guarded sites need their own approval for each write. | These sites ban accounts for automated actions. |
| Clicks and typing get a random pause and a per-minute limit. | It lowers the ban risk and the damage of a loop. |
| snowy sends the plain Electron user agent. | Google sign-in works with it. A fake Chrome agent is blocked. |
| The app has one dark theme. | Less to build and test. |
| Spaces are made by the user and saved on disk. | A fixed list does not fit every user. |
| The app is macOS only. | The first user is on a Mac. |
| The license is MIT. | It is simple, and it allows any use. |

## Changed

| Change | Why |
| --- | --- |
| No 50-action cap for each write window. | Not wanted. The per-minute limit stays. |
| No action log. | It was not needed. |
| No scheduled agent runs. | Not wanted. |
| No continuous integration in the repo. | Not needed. The four checks in CONTRIBUTING.md run on the developer's machine. |
