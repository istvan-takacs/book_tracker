import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tagsInCategory } from '../js/lib/normalize.js';

test('cached_tags: keyed-by-category and flat-list shapes, ordered by count', () => {
    const keyed = { Mood: [{ tag: 'Hopeful', count: 3 }, { tag: 'Dark', count: 40 }], Genre: [{ tag: 'Fantasy', count: 90 }], 'Content Warning': [{ tag: 'Violence', count: 5 }] };
    assert.deepEqual(tagsInCategory(keyed, 'Mood'), ['Dark', 'Hopeful']);
    assert.deepEqual(tagsInCategory(keyed, 'Content Warning'), ['Violence']);
    const flat = [{ tag: 'Tense', category: 'Mood', count: 2 }, { tag: 'Thriller', category: 'Genre', count: 9 }, { tag: 'Twisty', category: 'mood', count: 7 }];
    assert.deepEqual(tagsInCategory(flat, 'Mood'), ['Twisty', 'Tense']);
    assert.deepEqual(tagsInCategory(JSON.stringify(flat), 'Genre'), ['Thriller']);
    assert.deepEqual(tagsInCategory({ Moods: ['Cosy'] }, 'Mood'), ['Cosy']);
    assert.deepEqual(tagsInCategory(null, 'Mood'), []);
});
