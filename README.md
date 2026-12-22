# SyncWatch
---
## How to use
Using it is very simple and easy, simply look up the anime using it's name and press on what every pops up. A window will appear with the ability to select the episode and weather you want it subbed or dubbed.

## How syncing works
Since it's meant for private occations away from the public internet, syncing happens as soon as one connects, after that all actions are now synced, from searching to playing and pausing.

## THANK YOU [ani-cli](https://github.com/pystardust/ani-cli/tree/master)
This project would not have been as easy without the hardwork of the developers of this software.

## Apps
The app for Fire TV, Android phones and tablets, and Samsung DeX is in [`App/`](App/README.md). It is one codebase; make app changes there.

### Redundant files (backup only)
`backup/` holds the earlier separate apps, replaced by `App/`:

- `backup/FireTV/`: the old TV-only app
- `backup/AndroidApp/`: the old phone-only app

They are not used by `App/`, receive no further updates, and are ignored by git, so they exist only on the computer where they were made (a fresh clone will not have them).
