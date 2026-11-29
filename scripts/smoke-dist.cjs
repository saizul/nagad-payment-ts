// Verifies the CommonJS build loads through the package "exports" map.
const assert = require('node:assert/strict');
const sdk = require('nagad-payment-ts');

assert.equal(typeof sdk.NagadClient, 'function');
assert.equal(sdk.BASE_URLS.live, 'https://api.mynagad.com/api/dfs');
assert.equal(sdk.formatAmount(10), '10.00');
console.log('cjs ok');
