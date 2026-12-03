// The official browser bundle of @polkadot/api 17.0.2 (and 16.x) reads two
// helpers from globals that no other @polkadot bundle defines: `constants`
// and `util$1`. Without them every storage query throws
// "Cannot read properties of undefined (reading 'unwrapStorageSi')".
// Both bodies are copied from @polkadot/types 17.0.2
// (extrinsic/constants.js and util/storage.js, Apache-2.0).
// Load this file after bundle-polkadot-types.js and before bundle-polkadot-api.js.
(function (g) {
  if (!g.constants) {
    g.constants = { LATEST_EXTRINSIC_VERSION: 4 };
  }
  if (!g['util$1']) {
    g['util$1'] = {
      unwrapStorageSi: function (type) {
        return type.isPlain ? type.asPlain : type.asMap.value;
      }
    };
  }
})(globalThis);
