# Text Share

Send copied text from your Android phone to your Mac or Windows PC (and back). Free, no accounts, end-to-end encrypted, and it works when the phone is on cellular or a different Wi-Fi.

## How it works

- **Installable web app (PWA).** The same page runs on the phone and the computer. Installed on Android, it appears in the **Share** menu of any app.
- **One-time QR pairing.** The computer creates a random 256-bit secret and shows it as a QR code. The phone scans it with its normal camera. The secret sits in the `#` part of the link, which browsers never send to any server.
- **End-to-end encryption.** Both devices derive an AES-256-GCM key and a random relay channel name from the secret (HKDF-SHA256). Text is encrypted on the sending device and decrypted on the receiving one. Tampered or foreign messages are rejected.
- **Relay.** Encrypted messages travel through [ntfy.sh](https://ntfy.sh), a free open-source pub/sub service. It sees only a random channel name and scrambled data. It keeps messages about 12 hours, so a computer that was closed catches up when you open the app again. You can point the app at your own ntfy server under Settings.
- **Shared text never touches the web host.** The Share menu hands text to the app's service worker on the phone itself.

## Using it

1. On the computer, open the app's URL in Chrome or Edge and click **Show pairing QR code**. Optionally install it (address bar install icon) and turn on notifications.
2. On the phone, scan the QR with the camera and open the link in Chrome. Tap **Install** (or menu → Add to Home screen).
3. In any app, select text → **Share** → **Text Share**. It sends right away and shows "Sent to your computer ✓".
4. On the computer, the text appears in History and is copied to the clipboard when the window is focused (otherwise the moment you switch to it). Every item has a Copy button.

To pair a second computer, open Settings → **Pair another device** on a device that's already paired.

## Hosting (free)

It's a static site: put these files on any HTTPS host. Options:

- **GitHub Pages:** push this folder to a public repo, then Settings → Pages → Deploy from branch → `main` / root.
- **Cloudflare Pages / Netlify:** create a free account and drag this folder onto "Upload assets" / Netlify Drop.

## Files

| File | Purpose |
| --- | --- |
| `index.html`, `style.css` | UI |
| `app.js` | Pairing, sending, history, clipboard, Share menu hand-off |
| `core.js` | Key derivation, encryption, message chunking (testable in Node) |
| `relay.js` | ntfy transport (SSE receive, POST send, reconnect) |
| `sw.js` | Offline cache and Web Share Target handler |
| `manifest.webmanifest` | Install info and `share_target` |
| `qrcode.js` | [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 1.4.4, MIT |

## Limits

- The receiving app must be open (a browser tab or the installed window is fine). Messages sent while it's closed wait on the relay for about 12 hours.
- ntfy.sh's free tier rate-limits bursts. Normal use won't hit it.
- Anyone who gets your QR code or pairing code can read your messages. Use **Unpair** on every device and pair again if it leaks.
