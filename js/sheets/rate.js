// Finish-and-rate sheet. Kept short: what you read in numbers (days, pages,
// pace), your rating, the finish date, follows and Save. Format and review
// sit behind one optional row.

import { html, openSheet, raw, morph, plural, fmtNumber } from '../ui.js';
import { store } from '../store.js';
import { finishBook } from '../actions.js';
import { followDefault, followHint } from '../lib/follow.js';
import { todayIso, formatDay } from '../lib/dates.js';
import { normalize } from '../lib/text.js';
import { readSummary, ordinal } from '../lib/stats.js';
import { formatDuration } from '../lib/progress.js';

const LABELS = { 1: 'Awful', 2: 'Bad', 3: 'Poor', 4: 'Disappointing', 5: 'Okay', 6: 'Decent', 7: 'Good', 8: 'Great', 9: 'Superb', 10: 'All-time favourite' };
const FORMATS = [['print', 'Print'], ['ebook', 'Ebook'], ['audio', 'Audio']];
export const listJoin = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

/** "Your read in numbers": tiles plus one or two plain sentences. */
function numbersCard(s, { onAddStart }) {
    const tiles = [];
    if (s.days) tiles.push([plural(s.days, 'day'), 'to finish it']);
    if (s.pages) tiles.push([fmtNumber(s.pages), 'pages in the book']);
    else if (s.audioSeconds) tiles.push([formatDuration(s.audioSeconds), 'of listening']);
    if (s.minutesPerDay) tiles.push([`${s.minutesPerDay} minutes`, 'listened a day on average']);
    else if (s.pagesPerDay) tiles.push([`${s.pagesPerDay} pages`, 'a day on average']);

    const lines = [];
    if (s.daysVsAverage != null) {
        const d = s.daysVsAverage;
        lines.push(d === 0 ? `Right on your usual pace of ${plural(s.averageDays, 'day')} a book.`
            : d < 0 ? `${plural(-d, 'day')} quicker than your average of ${plural(s.averageDays, 'day')}.`
                : `${plural(d, 'day')} longer than your average of ${plural(s.averageDays, 'day')}.`);
    } else if (s.pagesPerDay && s.averagePagesPerDay && !s.minutesPerDay) {
        lines.push(`You usually read ${s.averagePagesPerDay} pages a day.`);
    }
    if (s.bookNumber && s.year) {
        const goal = s.goal ? (s.goalLeft ? ` · ${plural(s.goalLeft, 'book')} to go to your goal of ${s.goal}` : ` · your goal of ${s.goal} is reached`) : '';
        lines.push(`Your ${ordinal(s.bookNumber)} book of ${s.year}${goal}.`);
    }
    if (!tiles.length && !lines.length) return '';
    return html`<section class="card stack-sm read-numbers" aria-label="Your read in numbers">
        <span class="eyebrow">Your read in numbers</span>
        ${tiles.length ? html`<div class="stat-tiles" style="--n:${tiles.length}">${tiles.map(([big, label]) => html`<div><span class="stat-big">${big}</span><span class="small muted">${label}</span></div>`)}</div>` : ''}
        ${lines.map((l) => html`<span class="small">${l}</span>`)}
        ${!s.days ? html`<button type="button" class="btn-link" data-show-dates>${onAddStart}</button>` : ''}
    </section>`;
}

