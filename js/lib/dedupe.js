// Finding and merging library copies of the same book. A book can be saved
// under several keys (hc_, gb_, isbn_, ol_, gr_, manual_) when it was added
// from different sources; these helpers fold such copies into one.
// Pure functions only.

import { sameBook } from './merge.js';
import { stripArticle } from './text.js';

const STATUS_RANK = { reading: 6, read: 5, dnf: 4, want: 3, upcoming: 2, dismissed: 1 };
const titleKey = (t) => stripArticle((t || '').split(':')[0]);

/** Groups (arrays of 2 or more) of library books that are the same work. */
export function findDuplicates(books) {
    const buckets = new Map();
    for (const b of books) {
        const t = titleKey(b.title);
        if (t) buckets.set(t, [...(buckets.get(t) || []), b]);
    }
    // the same ISBN under different titles ("Dune" / "Dune: Deluxe Edition") joins too
    const byIsbn = new Map();
    for (const b of books) if (b.isbn13) byIsbn.set(b.isbn13, [...(byIsbn.get(b.isbn13) || []), b]);
    const groups = [];
    const used = new Set();
    const candidates = [...buckets.values(), ...byIsbn.values()].filter((list) => list.length > 1);
    for (const list of candidates) {
        for (let i = 0; i < list.length; i++) {
            if (used.has(list[i].key)) continue;
            const group = [list[i]];
            for (let j = i + 1; j < list.length; j++) {
                if (!used.has(list[j].key) && list[j].key !== list[i].key && sameBook(list[i], list[j])) group.push(list[j]);
            }
            if (group.length > 1) {
                group.forEach((b) => used.add(b.key));
                groups.push(group);
            }
        }
    }
    return groups;
}

/** Which copy to keep: the Hardcover one, then verified, then the one with most history. */
export function pickKeeper(group) {
    const score = (b) => (b.key?.startsWith('hc_') ? 1000 : 0) + (b.verified ? 100 : 0) + (b.reads?.length || 0) * 10 + (STATUS_RANK[b.status] || 0);
    return [...group].sort((a, b) => score(b) - score(a) || (a.addedAt || '').localeCompare(b.addedAt || ''))[0];
}

const readId = (r) => [r.startedAt, r.finishedAt, r.finishedYear, r.abandonedAt, r.dateUnknown ? 'u' : ''].join('|');
const readSort = (r) => r.finishedAt || r.abandonedAt || (r.finishedYear ? `${r.finishedYear}-12-31` : '') || r.startedAt || '';

/**
 * One document from several copies: reader data from all of them (reads,
 * the furthest-along shelf, rating, review, tags), metadata from the keeper
 * with gaps filled by the others. Returns the document without its key.
 */
export function mergeCopies(keep, others) {
    const all = [keep, ...others];
    const reads = [];
    const seen = new Set();
    for (const r of all.flatMap((b) => b.reads || [])) {
        const id = readId(r);
        if (seen.has(id)) continue;
        seen.add(id);
        reads.push(r);
    }
    // undated "read at some point" entries first, then by date
    reads.sort((a, b) => readSort(a).localeCompare(readSort(b)));
    const status = [...all].sort((a, b) => (STATUS_RANK[b.status] || 0) - (STATUS_RANK[a.status] || 0))[0].status;
    const reading = all.filter((b) => b.status === 'reading' && b.progress).sort((a, b) => (b.progress.updatedAt || '').localeCompare(a.progress.updatedAt || ''))[0];
    const { key, ...base } = keep;
    const out = { ...base };
    for (const o of others) {
        for (const [k, v] of Object.entries(o)) {
            if (k === 'key') continue;
            const empty = out[k] == null || out[k] === '' || (Array.isArray(out[k]) && !out[k].length);
            if (empty && v != null) out[k] = v;
        }
    }
    Object.assign(out, {
        status,
        reads,
        rating: keep.rating ?? others.find((b) => b.rating != null)?.rating ?? null,
        review: keep.review || others.find((b) => b.review)?.review || null,
        tags: [...new Set(all.flatMap((b) => b.tags || []))],
        addedAt: all.map((b) => b.addedAt).filter(Boolean).sort()[0] || null,
        aliases: [...new Set([...all.flatMap((b) => b.aliases || []), ...others.map((b) => b.key)])].filter((k) => k && k !== key),
    });
    if (reading) out.progress = reading.progress;
    if (all.some((b) => b.owned)) out.owned = true;
    return out;
}
