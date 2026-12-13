#!/usr/bin/env node
/**
 * Loads public/app.js in a stub DOM and fails if the page's load path throws.
 * Catches use-before-definition and missing-function errors without a browser.
 *   node scripts/ui-smoke.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const mkEl = () => new Proxy({
  classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
  style: {}, dataset: {}, value: '', textContent: '', innerHTML: '', disabled: false, isConnected: true,
  addEventListener() {}, removeEventListener() {}, setAttribute() {}, getAttribute() { return null; },
  querySelectorAll() { return []; }, querySelector() { return null; }, insertAdjacentElement() {}, remove() {}, focus() {}, click() {},
  nextElementSibling: null, previousElementSibling: null, closest() { return null; },
}, { get(t, k) { return k in t ? t[k] : (typeof k === 'string' ? '' : undefined); }, set(t, k, v) { t[k] = v; return true; } });

const listeners = {};
const document = {
  getElementById: () => mkEl(), querySelector: () => mkEl(), querySelectorAll: () => [], createElement: () => mkEl(),
  addEventListener: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); }, body: mkEl(),
};
const sandbox = {
  document, console: { ...console, error: () => {} },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  fetch: () => new Promise(() => {}), setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
  URLSearchParams, Date, Math, JSON, Promise, Array, Object, Set, Map, Number, String, parseFloat, parseInt, isNaN, isFinite, Infinity, NaN, Intl, encodeURIComponent,
  marked: { parse: s => s }, location: { reload() {}, hash: '', search: '' }, history: { replaceState() {}, pushState() {} },
  navigator: { clipboard: { writeText() {} } }, alert() {}, confirm: () => false, addEventListener() {}, removeEventListener() {},
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);

const file = path.join(__dirname, '..', 'public', 'app.js');
try {
  vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: 'app.js' });
  for (const fn of listeners['DOMContentLoaded'] || []) fn();
  for (const v of ['home', 'picks', 'today', 'generator', 'history', 'admin']) sandbox.showView(v);
  console.log('ui-smoke: app.js loads and every view switches ✅');
} catch (e) {
  console.error('ui-smoke: LOAD ERROR ❌', e.stack.split('\n').slice(0, 3).join('\n'));
  process.exit(1);
}
