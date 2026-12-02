# Calendar Share

Calendar Share turns screenshots of an Apple Calendar week view into a shareable link. The link shows a simple availability grid: busy times in red, open times in green. Visitors can switch time zones, move between the weeks included in the link, and request a meeting time.

The site is static and hosted free on GitHub Pages. The only server piece is a tiny optional Cloudflare Worker that forwards meeting requests as push notifications.

## Overview

### Creating a link
Open the site's root URL, then drop, paste or choose one or more calendar screenshots.

The page reads each screenshot in the browser using plain image analysis. No AI service is involved, and the images never leave your computer. For each screenshot it:
- finds the day columns and hour lines
- classifies each event by color
- works out the week's dates

It then encodes the result into a short URL fragment (`#…`), copies the link to the clipboard, and opens it. Adding several screenshots produces one link that covers several weeks.

### Viewing a link
The calendar shows the shared window: weekdays, 8 AM–5 PM Mountain Time (weekends are optional).
- Time zones can be changed from a dropdown. US zones are listed first.
- Past time is greyed out.
- Arrow buttons switch between weeks.
- Visitors can drag across open slots to send a meeting request. It goes through a Cloudflare Worker (`worker/`) and arrives as a Telegram message from your own bot. The bot token is a Worker secret, so visitors' details are never sent anywhere public.

### How availability is decided
- **Busy:** any colored event except green, including any non-green event on top of a green one.
- **Available:** empty time, green events, reminders and all-day events.
- **Granularity:** availability is measured in 30-minute slots. A slot is busy if anything overlaps it at all.
- **Scrolled screenshots:** if part of the 8–5 window is scrolled out of view, a saved list of recurring classes fills in the hidden part. The upload page offers to update that list when the classes in a screenshot change.
- **Saved classes are encrypted.** The starting list is published only as `js/fingerprint.enc.js` (AES-GCM, key derived from a passphrase). The upload page asks for the passphrase once per browser.
- **Travelling:** tick "I'm in a different time zone" on the upload page and pick the zone the screenshot was taken in.

### Project structure

| Path | Purpose |
| --- | --- |
| `index.html` | Single page: link maker at `/`, calendar viewer at `/#<code>` |
| `js/parse.js` | Screenshot parser (pure pixel analysis) |
| `js/codec.js` | Encodes and decodes availability to and from the URL |
| `js/encoder.js` | Link maker logic |
| `js/viewer.js` | Calendar viewer logic |
| `js/config.js` | Owner name and request relay URL |
| `js/fingerprint.enc.js` | Encrypted saved-class list |
| `js/boot.js` | Picks the page mode; blocks framing by other sites |
| `css/style.css` | Styles, light and dark themes |
| `worker/` | Cloudflare Worker that relays meeting requests to Telegram |
| `tools/` | `encrypt-fingerprint.mjs`, which re-encrypts the saved-class list |
| `tests/` | Parser and codec tests (`node tests/run.js`) |

`reference/` (real screenshots, the plain class list and their tests) and `private/` are kept local only and are gitignored.

## GitHub Pages setup

1. **Create the repository.** Push this project to a GitHub repository, for example `calendar-share`.
2. **Enable Pages.** In the repository, open **Settings → Pages**. Under **Build and deployment**, set **Source** to *Deploy from a branch*, choose the `main` branch and the `/ (root)` folder, then select **Save**.
3. **Wait for the deploy.** GitHub publishes the site within a minute or two at `https://<username>.github.io/<repository>/`. The `.nojekyll` file in the root makes GitHub serve the files as they are.
4. **Set up meeting requests** (optional). See [Request relay](#request-relay) below.
5. **Use it.** Bookmark the site's root URL. That page creates links; the links it produces are the pages you share.

### Request relay
The relay is a free Cloudflare Worker in `worker/`. It accepts requests only from the site's own address, limits each visitor to 10 requests a minute, and only lets notifications link back to the site.

1. In Telegram, message [@BotFather](https://t.me/BotFather), send `/newbot` and follow the prompts. Copy the bot token it gives you and keep it private.
2. Send your new bot any message, then open `https://api.telegram.org/bot<token>/getUpdates` in a browser and copy the number at `"chat":{"id":...}`. That's your chat id.
3. Deploy the Worker:
   ```sh
   cd worker
   npx wrangler login
   npx wrangler deploy
   npx wrangler secret put TELEGRAM_BOT_TOKEN   # paste the bot token
   npx wrangler secret put TELEGRAM_CHAT_ID     # paste the chat id
   ```
   If your site isn't at `jacktaldrich.github.io/calendar-share/`, change `SITE_ORIGIN` and `SITE_PATH` in `worker/wrangler.jsonc` first.
4. Put the Worker's address plus `/request` in `relayUrl` in `js/config.js`, for example `https://calendar-share-relay.<account>.workers.dev/request`.

### Saved classes
The upload page reads `js/fingerprint.enc.js` and asks for the passphrase once per browser. To change the starting list, edit `reference/fingerprint.json`, then run `node tools/encrypt-fingerprint.mjs` and enter a passphrase of at least 12 characters.

### Updating the site
Commit and push to `main`, and GitHub Pages redeploys automatically. Browsers may cache the old files for up to 10 minutes. When you change anything in `js/` or `css/`, increase the `?v=` number on the script and stylesheet links in `index.html` so returning visitors always load matching files.

### Running the tests
```sh
node tests/run.js
```
Requires Node.js 18 or later. No packages need to be installed. The synthetic tests always run; the real-screenshot tests run only where the private `reference/` folder exists.

### Icons and link preview
`favicon.svg`, `apple-touch-icon.png` and `og-image.png` (the image shown when a link is shared) live in the root. The two PNGs are rendered from the HTML sources in `design/`. To change them, edit those files and re-render with headless Chrome, for example:
```sh
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --hide-scrollbars \
  --force-device-scale-factor=1 --window-size=1200,630 --screenshot=og-image.png "file://$PWD/design/og-image.html"
```
The `og:image` URL in `index.html` is absolute. Update it if the site moves to a different address.
