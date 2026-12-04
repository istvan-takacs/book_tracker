import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findDuplicates, pickKeeper, mergeCopies } from '../js/lib/dedupe.js';

const iv = [{ name: 'Ines Vahl' }];

test('finds copies of the same book saved under different keys', () => {
    const books = [
        { key: 'hc_1', title: 'The Salt Courts', authors: iv, status: 'want' },
        { key: 'gb_x', title: 'Salt Courts: A Novel', authors: iv, status: 'read', reads: [{ finishedAt: '2025-03-01' }] },
        { key: 'gb_y', title: 'Other Book', authors: iv },
        { key: 'isbn_9780000000002', title: 'Lanternfall', authors: [{ name: 'Oren Maddox' }], isbn13: '9780000000002' },
        { key: 'ol_z', title: 'Lanternfall (Deluxe Edition)', authors: [{ name: 'Oren Maddox' }], isbn13: '9780000000002' },
    ];
    const groups = findDuplicates(books);
    assert.equal(groups.length, 2);
    assert.deepEqual(groups[0].map((b) => b.key).sort(), ['gb_x', 'hc_1']);
    assert.deepEqual(groups[1].map((b) => b.key).sort(), ['isbn_9780000000002', 'ol_z']);
});

test('different authors with the same title are not duplicates', () => {
    const books = [{ key: 'a', title: 'Home', authors: [{ name: 'A Person' }] }, { key: 'b', title: 'Home', authors: [{ name: 'Someone Else' }] }];
    assert.equal(findDuplicates(books).length, 0);
});

test('keeps the Hardcover copy and merges reads, shelf, rating and aliases', () => {
    const hc = { key: 'hc_1', title: 'The Salt Courts', authors: iv, status: 'want', addedAt: '2026-01-02', reads: [], coverUrl: null, aliases: ['isbn_1'] };
    const gb = { key: 'gb_x', title: 'The Salt Courts', authors: iv, status: 'read', rating: 9, review: 'Loved it', addedAt: '2025-01-01', coverUrl: 'c.jpg', tags: ['owned'],
        reads: [{ startedAt: '2025-02-01', finishedAt: '2025-03-01', rating: 9 }, { startedAt: '2025-02-01', finishedAt: '2025-03-01', rating: 9 }] };
    const keep = pickKeeper([gb, hc]);
    assert.equal(keep.key, 'hc_1');
    const out = mergeCopies(keep, [gb]);
    assert.equal(out.key, undefined);
    assert.equal(out.status, 'read');
    assert.equal(out.reads.length, 1, 'identical reads are de-duplicated');
    assert.equal(out.rating, 9);
    assert.equal(out.review, 'Loved it');
    assert.equal(out.coverUrl, 'c.jpg', 'gaps filled from the other copy');
    assert.equal(out.addedAt, '2025-01-01');
    assert.deepEqual(out.aliases.sort(), ['gb_x', 'isbn_1']);
});
