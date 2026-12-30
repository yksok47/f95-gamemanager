# Changelog

To publish a release, add a section for the new version at the top of this file (`## 1.12.0 - YYYY-MM-DD`) and push it to `master`. The release workflow tags the version, builds every platform, and uses the section as the release notes.

## 1.14.4 - 2026-12-30

- Installing a game no longer fails with an "ENOENT: no such file or directory, rename" error when its archive has a folder inside another folder with the same name

## 1.14.3 - 2026-12-02

- Versions are ordered by their release dates on F95zone, so a renumbered build like "v0.3" after "v0.294" counts as the newest version
  - Play starts the newest installed version, and an older archive is no longer offered as an update
  - The game's version and release dates are corrected from F95zone's version list when you open its page

## 1.14.2 - 2026-12-02

- Game cards have a "More actions" menu: download, install or update to the newest version, choose a download, add to or remove from your roster, ignore, uninstall or remove the game from disk
- Change a followed game's rarity straight from its card
- Stopping a game is instant: the button updates right away, and saves are backed up and synced in the background
- Games start faster on Windows, and the game page shows "Starting…" while a game launches
- Clicking Play twice no longer starts the game twice
- Newer versions are recognised when a game renames its versions, e.g. "S3 Ch.9 v0.39" is now newer than "S3E8v0.38"

## 1.14.1 - 2026-12-02

- Downloads work with F95zone's new timed download page: the app waits out the countdown in the background, and the download button shows how many seconds are left
- Choose which tab a game's details window opens on (Settings → General → Game details)
- Unity games are no longer marked as Abandoned, and games with the "Others" engine as On hold
- Importing from F95Checker brings over more:
  - Tags, engine and status (Completed, On hold, Abandoned), cover images and playtime
  - F95Checker labels and tabs are added to the game's notes
  - Games you already follow get missing details filled in without their version being changed
  - Imported games load their details from F95zone right after the import

## 1.14.0 - 2026-12-02

- Use the app without an F95zone account: choose "Continue without signing in" on the sign-in screen
  - Your library, roster, saves and storage work as usual. The catalog, download links, thread search, replies and update checks ask you to sign in
  - Sign in at any time from the account menu
- Sign-in goes through F95zone's own sign-in page in a hidden window, so it passes F95zone's security check. The window only appears if there's a check to solve
- Downloads from a game page you opened hours ago work again: F95zone's download links now expire after a few hours, so the app reloads the thread for a fresh link instead of showing F95zone's "link has expired" page
- Storage: select several games, archives, installs or save folders (Shift+click for a range) and delete, uninstall or skip them all at once
- Redesigned settings with a grouped side menu. The app remembers the last section you opened
- More reliable app updates:
  - Downloads retry on network errors and stalls, and the file is checked for size and checksum before installing
  - Clearer errors when antivirus software removes or locks the update file, or GitHub limits update checks
  - A half-finished update is only resumed if it's still newer than the running version
- Check for and install app updates from the sign-in screen
- Importing from F95Checker no longer fails when F95zone's tag list can't be loaded

## 1.13.1 - 2026-11-05

- One-click downloads work again: the app passes F95zone's "Continue to …" download page by itself, and only shows it when there's a captcha or check to solve

## 1.13.0 - 2026-11-05

- Fixed the app staying "signed in" after F95zone ended the session, which broke tags, galleries, reviews and ignored threads
  - When F95zone asks for your two-step code again, the app now shows the code screen instead of loading pages as a guest
  - "Don't ask again on this device" is now on by default and stays remembered when you sign out and back in
- Reviews work with F95zone's new reviews pages and show every review, not just the ones for the latest version
- Unignoring threads works again, and ignored threads show as ignored on the game page
- Gallery tiles and post images load the full-size picture once they're on screen, so they're no longer blurry
- Catalog pages show every game again after signing back in, instead of stopping after the first 12
- Your F95zone name shows in the app again instead of "User" and a number
- Cleaner previous/next buttons in the full-screen gallery

## 1.12.2 - 2026-11-04

