// The package also ships a CommonJS build.
const { NagadClient, formatAmount, parseCallback } = require('nagad-payment-ts');

console.log(typeof NagadClient, formatAmount(99.5));
console.log(parseCallback('payment_ref_id=REF1&status=Success&order_id=ORD1'));
