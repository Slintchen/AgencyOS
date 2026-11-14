# NetEase Cookie login for Keepers

**English** | [简体中文](music-cookie.zh-CN.md) · [Development](development.md) · [BGM setup](coc7-music.md)

Cookie login is optional. Anonymous BGM remains available without it. A Keeper may provide a Cookie for a NetEase account they are entitled to use; the platform then requests sources using that account's existing permissions. Logging in does not grant VIP membership or bypass track, region or trial restrictions.

## Keeper workflow

1. Start the self-hosted API Enhanced service and configure the platform's music URL and private encryption key.
2. Sign in to AgencyOS as the investigation's Keeper. Open the BGM panel and its music-account controls.
3. Paste your own NetEase Cookie into the masked field and submit. Do not send it through chat, an issue, a task report or an exported file. The application does not automatically read browser cookies.
4. The server validates the account before saving it. The Keeper sees only the account nickname, membership type and status; the raw Cookie cannot be retrieved from the status API.
5. Select a song and play as usual. Other participants still click **Join listening**. A valid account with the necessary entitlement can provide a full VIP source. A non-member login is not enough for a VIP-only track; the provider may still reject it.
6. Replace the Cookie when it expires, or use **Sign out** to remove this platform's saved credential. This does not sign you out of the original NetEase website or other devices.

The saved account belongs to the current AgencyOS GM, across investigations they host. A different Keeper does not inherit it. Players receive neither the Cookie nor the account nickname; track-source requests use the scenario owner's account, not the requesting player's credentials.

## Server configuration

Both settings are needed for Cookie login:

| Setting | Meaning |
| --- | --- |
| `COC7_NETEASE_API_URL` | Fixed administrator-controlled API Enhanced URL, for example `http://127.0.0.1:3004` |
| `COC7_MUSIC_COOKIE_KEY` | Base64 encoding of exactly 32 random bytes, used for AES-256-GCM encryption at rest |

Keep the key in a server secret store or an ignored local environment configuration. Do not prefix it with `VITE_`, expose it in the Web bundle or commit it. The Cookie itself belongs only in the Keeper's login form, not `.env`.

For local PowerShell development, the following creates a key file without printing its contents and refuses to overwrite an existing file:

```powershell
node --input-type=module -e "import fs from 'node:fs'; import {randomBytes} from 'node:crypto'; fs.mkdirSync('.runtime/coc7',{recursive:true}); fs.writeFileSync('.runtime/coc7/music-cookie.key',randomBytes(32).toString('base64'),{flag:'wx'});"
$env:COC7_MUSIC_COOKIE_KEY = (Get-Content -LiteralPath .runtime/coc7/music-cookie.key -Raw).Trim()
$env:COC7_NETEASE_API_URL = 'http://127.0.0.1:3004'
npm run dev
```

If the key file already exists, load it rather than generating a replacement. Limit access to the file to the server operator. The variable must be inherited by the platform API process; restart that process after changing its configuration. The optional music helper remains separately managed as described in the BGM guide.

Without a valid key or configured provider, account login is unavailable; anonymous music can still operate. Replacing or losing the key means previously encrypted Cookies cannot be reused and Keepers must sign in again. Back up the key separately from the database when persistent login recovery is required.

## Client API and refresh behavior

All account routes require an authenticated GM and operate only on that GM's own credential:

| Method | Route | Behavior |
| --- | --- | --- |
| GET | `/api/v1/coc7/music/account` | Returns `{configured,loggedIn,hasStored,account?:{nickname,vipType},checkedAt?,reason?}` inside `data` |
| PUT | `/api/v1/coc7/music/account` | Accepts `{cookie}`; validates login status and encrypts the credential before storing it |
| DELETE | `/api/v1/coc7/music/account` | Deletes the local saved credential; repeated sign-out is safe |

A failed replacement must not erase a previously valid saved account. A definite expired login and a temporary provider failure are different conditions: show the server's safe status/reason and let the Keeper retry rather than assuming every network error means an expired account.

`hasStored` reports whether an encrypted credential is still saved, even when a missing encryption key or provider configuration makes `configured` and `loggedIn` false. Keep the removal control available when `hasStored` is true; DELETE remains available in that state and returns `hasStored: false` after removal.

Submit the Cookie value as one line in `name=value; name=value` format, without a `Cookie:` header prefix or control characters; the maximum is 16,000 characters. The save route is rate-limited. Do not automatically retry invalid credentials in a loop.

Music responses expose a non-secret `sourceRevision`. Include it alongside scenario/track ID in the local source cache key and fetch a fresh source when it changes. Account replacement, sign-out or invalidation must not leave players using an old cached source indefinitely. The source API continues to enforce participant access and the NetEase HTTPS domain allowlist. A paid-source flag alone is no longer an anonymous-playback rejection when a validated Keeper login is in use; empty, denied or trial-only sources remain unavailable.

## Credential handling and validation boundary

The platform stores the Cookie encrypted in MongoDB. It sends it only from the server to the configured music provider in a POST JSON body, with provider caching bypassed; it is not put into query strings, public queue data, chat, exports or application error messages. Clients must clear the masked input after submission and must not save it in localStorage/sessionStorage or logs. Use HTTPS for browser access outside localhost and keep the music service trusted and private.

Tests can validate login, encrypted storage, Keeper isolation, VIP-source acceptance, trial rejection and expiration with a controlled provider. Anonymous audio has been tested against the live provider. These checks do **not** assert that an assistant has signed in with a real user's VIP Cookie; real membership playback must be checked by the account owner through the interface. Availability remains determined by NetEase and the account's actual rights.
