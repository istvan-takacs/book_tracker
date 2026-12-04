// Everything the reader can do, in one place. Each action updates the store
// and, where it changes something they might regret, offers Undo.

import { store } from './store.js';
import { toast } from './ui.js';
import { todayIso } from './lib/dates.js';
import { normalize } from './lib/text.js';
import { resolveFollow } from './lib/follow.js';
import { importGoodreads as parseGoodreads } from './lib/goodreads.js';
import { sameBook } from './lib/merge.js';
import { isFinished } from './lib/stats.js';
import { findDuplicates, pickKeeper, mergeCopies } from './lib/dedupe.js';
import { lookupIsbn, searchAll } from './api.js';

export const SHELF_LABELS = { want: 'TBR', reading: 'Reading', read: 'Read', dnf: 'DNF', upcoming: 'Upcoming' };

const META_FIELDS = ['hardcoverId', 'googleVolumeId', 'slug', 'isbn13', 'title', 'subtitle', 'authors', 'series', 'releaseDate', 'datePrecision',
    'coverUrl', 'description', 'pageCount', 'audioSeconds', 'narrator', 'publisher', 'firstPublished', 'genres',
    'contentWarnings', 'rating', 'ratingsCount', 'readersCount', 'verified', 'sources', 'similarIds', 'editions', 'manual'];

/** Book metadata worth keeping in Firestore; `rating` from sources is stored as communityRating. */
export function metaOf(meta) {
    const out = {};
    for (const f of META_FIELDS) if (meta?.[f] !== undefined && meta[f] !== null) out[f] = meta[f];
    if ('rating' in out) { out.communityRating = out.rating; delete out.rating; }
    if (out.editions) out.editions = out.editions.slice(0, 10);
    return out;
}

export const authorKey = (a) => (a?.id ? `hc_${a.id}` : `name_${normalize(a?.name).replace(/ /g, '-')}`);
export const seriesKey = (s) => (s?.id ? `hc_${s.id}` : s?.name ? `name_${normalize(s.name).replace(/ /g, '-')}` : null);

function snapshot(key) {
    const b = store.get('books', key);
    return b ? structuredClone(b) : null;
}

/**
 * Undo that restores only the fields an action changed, so anything saved
 * in the meantime (progress logged a second later) survives. A book that
 * didn't exist before is removed again.
 */
function undoPatch(key, before, patch) {
    if (!before) return () => store.remove('books', key);
    const restore = {};
    for (const f of Object.keys(patch)) restore[f] = before[f] === undefined ? null : structuredClone(before[f]);
    return () => store.save('books', key, restore);
}

// ─── One library copy per book ──────────────────────────────────────

/**
 * Move a library book to a new key (its Hardcover key), keeping your data
 * and remembering the old key so old links still open it. If a copy already
 * exists under the new key, the two are merged.
 */
export function rekeyBook(oldKey, newKey, meta = null) {
    const old = store.get('books', oldKey);
    if (!old || !newKey || oldKey === newKey) return;
    const target = store.get('books', newKey);
    const fresh = meta ? metaOf(meta) : {};
    const doc = target ? mergeCopies(target, [old]) : (({ key, ...rest }) => ({ ...rest, aliases: [...new Set([...(old.aliases || []), oldKey])] }))(old);
    // Hardcover's metadata replaces the secondary source's; your data stays
    Object.assign(doc, fresh);
    store.batch([{ collection: 'books', key: newKey, doc }, { collection: 'books', key: oldKey, remove: true }]);
}

/**
 * The key to write `meta` under: its library copy's key if you already have
 * the book (from any source). A Hardcover result upgrades a copy saved from
 * Google Books or Open Library to the Hardcover key.
 */
export function resolveKey(meta) {
    const lib = store.findBook(meta);
    if (!lib) return meta.key;
    if (lib.key !== meta.key && meta.key?.startsWith('hc_') && !lib.key.startsWith('hc_')) {
        rekeyBook(lib.key, meta.key, meta);
        return meta.key;
    }
    return lib.key;
}

// ─── Shelves and reads ──────────────────────────────────────────────

