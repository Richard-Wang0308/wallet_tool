# TAO Gateway

A one-page web app for people new to Bittensor. It does three things:

1. **Create wallet**: name, then password, then shows the wallet address and the
   12-word recovery phrase (masked, Copy button only).
2. **Import wallet**: brings a wallet you already have (btcli or any Substrate
   wallet app) from its 12- or 24-word recovery phrase, saved like a created one.
3. **Add proxy** for any wallet you own: wallet address + proxy wallet address,
   then approve. It sends `Proxy.add_proxy(proxy, Any, delay 0)` signed by the wallet:
   - a wallet created or imported here: approve with its password;
   - a wallet in a browser extension (Talisman, SubWallet, Polkadot.js, Nova…):
     press **Connect wallet extension** once, then approve in the extension.

   Only the wallet's own key can add a proxy to it (the chain checks the
   signature), so a wallet must be in one of those two places first. When the
   address typed is in neither, the page says so and offers both buttons.

Plain static files: no build step, no server code, no database.

## Where the keys live

- Keys are generated **in the visitor's browser** (polkadot.js, sr25519, 12-word
  BIP39 phrase, the same derivation as btcli). The phrase can be restored with
  `btcli wallet regen_coldkey`, any Substrate wallet app, or **Import wallet** here.
- An imported phrase is typed once, used inside the browser to rebuild the key,
  then cleared from the form. Imported and created wallets are stored the same way.
- Only the **password-encrypted key file** is kept, in the browser's
  localStorage (polkadot.js JSON format: scrypt + xsalsa20-poly1305).
- The recovery phrase is shown once and is never stored or sent anywhere.
- Wallets in a browser extension stay in the extension: the page asks it to
  sign and receives only the signature. The page remembers which extensions the
  visitor allowed (their names only) so it reconnects on the next visit.
- So the operator of the site never sees anyone's keys. A wallet saved here
  can sign only in the same browser on the same device. If the browser's data is
  cleared, import it again with its phrase.
- The page connects only to the RPC nodes and the price API in
  `assets/js/config.js`, enforced by the Content-Security-Policy in `index.html`.
  It refuses to run inside another site's frame.

## Adding a proxy

- Permission is **Any** (set in `assets/js/config.js`): the proxy wallet can do
  everything the wallet can, including transfers. The approval screen shows the
  wallet, proxy, deposit, fee and balance before the password is asked.
- The chain locks a refundable deposit of 0.06 TAO + 0.033 TAO per proxy
  (0.093 TAO for the first one, mainnet spec 498), plus a network fee of about
  0.0001 TAO. A wallet without that much free TAO gets a "send at least X TAO" screen.
- Shown errors are in plain words (wrong password, already added, not enough TAO,
  network down).

## Run it (no coding needed)

Open a terminal in this folder and type one line.

**Only on your own computer**

    bash run-local.sh

The page opens in your browser at `http://127.0.0.1:8765`. Keep the terminal
open while you use it; Ctrl+C stops it. Needs Python 3.

**On the internet, so anyone can open it** (on a server with a public IP, such as a VPS)

    bash run-public.sh                      # address: https://<the server's IP>
    bash run-public.sh wallet.example.com   # your own domain (better, see below)
    bash run-public.sh status               # is it online?
    bash run-public.sh stop                 # take it offline
    bash run-public.sh check                # test everything without starting

For a domain, first add a DNS record at your domain provider: type `A`, value =
the server's IP. The script then:

- downloads the Caddy web server once into `.server/` (checked against a fixed checksum),
- opens ports 80 and 443 in the server's firewall (ufw or firewalld) if one is on,
- gets the HTTPS certificate from Let's Encrypt and renews it by itself,
- serves only `index.html`, `assets/` and `vendor/`, with the security headers below,
- keeps running after you close the terminal. After a server restart, run it again.

