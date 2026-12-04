// "Where to get it" links, by store region. The region comes from Settings,
// or from the device language (en-GB → United Kingdom). Pure functions only.

export const REGIONS = {
    gb: { label: 'United Kingdom', amazon: 'amazon.co.uk', audible: 'audible.co.uk', bookshop: 'uk.bookshop.org' },
    us: { label: 'United States', amazon: 'amazon.com', audible: 'audible.com', bookshop: 'bookshop.org' },
    de: { label: 'Germany', amazon: 'amazon.de', audible: 'audible.de', bookshop: null },
    ca: { label: 'Canada', amazon: 'amazon.ca', audible: 'audible.ca', bookshop: null },
    au: { label: 'Australia', amazon: 'amazon.com.au', audible: 'audible.com.au', bookshop: null },
};

/** Region code from a language tag such as "en-GB" or "en-US"; countries without their own stores use the UK set. */
export function regionFromLocale(locale = '') {
    const country = (/[-_]([A-Za-z]{2})\b/.exec(locale)?.[1] || '').toLowerCase();
    return REGIONS[country] ? country : 'gb';
}

/** [label, store name, url] rows for an already URL-encoded "title author" query. */
export function storeLinks(q, region = null) {
    const code = REGIONS[region] ? region : regionFromLocale(typeof navigator !== 'undefined' ? navigator.language : '');
    const r = REGIONS[code];
    return [
        ['Borrow', 'Search Libby', `https://libbyapp.com/search/query-${q}`],
        r.bookshop ? ['Buy print', 'Bookshop.org', `https://${r.bookshop}/search?keywords=${q}`] : ['Buy print', 'Amazon', `https://www.${r.amazon}/s?k=${q}&i=stripbooks`],
        ['Buy ebook', 'Amazon Kindle', `https://www.${r.amazon}/s?k=${q}&i=digital-text`],
        ['Audiobook', 'Audible', `https://www.${r.audible}/search?keywords=${q}`],
    ];
}
