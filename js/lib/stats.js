// Reading statistics. Every number here is derived from `reads[]` entries,
// so re-reads count once per finished read.

import { parseDay, daysBetween } from './dates.js';

/** The year a read was finished: from its date, or a year chosen when marking old reads. */
export function readYear(r) {
    return r.finishedAt ? Number(r.finishedAt.slice(0, 4)) : r.finishedYear ? Number(r.finishedYear) : null;
}

/** A finished read: dated, year-only ("read in 2019"), or date unknown ("I don't remember"). */
export function isFinished(r) {
    return !!(r && !r.abandonedAt && (r.finishedAt || r.finishedYear || r.dateUnknown));
}

/**
 * Flatten books into finished reads within `year` (or every year when null).
 * Year-only reads count in their year; undated reads only count all-time.
 */
export function finishedReads(books, year = null) {
    const out = [];
    for (const book of books) {
        for (const r of book.reads || []) {
            if (!isFinished(r)) continue;
            if (year && readYear(r) !== Number(year)) continue;
            out.push({ book, read: r });
        }
    }
    return out;
}

const avg = (xs) => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : null);
const round1 = (v) => (v == null ? null : Math.round(v * 10) / 10);

export function computeStats(books, { year = null } = {}) {
    const reads = finishedReads(books, year);
    const ratings = reads.map((x) => x.read.rating).filter((r) => r != null);
    const pages = reads.map((x) => x.book.pageCount).filter(Boolean);

    const perMonth = Array(12).fill(0);
    for (const { read } of reads) if (read.finishedAt) perMonth[Number(read.finishedAt.slice(5, 7)) - 1]++;

    const ratingDistribution = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i + 1, 0]));
    for (const r of ratings) ratingDistribution[r]++;

    const formats = { print: 0, ebook: 0, audio: 0, mixed: 0 };
    for (const { read } of reads) {
        const f = read.formats?.length ? read.formats : [];
        for (const x of f) if (x in formats) formats[x]++;
        if (f.length > 1) formats.mixed++;
    }

    const durations = reads
        .filter(({ read }) => read.startedAt && read.finishedAt)
        .map(({ read }) => daysBetween(read.startedAt, read.finishedAt) + 1)
        .filter((d) => d > 0);

    const byAuthor = new Map();
    for (const { book, read } of reads) {
        const name = book.authors?.[0]?.name;
        if (!name) continue;
        const e = byAuthor.get(name) || { name, count: 0, ratings: [] };
        e.count++;
        if (read.rating != null) e.ratings.push(read.rating);
        byAuthor.set(name, e);
    }
    const topAuthors = [...byAuthor.values()]
        .map((e) => ({ name: e.name, count: e.count, average: round1(avg(e.ratings)) }))
        .sort((a, b) => b.count - a.count || (b.average ?? 0) - (a.average ?? 0))
        .slice(0, 5);

    return {
        books: reads.length,
        pages: pages.reduce((s, v) => s + v, 0),
        averageRating: round1(avg(ratings)),
        perMonth,
        ratingDistribution,
        formats,
        averageLength: pages.length ? Math.round(avg(pages)) : null,
        averageDaysToFinish: durations.length ? Math.round(avg(durations)) : null,
        topAuthors,
    };
}

/** Goal progress: how far ahead (+) or behind (−) of an even pace you are. */
export function goalProgress(readCount, goal, today) {
    if (!goal) return null;
    const year = Number(today.slice(0, 4));
    const start = Date.UTC(year, 0, 1);
    const end = Date.UTC(year + 1, 0, 1);
    const fraction = (parseDay(today) - start + 86400000) / (end - start);
    const expected = Math.round(goal * fraction);
    return {
        read: readCount,
        goal,
        percent: Math.min(100, Math.round((readCount / goal) * 100)),
        expected,
        aheadBy: readCount - expected,
        done: readCount >= goal,
    };
}

/** 1 → "1st", 22 → "22nd", 113 → "113th". */
export function ordinal(n) {
    const tens = n % 100;
    const suffix = tens >= 11 && tens <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
    return `${n}${suffix}`;
}

/**
 * Numbers about one read, for the "You finished" sheet: how long it took,
 * your pace, how that compares with your other dated reads, and where it
 * puts you this year. `read` may be unsaved (the sheet's current state);
 * `readIndex` is its position in book.reads when it is already saved.
 */
export function readSummary(book, read, { books = [], today, goal = null, readIndex = null } = {}) {
    const finishedAt = read.finishedAt || today;
    const days = read.startedAt && finishedAt >= read.startedAt ? daysBetween(read.startedAt, finishedAt) + 1 : null;
    const pages = book.pageCount || null;
    const listened = (read.formats || []).includes('audio') && !(read.formats || []).some((f) => f !== 'audio');
    const audioSeconds = listened && book.audioSeconds ? book.audioSeconds : null;

    const others = [];
    for (const b of books) {
        (b.reads || []).forEach((r, i) => {
            if (b.key === book.key && (r === read || i === readIndex)) return;
            if (isFinished(r)) others.push({ book: b, read: r });
        });
    }
    const dated = others.filter(({ read: r }) => r.startedAt && r.finishedAt && r.finishedAt >= r.startedAt)
        .map(({ book: b, read: r }) => ({ days: daysBetween(r.startedAt, r.finishedAt) + 1, pages: b.pageCount || null }));
    const averageDays = dated.length >= 2 ? Math.round(avg(dated.map((d) => d.days))) : null;
    const paces = dated.filter((d) => d.pages).map((d) => d.pages / d.days);
    const averagePagesPerDay = paces.length >= 2 ? Math.round(avg(paces)) : null;

    const year = (read.finishedAt || (read.finishedYear ? `${read.finishedYear}` : null) || (read.dateUnknown ? null : today))?.slice(0, 4) || null;
    const bookNumber = year ? others.filter(({ read: r }) => String(readYear(r)) === year).length + 1 : null;
    return {
        days,
        pages,
        pagesPerDay: days && pages ? Math.round(pages / days) : null,
        audioSeconds,
        minutesPerDay: days && audioSeconds ? Math.round(audioSeconds / 60 / days) : null,
        averageDays,
        daysVsAverage: days && averageDays ? days - averageDays : null,
        averagePagesPerDay,
        year,
        bookNumber,
        goal: goal || null,
        goalLeft: goal && bookNumber ? Math.max(0, goal - bookNumber) : null,
    };
}
