// Verifies the ESM build loads through the package "exports" map.
import assert from 'node:assert/strict';
import { NagadClient, BASE_URLS, formatAmount } from 'nagad-payment-ts';

assert.equal(typeof NagadClient, 'function');
assert.equal(BASE_URLS.live, 'https://api.mynagad.com/api/dfs');
assert.equal(formatAmount('5.5'), '5.50');
console.log('esm ok');
