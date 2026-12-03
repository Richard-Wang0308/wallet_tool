# Vendored polkadot.js browser bundles

Copied unchanged from the npm tarballs below. Each tarball was checked against
the `dist.integrity` (sha512) published on registry.npmjs.org on 2026-12-03.

| File | Package | Version | sha256 of the file |
|---|---|---|---|
| bundle-polkadot-util.js | @polkadot/util | 14.0.3 | 0b38e115c6a0728571b029c618e8f37f59fd64eb95f5e617d64f15ef0cac0148 |
| bundle-polkadot-util-crypto.js | @polkadot/util-crypto | 14.0.3 | 1625460d640c9f78fff9f48d89b22977b1845abd69b097ca6282671258a3fa80 |
| bundle-polkadot-keyring.js | @polkadot/keyring | 14.0.3 | 6c73807f94f99bd7150ef23f5d8895344e7340d906876cb0d8119cc6733b91db |
| bundle-polkadot-types.js | @polkadot/types | 17.0.2 | 1b28dc1c95da1a7694dfc2163c31aaafc0cea8b4e6e826e4f3f70fac4cdde1fa |
| bundle-polkadot-api.js | @polkadot/api | 17.0.2 | 9f035d2ca8ef5a93ab7eceb939cd0c6cce01a2162a374d1830dc0cbe82249bcc |

`api-globals-shim.js` is ours: it supplies two helpers the api bundle expects
as globals (see the comment in the file).

License: Apache-2.0 (see LICENSE).

Check the files have not changed:

    cd vendor/polkadot && sha256sum bundle-*.js