/** Add or move a book to a shelf. */
export async function setShelf(meta, status, { quiet = false } = {}) {
    const key = resolveKey(meta);
    const before = snapshot(key);
    const now = new Date().toISOString();
    const patch = { ...(before ? {} : metaOf(meta)), status, addedAt: before?.addedAt || now, updatedAt: now };
    if (status === 'reading') {
        const reads = [...(before?.reads || [])];
        const last = reads[reads.length - 1];
        if (!last || isFinished(last) || last.abandonedAt) reads.push({ startedAt: todayIso(), finishedAt: null, rating: null, formats: [store.settings.defaultFormat || 'print'], ...(reads.some(isFinished) ? { reread: true } : {}) });
        patch.reads = reads;
        patch.progress = before?.status === 'reading' ? before.progress : { fraction: 0, mode: before?.progress?.mode || null, updatedAt: now };
    }
    if (status === 'dnf') {
        const reads = [...(before?.reads || [])];
        const last = reads[reads.length - 1];
        if (last && !isFinished(last)) reads[reads.length - 1] = { ...last, abandonedAt: todayIso(), stoppedAt: before?.progress?.fraction ?? null };
        patch.reads = reads;
    }
    await store.save('books', key, patch);
    if (!quiet) toast(`${before ? 'Moved' : 'Added'} ${meta.title} to ${SHELF_LABELS[status]}`, { undo: undoPatch(key, before, patch) });
}

export async function removeBook(key) {
    const before = snapshot(key);
    if (!before) return;
    await store.remove('books', key);
    toast(`Removed ${before.title} from your library`, { undo: () => store.put('books', key, before) });
}

/** A radar find you don't want: hidden from Upcoming, and not added again. */
export async function dismissRelease(key) {
    const before = snapshot(key);
    if (!before) return;
    const patch = { status: 'dismissed', isNew: false, updatedAt: new Date().toISOString() };
    await store.save('books', key, patch);
    toast(`Hid ${before.title}. It won’t be suggested again.`, { undo: undoPatch(key, before, patch) });
}

export async function updateProgress(key, fraction, mode) {
    await store.save('books', key, { progress: { fraction, mode, updatedAt: new Date().toISOString() }, updatedAt: new Date().toISOString() });
}

export async function startReread(meta) {
    const key = resolveKey(meta);
    const before = snapshot(key);
    const reads = [...(before?.reads || []), { startedAt: todayIso(), finishedAt: null, rating: null, formats: [store.settings.defaultFormat || 'print'], reread: true }];
    const patch = { ...(before ? {} : metaOf(meta)), status: 'reading', reads, progress: { fraction: 0, mode: before?.progress?.mode || null, updatedAt: new Date().toISOString() } };
    await store.save('books', key, patch);
    toast(`Started a re-read of ${meta.title}`, { undo: undoPatch(key, before, patch) });
}

/**
 * Finish (or re-rate) a read. `followAuthor` / `followSeries` are the reader's
 * explicit choices (true/false) or null for the rating-based default.
 */
export async function finishBook(meta, { rating, startedAt, finishedAt, formats, review, followAuthor = null, followSeries = null, readIndex = null }) {
    const key = resolveKey(meta);
    const before = snapshot(key);
    const reads = [...(before?.reads || [])];
    const entry = { startedAt: startedAt || null, finishedAt: finishedAt || null, rating, formats: formats?.length ? formats : ['print'] };
    let idx = readIndex ?? reads.findIndex((r) => !isFinished(r) && !r.abandonedAt);
    // editing a read marked 'read in 2019' / 'date unknown' keeps that unless a date is given
    const prev = idx >= 0 && idx != null ? reads[idx] : null;
    if (!entry.finishedAt && !(prev && (prev.finishedYear || prev.dateUnknown))) entry.finishedAt = todayIso();
    if (entry.finishedAt) Object.assign(entry, { finishedYear: null, dateUnknown: false });
    if (idx === -1 || idx == null) { reads.push(entry); idx = reads.length - 1; }
    else reads[idx] = { ...reads[idx], ...entry, startedAt: entry.startedAt || reads[idx].startedAt };
    const latest = [...reads].reverse().find((r) => isFinished(r));
    const patch = {
        ...(before ? {} : metaOf(meta)),
        status: 'read', reads, rating: latest?.rating ?? rating,
        review: review ?? before?.review ?? null,
        progress: { fraction: 1, mode: before?.progress?.mode || null, updatedAt: new Date().toISOString() },
        updatedAt: new Date().toISOString(),
    };
    await store.save('books', key, patch);

    const followed = [];
    const undoFollows = [];
    const authors = (meta.authors || before?.authors || []).slice(0, 2);
    if (resolveFollow(rating, followAuthor)) {
        for (const a of authors) {
            const doc = authorDoc(a);
            if (doc?.followed) continue;
            const prevDoc = doc ? structuredClone(doc) : null;
            const k = await followAuthorAction(a, { quiet: true, via: key });
            followed.push(a.name);
            undoFollows.push(() => (prevDoc ? store.put('authors', prevDoc.key, prevDoc) : store.remove('authors', k)));
        }
    }
    const series = meta.series || before?.series;
    const sKey = seriesKey(series);
    if (sKey) {
        const existing = store.get('series', sKey);
        const prevSeries = existing ? structuredClone(existing) : null;
        undoFollows.push(() => store.put('series', sKey, prevSeries));
        const maxPositionRead = Math.max(existing?.maxPositionRead || 0, series.position || 0);
        const follow = resolveFollow(rating, followSeries);
        if (follow || existing) {
            await store.save('series', sKey, { id: series.id || null, name: series.name, authorNames: authors.map((a) => a.name), followed: follow ? true : !!existing?.followed, maxPositionRead, followedVia: existing?.followedVia || key });
            if (follow && !existing?.followed) followed.push(series.name);
        }
    }
    const tail = followed.length ? ` · now following ${followed.join(' and ')}` : '';
    const undoBook = undoPatch(key, before, patch);
    toast(`Rated ${meta.title} ${rating} out of 10${tail}`, { undo: async () => { await undoBook(); for (const u of undoFollows) await u(); } });
}

