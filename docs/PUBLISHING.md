# Installing Project Hail Mary

## On this laptop, today (no internet address needed)

Double-click **Install Project Hail Mary.cmd** in the project folder. It builds the app and
opens it in your browser. Choose **Install on this device** under Enter (or the install icon
at the right of the address bar in Chrome or Edge). It then lives in your Start menu with its
own icon and window, works with no connection, and you can close the black window.
Run the file again whenever you want to install a newer version.

This installed copy has its own storage, separate from the one you use while we work on the
app: carry your plan across with Settings, *Your phone*, *Send a dock file* / *Open a dock file*.

## Sharing it with friends

**Quickest: send the file.** Run `npm run share` (already done for you) and send
**share/Project Hail Mary.html** by WhatsApp, Drive, email or a pen drive. On a laptop, your
friend saves it and double-clicks it: it opens in Chrome or Edge and works completely, offline.
Their plan stays in their own browser. They should keep the file and open it the same way each
time. (Phones are better served by the link below; most phones will not run an app from a file.)

**Best: a link.** Put it online once (below) and send the address. It opens on any phone or
laptop, can be installed with its own icon, and the site also offers the single file for download.

## On your phone: put it online first (free)

Double-click **Publish online.cmd** and follow what it says. The steps below are the same, by hand.

The app is a set of static files, so GitHub Pages can host it at no cost. Once it is
online it has a proper address your phone can open, install to the home screen, and
use offline, and the dock code in Settings opens it directly.

**Your data does not go online.** Only the app's code is published. Your examinations,
agenda, files, sessions and settings stay in each device's own storage. A dock code
carries data in the part of the link after `#`, which browsers never send to any server.

## One-time setup (about 10 minutes)

1. **Create a GitHub account** at github.com if you don't have one.
2. **Create a new repository** named `project-hail-mary`.
   Make it *Public*: free GitHub Pages needs a public repository.
   Nothing private is in the code. Your Spotify Client ID is typed into the app and
   kept on your device; it is not in the repository.
3. **Push this folder to it.** In a terminal in this folder, replacing `YOUR-NAME`:

   ```powershell
   git remote add origin https://github.com/YOUR-NAME/project-hail-mary.git
   ```

   ```powershell
   git push -u origin master
   ```

4. **Turn on Pages.** In the repository, open **Settings → Pages**. Under *Build and
   deployment*, set **Source** to **GitHub Actions**.
5. Open the **Actions** tab and wait for *Publish to GitHub Pages* to finish (about two
   minutes). It runs the tests, builds, and publishes. Your app is then at:

   `https://YOUR-NAME.github.io/project-hail-mary/`

Every later `git push` publishes the new version automatically. An open app picks it
up the next time it is launched.

## After it is online

- **Spotify:** in your Spotify developer dashboard, add the new address as a second
  Redirect URI, exactly `https://YOUR-NAME.github.io/project-hail-mary/`. Keep the
  `http://127.0.0.1:5179/` one for working locally.
- **On your phone:** open the address in Chrome (Android) or Safari (iPhone), then
  *Add to Home Screen*. It opens full screen and works with no connection.
- **Bring your plan across:** on the laptop, open Settings → *Your phone* → *Show
  the dock code*, and scan it with the phone's camera. Your local copy at
  127.0.0.1:5179 and the online one are separate places with separate storage, so dock
  (or use a dock file) to move your plan between them too.
- **Reminders:** Plan → *Add to my calendar* gives a calendar file. Open it on the
  phone and your calendar app reminds you even when this app is closed.
