// Settings for TAO Gateway. Edit here, then reload the page.
//
// If you change `endpoints` or `priceUrl`, also update the
// Content-Security-Policy "connect-src" list in index.html, or the browser
// will block the connection.
window.TAO_GATEWAY_CONFIG = Object.freeze({
  appName: 'TAO Gateway',

  // Bittensor mainnet RPC nodes, tried in order (the next one is used if a
  // node drops).
  endpoints: [
    'wss://entrypoint-finney.opentensor.ai:443',
    'wss://lite.chain.opentensor.ai:443'
  ],

  // TAO price in USD for the stats bar. Set to null to hide prices.
  priceUrl: 'https://api.coingecko.com/api/v3/simple/price?ids=bittensor&vs_currencies=usd&include_24hr_change=true',

  // Bittensor addresses use the generic Substrate format (they start with 5).
  ss58Format: 42,

  // Proxy permission added by "Add proxy". Any = full access.
  proxyType: 'Any',
  proxyDelay: 0
});
