import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeStats, goalProgress, finishedReads, readSummary, ordinal } from '../js/lib/stats.js';

const read = (finishedAt, rating, extra = {}) => ({ startedAt: null, finishedAt, rating, formats: ['print'], ...extra });
const books = [
    { title: 'A', pageCount: 500, authors: [{ name: 'Ines Vahl' }], reads: [read('2024-09-10', 9), read('2026-03-21', 10, { startedAt: '2026-03-03', formats: ['print', 'audio'] })] },
    { title: 'B', pageCount: 300, authors: [{ name: 'Ines Vahl' }], reads: [read('2026-09-05', 9)] },
    { title: 'C', pageCount: 400, authors: [{ name: 'Kenji Ard' }], reads: [read('2026-04-01', 7, { formats: ['ebook'] })] },
    { title: 'D', pageCount: 200, authors: [{ name: 'Lena Voss' }], reads: [read('2026-05-01', null)] },
    { title: 'E', authors: [{ name: 'X' }], reads: [{ startedAt: '2026-10-01', finishedAt: null }] },
];

test('re-reads count once per finished read, filtered by year', () => {
    assert.equal(finishedReads(books, 2026).length, 4);
    assert.equal(finishedReads(books).length, 5);
});

test('totals, months, ratings and formats for 2026', () => {
    const s = computeStats(books, { year: 2026 });
    assert.equal(s.books, 4);
    assert.equal(s.pages, 1400);
    assert.equal(s.averageRating, 8.7);
    assert.deepEqual(s.perMonth, [0, 0, 1, 1, 1, 0, 0, 0, 1, 0, 0, 0]);
    assert.equal(s.ratingDistribution[9], 1);
    assert.equal(s.ratingDistribution[10], 1);
    assert.deepEqual(s.formats, { print: 3, ebook: 1, audio: 1, mixed: 1 });
    assert.equal(s.averageDaysToFinish, 19);
    assert.equal(s.topAuthors[0].name, 'Ines Vahl');
    assert.equal(s.topAuthors[0].average, 9.5);
});

test('goal progress against an even pace', () => {
    const g = goalProgress(20, 24, '2026-10-19');
    assert.equal(g.expected, 19);
    assert.equal(g.aheadBy, 1);
    assert.equal(g.percent, 83);
    assert.equal(goalProgress(5, 0, '2026-10-19'), null);
});

test('year-only and undated reads (marked in bulk) count correctly', () => {
    const old = [
        { title: 'S1', pageCount: 300, authors: [{ name: 'A' }], reads: [{ finishedAt: null, finishedYear: 2019, rating: 8, formats: ['print'], bulk: true }] },
        { title: 'S2', pageCount: 300, authors: [{ name: 'A' }], reads: [{ finishedAt: null, finishedYear: 2019, rating: 8, formats: ['print'], bulk: true }] },
        { title: 'S3', pageCount: 300, authors: [{ name: 'A' }], reads: [{ finishedAt: null, dateUnknown: true, rating: 7, formats: ['print'], bulk: true }] },
        { title: 'Now', authors: [{ name: 'B' }], reads: [{ startedAt: '2026-10-01', finishedAt: null }] },
    ];
    const y2019 = computeStats(old, { year: 2019 });
    assert.equal(y2019.books, 2);
    assert.deepEqual(y2019.perMonth, Array(12).fill(0), 'no month for year-only reads');
    assert.equal(computeStats(old, { year: 2026 }).books, 0, 'undated reads are not in a specific year');
    assert.equal(computeStats(old).books, 3, 'all-time counts year-only and undated, not reads in progress');
});

test('ordinal suffixes', () => {
    assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st', '111th']);
});

test('read summary: days, pace, comparison with your average and place in the year', () => {
    const library = [
        { key: 'x', pageCount: 300, reads: [{ startedAt: '2026-01-01', finishedAt: '2026-01-10' }] }, // 10 days, 30 a day
        { key: 'y', pageCount: 400, reads: [{ startedAt: '2026-02-01', finishedAt: '2026-02-20' }] }, // 20 days, 20 a day
        { key: 'z', reads: [{ finishedYear: 2025 }] },
    ];
    const book = { key: 'n', pageCount: 240, reads: [] };
    const s = readSummary(book, { startedAt: '2026-03-01', finishedAt: '2026-03-08', formats: ['print'] }, { books: [...library, book], today: '2026-03-08', goal: 12 });
    assert.equal(s.days, 8);
    assert.equal(s.pages, 240);
    assert.equal(s.pagesPerDay, 30);
    assert.equal(s.averageDays, 15);
    assert.equal(s.daysVsAverage, -7);
    assert.equal(s.averagePagesPerDay, 25);
    assert.equal(s.year, '2026');
    assert.equal(s.bookNumber, 3);
    assert.equal(s.goalLeft, 9);
});

test('read summary: audio-only reads use listening time; no start date means no pace', () => {
    const book = { key: 'a', pageCount: 300, audioSeconds: 36000, reads: [] };
    const audio = readSummary(book, { startedAt: '2026-05-01', finishedAt: '2026-05-10', formats: ['audio'] }, { books: [book], today: '2026-05-10' });
    assert.equal(audio.audioSeconds, 36000);
    assert.equal(audio.minutesPerDay, 60);
    assert.equal(audio.averageDays, null, 'needs at least 2 other dated reads');
    const undated = readSummary(book, { finishedAt: '2026-05-10', formats: ['print'] }, { books: [book], today: '2026-05-10' });
    assert.equal(undated.days, null);
    assert.equal(undated.pagesPerDay, null);
    assert.equal(undated.bookNumber, 1);
});

test('read summary: editing a read does not compare it with itself', () => {
    const book = { key: 'a', pageCount: 100, reads: [{ startedAt: '2026-01-01', finishedAt: '2026-01-05' }] };
    const s = readSummary(book, { startedAt: '2026-01-01', finishedAt: '2026-01-05' }, { books: [book], today: '2026-06-01', readIndex: 0 });
    assert.equal(s.bookNumber, 1);
});
