import assert from 'node:assert/strict';
import { PAYMENT_APPS, paymentPhone } from '../paymentAppModel.ts';

assert.equal(paymentPhone('+91 98765 43210'), '9876543210');
assert.equal(paymentPhone('98765-43210'), '9876543210');
assert.equal(paymentPhone('0919876543210'), null, 'a mistyped prefix must not silently point to another recipient');
assert.equal(paymentPhone('+1 9876543210'), null, 'foreign contacts are not treated as Indian UPI numbers');
assert.equal(paymentPhone('12345'), null);
assert.equal(new Set(PAYMENT_APPS.map((app) => app.packageName)).size, 6);
assert.deepEqual(PAYMENT_APPS.map((app) => app.label), ['Google Pay', 'PhonePe', 'Paytm', 'BHIM', 'CRED', 'Amazon Pay']);
console.log('payment app recipients and picker choices passed');
