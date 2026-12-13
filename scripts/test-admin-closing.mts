// npx tsx scripts/test-admin-closing.mts
import assert from 'node:assert/strict';
import { adminDariProxy } from '../supabase/functions/wa-agent/admin-auth.ts';

const S = 'x'.repeat(32);
const h = (o: Record<string, string>) => new Headers(o);
assert.equal(adminDariProxy(h({ 'x-samaqu-proxy': S, 'x-samaqu-admin': 'a@b.id' }), S), 'a@b.id');
assert.equal(adminDariProxy(h({ 'x-samaqu-proxy': 'y'.repeat(32), 'x-samaqu-admin': 'a@b.id' }), S), null);
assert.equal(adminDariProxy(h({ 'x-samaqu-proxy': S }), S), null);
assert.equal(adminDariProxy(h({ 'x-samaqu-proxy': '', 'x-samaqu-admin': 'a@b.id' }), ''), null);
assert.equal(adminDariProxy(h({ 'x-samaqu-proxy': 'pendek', 'x-samaqu-admin': 'a@b.id' }), 'pendek'), null);
console.log('OK');
