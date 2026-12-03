# TAO Gateway

A one-page web app for people new to Bittensor. It does two things:

1. **Create wallet**: name, then password, then shows the wallet address and the
   12-word recovery phrase (masked, Copy button only).
2. **Add proxy**: wallet address + proxy wallet address, then the wallet password.
   It sends `Proxy.add_proxy(proxy, Any, delay 0)` signed by the wallet.

Plain static files: no build step, no server code, no database.

## Where the keys live

- Keys are generated **in the visitor's browser** (polkadot.js, sr25519, 12-word
  BIP39 phrase, the same derivation as btcli). The phrase can be restored with
  `btcli wallet regen_coldkey` or any Substrate wallet app.
- Only the **password-encrypted key file** is kept, in the browser's
  localStorage (polkadot.js JSON format: scrypt + xsalsa20-poly1305).
- The recovery phrase is shown once and is never stored or sent anywhere.
- So the operator of the site never sees anyone's keys. A wallet created here
  can sign only in the same browser on the same device. If the browser's data is
  cleared, the wallet must be restored from the phrase with another tool.
- The page connects only to the RPC nodes and the price API in
  `assets/js/config.js`, enforced by the Content-Security-Policy in `index.html`.
  It refuses to run inside another site's frame.

## Adding a proxy

- Permission is **Any**: the proxy wallet can do everything the wallet can,
  including transfers. The approval screen says so before the password is asked.
- The chain locks a refundable deposit of 0.06 TAO + 0.033 TAO per proxy
  (0.093 TAO for the first one, mainnet spec 498), plus a network fee of about
  0.0001 TAO. A wallet without that much free TAO gets a "send at least X TAO" screen.
- Shown errors are in plain words (wrong password, already added, not enough TAO,
  network down).

## Run or host

Any static web server works. Serve it over **HTTPS** (or localhost), because the
browser only allows the Copy buttons on secure pages.

    python3 -m http.server 8765 --bind 127.0.0.1 --directory /root/Gentle/tao_gateway

Example Caddy site block (security headers that a `<meta>` tag cannot set):

    wallet.example.com {
        root * /root/Gentle/tao_gateway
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

    index.html                 page markup and the CSP
    assets/css/app.css         all styles (dark theme, responsive, reduced-motion aware)
    assets/js/app.js           wallet creation, storage, chain connection, proxy flow
    assets/js/background.js    animated network background (gold pulses on every block)
    assets/js/config.js        settings
    assets/fonts/              Space Grotesk + Inter (self-hosted, OFL)
    vendor/polkadot/           official polkadot.js browser bundles, pinned; see VERSIONS.md
                               (api-globals-shim.js fixes a missing-global bug in the api bundle)

## What was tested (2026-12-03, headless Chromium)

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