// ─── Authors and series ─────────────────────────────────────────────

/** Your saved record for an author, whether it is keyed by Hardcover ID or by name. */
export function authorDoc(author) {
    if (!author) return null;
    const n = normalize(author.name);
    return store.get('authors', authorKey(author))
        || [...store.authors.values()].find((a) => (author.id && a.hardcoverId === author.id) || (n && normalize(a.name) === n))
        || null;
}

/** Move a name-keyed author to their Hardcover key once the ID is known. */
export function rekeyAuthor(oldKey, hardcoverId) {
    const old = store.get('authors', oldKey);
    const newKey = `hc_${hardcoverId}`;
    if (!old || oldKey === newKey) return newKey;
    const { key, ...rest } = old;
    const target = store.get('authors', newKey);
    const doc = { ...rest, ...(target || {}), hardcoverId, followed: !!(old.followed || target?.followed), unmatchedAt: null };
    delete doc.key;
    store.batch([{ collection: 'authors', key: newKey, doc }, { collection: 'authors', key: oldKey, remove: true }]);
    return newKey;
}

/** Follow an author. Returns the key their record is saved under. */
export async function followAuthorAction(author, { quiet = false, via = null } = {}) {
    let existing = authorDoc(author);
    let key = existing?.key || authorKey(author);
    if (existing && author.id && !existing.hardcoverId) { key = rekeyAuthor(existing.key, author.id); existing = store.get('authors', key); }
    if (existing?.followed) return key;
    await store.save('authors', key, { hardcoverId: author.id || existing?.hardcoverId || null, name: author.name, followed: true, followedVia: via || existing?.followedVia || null, followedAt: new Date().toISOString() });
    if (!quiet) toast(`Following ${author.name}. Their new books will show in Upcoming.`, { undo: () => store.save('authors', key, { followed: false }) });
    return key;
}

export async function unfollowAuthor(author) {
    const key = authorDoc(author)?.key || authorKey(author);
    await store.save('authors', key, { name: author.name, followed: false });
    toast(`Stopped following ${author.name}`, { undo: () => store.save('authors', key, { followed: true }) });
}

export async function setSeriesFollow(series, followed) {
    const key = seriesKey(series);
    if (!key) return;
    await store.save('series', key, { id: series.id || null, name: series.name, followed });
    toast(followed ? `Following ${series.name}` : `Stopped following ${series.name}`, { undo: () => store.save('series', key, { followed: !followed }) });
}

// ─── Release dates and manual books ─────────────────────────────────

export async function setReleaseDate(meta, { date, sourceUrl = null, note = null }) {
    const key = resolveKey(meta);
    const before = snapshot(key);
    const patch = {
        ...(before ? {} : { ...metaOf(meta), status: 'upcoming', addedAt: new Date().toISOString() }),
        releaseDateOverride: { date, sourceUrl, note, setAt: new Date().toISOString() },
    };
    await store.save('books', key, patch);
    toast(`Release date set for ${meta.title}`, { undo: undoPatch(key, before, patch) });
}