- Sign in with two-step verification: if your F95zone account has it turned on, enter the code from your authenticator app, email or a backup code after your password
  - Switch to another verification method, or resend the email code, from the sign-in screen
  - Choose "Don't ask again on this device" to skip the code on later sign-ins

## 1.12.1 - 2026-10-25

- Fixed download links behind F95zone's new download check: the check opens in its own window, and once you pass it the download continues with the right host
- Run games in Sandboxie (Windows, Settings → Games): pick the Sandboxie folder and the sandbox to start installed games in
- Version history on the game page: past versions with release dates from F95zone, how often new versions come out, and a guess for the next update
- Hidden text in posts no longer shows up in game descriptions and posts
- Images from F95zone's CDN are cached more reliably

## 1.12.0 - 2026-10-17

- Import games from links: paste a list of thread links to follow them all at once
- Import from F95Checker: brings over your followed games, notes, ratings, installed games, library folders, and favorite and hated tags
- Optional simplified install (Settings → Downloads → After download):
  - **Approve automatically**: finished downloads skip the review step when their content type, OS and version are already known
  - **Install after approval**: games are extracted right away and replace the older installed version. Ren'Py patches, uncensors, mods and walkthroughs are applied to the newest installed version
- New single-file portable `.exe` for Windows, next to the installer and the portable `.zip`

## 1.11.0 - 2026-10-10

Downloads overhaul

- Downloading from most providers now works with one click
- You can set the preferred order of download providers. The highest available provider on the list becomes the default for the download button
- File metadata is now shown next to download links. If another user already downloaded and catalogued a file, you will see its metadata near the link
- Cleaned up the downloads tab. By default it only shows links compatible with your OS

## 1.10.0 - 2026-10-03

- Overhauled save editor: better UI, support for objects and lists, signing of edited saves
- Support for decompiling newer versions of Ren'Py
- Parallelized Ren'Py archive extraction and script decompilation, which is now much faster
- Support for HTML games:
  - running them in the game manager's window
  - backing up saves (from the browser's local storage)

## 1.9.0 - 2026-10-01

- View and write posts in the game thread
- Multiple modals can be open at once
- Reordered page navigation

## 1.8.0 - 2026-09-24

- Manual ordering of titles in the roster
- Decluttered the top bar by removing unnecessary badges
- Faster page load times
- Caching of game context in the taskbar
- Fixed a bug that caused missed updates
- Advanced filters now stay selected when switching pages

## 1.7.0 - 2026-09-20

This update focuses on save management.

- Integrated save editor for both Ren'Py and RPGM
- Cleaned up the saves tab UI
- Cloud saves (requires a connected Google Drive account)
- User data sync for things like followed games, notes, playtime and ratings (requires a connected Google Drive account)
- More filtering options
- Quick filters

## 1.6.0 - 2026-09-19

- The app can now update itself automatically
- Improved background processes: better performance and no more blocking the UI
- Adblock for download links
- Support for ignoring threads
- Archiving games
- Library import
- Improved save importing
- Improved filtering
- The library now also tracks existing saves

## 1.5.0 - 2026-09-18

- Storage manager: see how much space your games and saves take up, and manage the files from there

## 1.4.0 - 2026-09-15

- Improved pagination
- Taskbar with game tabs
- Global Ren'Py settings
- Better update tracking and game roster
- Improved gallery
- Per-game notes
- Other fixes and small improvements

## 1.3.0 - 2026-09-13

- File management improvements: files are now categorized, so each kind can be handled differently. For example, only the game file can be installed
- Metadata tracking system. Part of the system built for P2P is reused to track information about files. It adds community information even to files downloaded from links, so you get the benefits of the "wisdom of the crowd" without needing to use P2P
- Install and uninstall uncensor patches from the app, at least for standard Ren'Py cases

## 1.2.0 - 2026-09-13

- Reworked the HTML parsers, so scraping is more reliable and extracts information more accurately
- Improved the overall UX. Many panels are now better organised and less cluttered
- Improved filters, which should now be much easier and more intuitive to use

## 1.1.0 - 2026-09-12

- P2P downloads
- Reliability improvements
- Visual polish
