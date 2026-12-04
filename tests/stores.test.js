import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regionFromLocale, storeLinks } from '../js/lib/stores.js';
import { csvCell } from '../js/actions.js';

test('store region from the device language, UK by default', () => {
    assert.equal(regionFromLocale('en-US'), 'us');
    assert.equal(regionFromLocale('de-DE'), 'de');
    assert.equal(regionFromLocale('hu-HU'), 'gb');
    assert.equal(regionFromLocale('en'), 'gb');
});

test('store links follow the region', () => {
    const us = storeLinks('dune', 'us');
    assert.ok(us.some(([, , url]) => url.startsWith('https://bookshop.org/')));
    const de = storeLinks('dune', 'de');
    assert.ok(de.every(([, , url]) => !url.includes('bookshop')));
    assert.ok(de.some(([, , url]) => url.includes('amazon.de')));
});

test('CSV cells are quoted and cannot start a spreadsheet formula', () => {
    assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
    assert.equal(csvCell('+1'), `"'+1"`);
    assert.equal(csvCell('-2'), `"'-2"`);
    assert.equal(csvCell('@me'), `"'@me"`);
    assert.equal(csvCell('Dune'), '"Dune"');
    assert.equal(csvCell(null), '""');
});