export async function clearReleaseOverride(key) {
    const b = store.get('books', key);
    if (!b) return;
    const { releaseDateOverride, ...rest } = b;
    await store.put('books', key, rest);
}

export async function addManualBook({ title, author, seriesName, position, date, status = 'want' }) {
    const key = `manual_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const meta = {
        key, title, manual: true, verified: false,
        authors: author ? [{ id: null, name: author }] : [],
        series: seriesName ? { id: null, name: seriesName, position: position ? Number(position) : null } : null,
        releaseDate: date || null, datePrecision: date ? 'day' : 'none',
    };
    await store.save('books', key, { ...metaOf(meta), status, addedAt: new Date().toISOString() });
    toast(`Added ${title}`, { undo: () => store.remove('books', key) });
    return key;
}

export async function setGoal(year, goal) {
    await store.saveSettings({ goals: { [year]: goal || null } });
}

// ─── Duplicates ─────────────────────────────────────────────────────

/** Library books saved more than once (from different sources). */
export function libraryDuplicates() {
    return findDuplicates([...store.books.values()]).map((group) => {
        const keep = pickKeeper(group);
        return { keep, others: group.filter((b) => b !== keep) };
    });
}

/** Merge every duplicate group into its best copy, with one Undo. */
export async function mergeDuplicates(groups = libraryDuplicates()) {
    if (!groups.length) return;
    const before = groups.flatMap(({ keep, others }) => [keep, ...others].map((b) => structuredClone(b)));
    const ops = groups.flatMap(({ keep, others }) => [
        { collection: 'books', key: keep.key, doc: mergeCopies(keep, others) },
        ...others.map((o) => ({ collection: 'books', key: o.key, remove: true })),
    ]);
    await store.batch(ops);
    toast(`Merged ${groups.length === 1 ? '1 book' : `${groups.length} books`} saved more than once`, {
        undo: () => store.batch(before.map(({ key, ...doc }) => ({ collection: 'books', key, doc }))),
    });
}

// ─── Goodreads import ───────────────────────────────────────────────

async function pool(items, size, fn, onEach) {
    let i = 0, done = 0;
    const workers = Array.from({ length: size }, async () => {
        while (i < items.length) {
            const idx = i++;
            try { await fn(items[idx], idx); } catch (e) { console.warn('[import]', items[idx]?.title, e); }
            onEach?.(++done, items.length);
        }
    });
    await Promise.all(workers);
}

/**
 * Find Hardcover/Google metadata for an imported row. Uses the 'bulk'
 * priority, which waits for Hardcover's request budget instead of giving up,
 * so long imports still get matched (just more slowly).
 */
async function matchImported(row) {
    if (row.isbn13) {
        const byIsbn = await lookupIsbn(row.isbn13, { priority: 'bulk' }).catch(() => null);
        if (byIsbn) return byIsbn;
    }
    const q = `${row.title} ${row.authors[0]?.name || ''}`.trim();
    const res = await searchAll(q, { priority: 'bulk' }).catch(() => null);
    const found = res?.books?.find((b) => b.verified && sameBook(b, row)) || res?.books?.find((b) => sameBook(b, row));
    return found || null;
}

/**
 * Import a Goodreads export. Each book is saved as soon as it is matched,
 * so closing the app part-way keeps what was done; importing the same file
 * again skips books already in the library.
 */
export async function importGoodreadsFile(text, { onProgress } = {}) {
    const { books, summary } = parseGoodreads(text);
    const authorsSeen = new Map();
    let matched = 0, already = 0;
    const startedAt = Date.now();
    await store.saveSettings({ importInProgress: { total: books.length, done: 0, startedAt: new Date(startedAt).toISOString() } });
    await pool(books, 2, async (row) => {
        const found = store.findBook({ title: row.title, authors: row.authors, isbn13: row.isbn13, key: null });
        const meta = found ? null : await matchImported(row);
        if (found) already++; else if (meta) matched++;
        const key = found ? found.key : meta ? resolveKey(meta) : (row.isbn13 ? `isbn_${row.isbn13}` : `gr_${row.goodreadsId}`);
        const existing = store.get('books', key);
        const base = existing ? {} : meta ? metaOf(meta) : metaOf({ title: row.title, authors: row.authors, isbn13: row.isbn13, pageCount: row.pageCount, publisher: row.publisher, verified: false, series: row.seriesHint });
        await store.save('books', key, {
            ...base,
            status: existing?.status && !['want', 'upcoming', 'dismissed'].includes(existing.status) ? existing.status : row.status,
            rating: existing?.rating ?? row.rating,
            reads: existing?.reads?.length ? existing.reads : row.reads,
            review: existing?.review || row.review,
            owned: existing?.owned || row.owned,
            tags: [...new Set([...(existing?.tags || []), ...row.customShelves])],
            addedAt: existing?.addedAt || (row.addedAt ? `${row.addedAt}T12:00:00.000Z` : new Date().toISOString()),
            importedFrom: existing?.importedFrom || 'goodreads',
        });
        if (row.status === 'read' && (row.rating ?? 0) >= 6) {
            for (const a of ((meta || found)?.authors || row.authors).slice(0, 1)) authorsSeen.set(normalize(a.name), a);
        }
    }, (done, total) => {
        const eta = done ? Math.round(((Date.now() - startedAt) / done) * (total - done) / 1000) : null;
        if (done % 10 === 0) store.saveSettings({ importInProgress: { total, done, startedAt: new Date(startedAt).toISOString() } });
        onProgress?.(done, total, eta);
    });
    await store.saveSettings({ lastImportAt: new Date().toISOString(), lastImportCount: books.length, importInProgress: null });
    const suggestions = [...authorsSeen.values()].filter((a) => !authorDoc(a)?.followed);
    return { summary: { ...summary, matched, already }, suggestions };
}

export async function followMany(authors) {
    for (const a of authors) await followAuthorAction(a, { quiet: true, via: 'goodreads-import' });
    toast(`Following ${authors.length === 1 ? '1 author' : `${authors.length} authors`}`);
}

// ─── Export and restore ─────────────────────────────────────────────

function download(name, type, text) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Settings that must not travel in a backup file (the private calendar link). */
const PRIVATE_SETTINGS = ['calendarToken', 'importInProgress'];

export function exportJson() {
    const settings = Object.fromEntries(Object.entries(store.settings).filter(([k]) => !PRIVATE_SETTINGS.includes(k)));
    const data = {
        app: 'book-tracker', version: 1, exportedAt: new Date().toISOString(),
        books: Object.fromEntries(store.books), authors: Object.fromEntries(store.authors), series: Object.fromEntries(store.series), settings,
    };
    download(`book-tracker-backup-${todayIso()}.json`, 'application/json', JSON.stringify(data, null, 2));
}

/** CSV cell: quoted, and text that a spreadsheet would run as a formula is made inert. */
export function csvCell(v) {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
}

export function exportCsv() {
    const cols = ['Title', 'Authors', 'Series', 'Book in series', 'Shelf', 'Your rating (out of 10)', 'Times read', 'Last finished', 'Formats', 'ISBN-13', 'Pages', 'Review'];
    const rows = [...store.books.values()].filter((b) => !['upcoming', 'dismissed'].includes(b.status)).map((b) => {
        const finished = (b.reads || []).filter((r) => isFinished(r));
        const last = finished[finished.length - 1];
        return [b.title, (b.authors || []).map((a) => a.name).join('; '), b.series?.name, b.series?.position, SHELF_LABELS[b.status] || b.status, b.rating, finished.length,
            last?.finishedAt || last?.finishedYear, [...new Set(finished.flatMap((r) => r.formats || []))].join('; '), b.isbn13, b.pageCount, b.review].map(csvCell).join(',');
    });
    download(`book-tracker-library-${todayIso()}.csv`, 'text/csv', [cols.map(csvCell).join(','), ...rows].join('\r\n'));
}

/** Read a backup file. Returns counts to confirm, or throws with a reason the reader can act on. */
export function parseBackup(text) {
    let data;
    try { data = JSON.parse(text); } catch { throw new Error('That file isn’t a Book Tracker backup (it isn’t valid JSON).'); }
    const ok = (x) => x && typeof x === 'object' && !Array.isArray(x);
    if (!ok(data) || !ok(data.books)) throw new Error('That file isn’t a Book Tracker backup (it has no books).');
    return {
        data,
        counts: { books: Object.keys(data.books).length, authors: Object.keys(data.authors || {}).length, series: Object.keys(data.series || {}).length },
        exportedAt: data.exportedAt || null,
    };
}

/** Replace the library with a backup. Books, authors and series not in the backup are removed. */
export async function restoreBackup(data) {
    const ops = [];
    for (const c of ['books', 'authors', 'series']) {
        const incoming = data[c] || {};
        for (const k of store[c].keys()) if (!(k in incoming)) ops.push({ collection: c, key: k, remove: true });
        for (const [k, v] of Object.entries(incoming)) {
            if (!v || typeof v !== 'object') continue;
            const { key, ...doc } = v;
            ops.push({ collection: c, key: k, doc });
        }
    }
    await store.batch(ops);
    const settings = Object.fromEntries(Object.entries(data.settings || {}).filter(([k]) => !PRIVATE_SETTINGS.includes(k)));
    if (Object.keys(settings).length) await store.saveSettings(settings);
}

// ─── Series in bulk ─────────────────────────────────────────────────

/**
 * Mark several books in a series as read in one go (for series read in the
 * past). `year` null means "I don't remember": the reads count all-time only.
 * One Undo restores every book, the series and any new follows.
 */
export async function markSeriesRead(series, books, { rating = null, year = null, formats = ['print'], followSeries = false, followAuthor = false }) {
    if (!books.length) return;
    const now = new Date().toISOString();
    const keyed = books.map((b) => ({ b, key: resolveKey(b) }));
    const before = new Map(keyed.map(({ key }) => [key, snapshot(key)]));
    const ops = keyed.map(({ b, key }) => {
        const prev = store.get('books', key);
        const reads = [...(prev?.reads || []), { startedAt: null, finishedAt: null, finishedYear: year || null, dateUnknown: !year, rating, formats, bulk: true }];
        return {
            collection: 'books', key,
            patch: { ...(prev ? {} : metaOf(b)), status: 'read', rating: rating ?? prev?.rating ?? null, reads, addedAt: prev?.addedAt || now, updatedAt: now },
        };
    });
    const undo = [];
    const sKey = seriesKey(series);
    if (sKey) {
        const prev = store.get('series', sKey);
        undo.push(() => store.put('series', sKey, prev ? structuredClone(prev) : null));
        const maxPositionRead = Math.max(prev?.maxPositionRead || 0, ...books.map((b) => b.series?.position || 0));
        ops.push({ collection: 'series', key: sKey, patch: { id: series.id || null, name: series.name, authorNames: series.author?.name ? [series.author.name] : prev?.authorNames || [], maxPositionRead, followed: followSeries || !!prev?.followed } });
    }
    if (followAuthor && series.author?.name) {
        const author = { id: series.author.id || null, name: series.author.name };
        const prev = authorDoc(author);
        if (!prev?.followed) {
            const aKey = prev?.key || authorKey(author);
            undo.push(() => store.put('authors', aKey, prev ? structuredClone(prev) : null));
            ops.push({ collection: 'authors', key: aKey, patch: { hardcoverId: author.id, name: author.name, followed: true, followedAt: now, followedVia: sKey } });
        }
    }
    await store.batch(ops);
    toast(`Marked ${books.length === 1 ? '1 book' : `${books.length} books`} in ${series.name} as read`, {
        undo: async () => {
            for (const [key, doc] of before) await store.put('books', key, doc);
            for (const u of undo) await u();
        },
    });
}

/**
 * Set your rating for a book from a list (Series page, adjust-ratings step).
 * Rates the latest finished read; an unread book becomes "read, date unknown".
 */
export async function rateBookQuick(meta, rating) {
    const key = resolveKey(meta);
    const before = snapshot(key);
    const reads = [...(before?.reads || [])];
    let i = -1;
    for (let j = reads.length - 1; j >= 0; j--) if (isFinished(reads[j])) { i = j; break; }
    if (i >= 0) reads[i] = { ...reads[i], rating };
    else reads.push({ startedAt: null, finishedAt: null, dateUnknown: true, rating, formats: [store.settings.defaultFormat || 'print'], bulk: true });
    const patch = { ...(before ? {} : { ...metaOf(meta), addedAt: new Date().toISOString() }), status: 'read', rating, reads };
    await store.save('books', key, patch);
    toast(`Rated ${meta.title} ${rating} out of 10`, { undo: undoPatch(key, before, patch) });
}