export function openRateSheet(book, { readIndex = null } = {}) {
    const lib = store.findBook(book) || book;
    const reads = lib.reads || [];
    const editing = readIndex != null ? reads[readIndex] : reads.findLast?.((r) => !r.finishedAt && !r.abandonedAt) || null;
    const state = {
        rating: editing?.rating ?? null,
        startedAt: editing?.startedAt || '',
        finishedAt: editing?.finishedAt || (editing?.finishedYear || editing?.dateUnknown ? '' : todayIso()),
        formats: new Set(editing?.formats?.length ? editing.formats : [store.settings.defaultFormat || 'print']),
        review: lib.review || '',
        followAuthor: null,
        followSeries: null,
        details: false,
        dates: readIndex != null,
    };
    const author = (lib.authors || [])[0];
    const series = lib.series?.name ? lib.series : null;
    const alreadyAuthor = author && [...store.authors.values()].some((a) => a.followed && normalize(a.name) === normalize(author.name));
    const alreadySeries = series && [...store.series.values()].some((s) => s.followed && normalize(s.name) === normalize(series.name));
    const today = todayIso();

    const render = () => {
        const fa = state.followAuthor ?? followDefault(state.rating);
        const fs = state.followSeries ?? followDefault(state.rating);
        const chosen = FORMATS.filter(([id]) => state.formats.has(id)).map(([, l]) => l.toLowerCase());
        const draft = { ...(editing || {}), startedAt: state.startedAt || null, finishedAt: state.finishedAt || null, formats: [...state.formats] };
        const year = (state.finishedAt || today).slice(0, 4);
        const summary = readSummary(lib, draft, { books: [...store.books.values()], today, goal: store.settings.goals?.[year] || null, readIndex });
        const finishedLabel = !state.finishedAt ? (editing?.finishedYear ? `in ${editing.finishedYear}` : 'date not recorded')
            : state.finishedAt === today ? `today, ${formatDay(state.finishedAt, today, { weekday: false })}` : formatDay(state.finishedAt, today);
        const followRows = [
            author && !alreadyAuthor ? html`<label class="check"><input type="checkbox" data-follow="author" ${raw(fa ? 'checked' : '')}>Follow ${author.name} for new releases</label>` : '',
            series && !alreadySeries ? html`<label class="check"><input type="checkbox" data-follow="series" ${raw(fs ? 'checked' : '')}>Follow ${/^the\s/i.test(series.name) ? series.name : `the ${series.name} series`}</label>` : '',
        ].filter(Boolean);
        return html`
        <div class="stack-sm" style="text-align:center;gap:4px">
            <span class="eyebrow sage">${readIndex != null ? 'Edit this read' : 'You finished'}</span>
            <h2 class="title-md">${lib.title}</h2>
            <span class="small muted">${[author?.name, series ? `${series.name}${series.position ? `, book ${series.position}` : ''}` : null].filter(Boolean).join(' · ')}</span>
        </div>
        ${numbersCard(summary, { onAddStart: 'Add the day you started to see your pace' })}
        <fieldset class="stack-sm" style="border:0;padding:0;margin:0">
            <legend class="eyebrow" style="margin-bottom:8px">Your rating, out of 10</legend>
            <span class="accent strong" role="status">${state.rating ? `${state.rating} out of 10 · ${LABELS[state.rating]}` : 'Tap a number'}</span>
            <div class="rating-grid">${Array.from({ length: 10 }, (_, i) => i + 1).map((n) => html`<button type="button" data-rate="${n}" aria-pressed="${String(state.rating === n)}" aria-label="${n} out of 10, ${LABELS[n]}">${n}</button>`)}</div>
        </fieldset>
        ${state.dates ? html`<div class="two-col">
            <label class="field">Started reading<input class="input" type="date" data-field="startedAt" value="${state.startedAt}" max="${state.finishedAt || today}"></label>
            <label class="field">Finished reading<input class="input" type="date" data-field="finishedAt" value="${state.finishedAt}" min="${state.startedAt}" max="${today}"></label></div>`
        : html`<div class="row-between card card-tight inset"><span><span class="muted">Finished</span> <strong>${finishedLabel}</strong></span><button type="button" class="btn-link" data-show-dates>Change dates</button></div>`}
        ${followRows.length ? html`<div class="stack-sm" style="gap:6px"><div class="list inset">${followRows}</div>
            <span class="small muted" role="status">${state.rating ? followHint(state.rating, state.followAuthor !== null || state.followSeries !== null) : 'Pick a rating to see follow suggestions.'}</span></div>` : ''}
        <button type="button" class="disclosure" aria-expanded="${String(state.details)}" data-toggle-details>
            <span class="stack-sm" style="gap:2px;align-items:flex-start"><span>Review and format · optional</span><span class="small muted" style="font-weight:500">${chosen.length > 1 ? `Hybrid: ${listJoin(chosen)}` : `Read in ${chosen[0] || 'print'}`}${state.review ? ' · review written' : ''}</span></span>
            <span aria-hidden="true" class="muted" style="font-size:20px">${state.details ? '−' : '+'}</span></button>
        ${state.details ? html`
        <div class="stack-sm">
            <span class="eyebrow">How you read it</span>
            <div class="three-col" role="group" aria-label="Formats used">
                ${FORMATS.map(([id, label]) => html`<button type="button" class="chip chip-block" aria-pressed="${String(state.formats.has(id))}" data-format="${id}">${state.formats.has(id) ? '✓ ' : ''}${label}</button>`)}
            </div>
            <span class="small muted">Select every format you used. More than one marks the read as hybrid.</span>
        </div>
        <label class="field"><span class="eyebrow">Review</span><textarea class="textarea" data-field="review" placeholder="What stayed with you?">${state.review}</textarea></label>` : ''}
        <div class="two-col">
            <button type="button" class="btn btn-lg" data-cancel>Cancel</button>
            <button type="button" class="btn btn-primary btn-lg" data-save ${raw(state.rating ? '' : 'disabled')}>${state.rating ? 'Save' : 'Pick a rating to save'}</button>
        </div>`;
    };

    openSheet({
        label: `Finish and rate ${lib.title}`,
        tall: true,
        content: render(),
        mount(el, close) {
            const rerender = () => {
                const top = el.scrollTop;
                morph(el, render());
                el.scrollTop = top;
            };
            el.addEventListener('input', (e) => {
                const f = e.target.dataset.field;
                if (f) state[f] = e.target.value;
            });
            // dates change the numbers card; update it when a date is picked
            el.addEventListener('change', (e) => {
                const which = e.target.dataset.follow;
                if (which === 'author') state.followAuthor = e.target.checked;
                if (which === 'series') state.followSeries = e.target.checked;
                if (which || e.target.type === 'date') rerender();
            });
            el.addEventListener('click', async (e) => {
                const t = e.target.closest('button');
                if (!t) return;
                const d = t.dataset;
                if (d.rate) { state.rating = Number(d.rate); rerender(); }
                else if ('showDates' in d) { state.dates = true; rerender(); el.querySelector('[data-field="startedAt"]')?.focus(); }
                else if ('toggleDetails' in d) { state.details = !state.details; rerender(); }
                else if (d.format) {
                    if (state.formats.has(d.format) && state.formats.size === 1) return; // at least one format
                    state.formats.has(d.format) ? state.formats.delete(d.format) : state.formats.add(d.format);
                    rerender();
                } else if ('cancel' in d) close();
                else if ('save' in d && state.rating) {
                    close();
                    await finishBook({ ...book, ...lib, key: lib.key || book.key }, {
                        rating: state.rating, startedAt: state.startedAt || null, finishedAt: state.finishedAt || null,
                        formats: [...state.formats], review: state.review.trim() || null,
                        followAuthor: alreadyAuthor ? false : state.followAuthor, followSeries: alreadySeries ? false : state.followSeries, readIndex,
                    });
                }
            });
        },
    });
}