Ports 80 and 443 must also be open in your cloud provider's firewall
("security group"). If they are closed, the script says so.

**Choose the address once.** Each visitor's browser saves their wallets under
the page's exact address (scheme, host and port). If the address changes (new
domain, new IP, other port), wallets made at the old address do not show up at
the new one, and people must restore them from the 12-word phrase with another
wallet app. Both scripts keep the address fixed, and `run-public.sh` asks before
changing it. For a site people will keep using, start with a domain, not the IP.

## Other web servers

Any static web server works. Serve it over **HTTPS** (or localhost), because the
browser only allows the Copy buttons on secure pages. Serve only `index.html`,
`assets/` and `vendor/` (not `.git`).

Example Caddy site block (security headers that a `<meta>` tag cannot set):

    wallet.example.com {
        root * /path/to/wallet_tool
        file_server
        header {
            Content-Security-Policy "frame-ancestors 'none'"
            X-Frame-Options "DENY"
            X-Content-Type-Options "nosniff"
            Referrer-Policy "no-referrer"
            Strict-Transport-Security "max-age=31536000"
        }
    }

## Settings

`assets/js/config.js`: app name, RPC nodes, price URL (CoinGecko; `null` hides
prices), proxy type and delay. If you change a node or the price URL, add it to
`connect-src` in the CSP line of `index.html` too.

## Files

    run-local.sh               start it on this computer only
    run-public.sh              put it online with HTTPS (Caddy); start, status, stop
    .server/                   made by the scripts: Caddy, certificates, logs (not in git)
    index.html                 page markup and the CSP
    assets/css/app.css         all styles (dark theme, responsive, reduced-motion aware)
    assets/js/app.js           wallet creation, storage, chain connection, proxy flow
    assets/js/background.js    animated network background (gold pulses on every block)
    assets/js/config.js        settings
    assets/fonts/              Space Grotesk + Inter (self-hosted, OFL)
    vendor/polkadot/           official polkadot.js browser bundles, pinned; see VERSIONS.md
                               (api-globals-shim.js fixes a missing-global bug in the api bundle)

## What was tested

2026-12-04, import and extension signing. The real functions of `app.js` were run in
Node with the vendored bundles, against a private local dev chain (no browser):

- Import: 12- and 24-word phrases give the same address as `substrateinterface`
  (btcli's derivation); capitals and extra spaces accepted; wrong word count, bad
  checksum, same wallet twice and same name twice are refused; the stored data holds
  no part of the phrase; Create wallet unchanged.
- Extensions (simulated, signing exactly like Polkadot.js/Talisman): accounts in
  Polkadot format are matched by their 5… address; ethereum accounts and accounts
  locked to another chain are skipped; a refusing extension is skipped; only allowed
  extensions are reconnected on the next visit.
- On chain: an imported wallet and an extension wallet each added a proxy (Any,
  delay 0, 0.093 TAO reserved); a second attempt is caught before signing;
  cancelling in the extension shows "cancelled, nothing was changed" and leaves the
  chain untouched; an empty wallet gets the "send TAO first" screen.
- Not yet tested in a real browser with a real extension installed.

2026-12-03, headless Chromium:

- Mainnet (read-only): live block, TAO staked, subnet count, price; no console errors
  or CSP violations; desktop and mobile layouts.
- Wallet creation: input checks, masked phrase, Copy, "saved it" gate; the address
  matches `bittensor_wallet.Keypair.create_from_mnemonic` for the same phrase; the
  stored file is encrypted and holds no phrase.
- Mainnet signature check: an add_proxy signed by the page was validated by the
  live runtime (spec 498) and refused only for lack of funds (`Payment`); a
  corrupted copy was refused as `BadProof`.
- Full flow on a private local dev chain: fund, Add proxy, wrong password refused,
  proxy confirmed in a block; the chain then held exactly that delegate as Any,
  delay 0, with 0.093 TAO reserved; a second attempt reports "already added".
