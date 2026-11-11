/**
 * Unit tests for the id-prefix resolution helpers extracted from
 * gallery-lightbox.js. Copy-link deep URLs carry 12-char id prefixes;
 * full ids are 36-char UUIDs.
 */
const {
    uniqueIdMatch,
    findItemIndex,
    ID_PREFIX_LEN,
    FULL_ID_LEN,
} = require('../../app/static/js/gallery-lightbox.js');

const ID_A = 'aaaaaaaa-1111-2222-3333-444444444444';
const ID_B = 'aaaaaaaa-9999-8888-7777-666666666666';
const ID_C = 'bbbbbbbb-1111-2222-3333-444444444444';

describe('constants', () => {
    test('prefix is shorter than a full UUID', () => {
        expect(ID_PREFIX_LEN).toBeLessThan(FULL_ID_LEN);
        expect(FULL_ID_LEN).toBe(36);
    });
});

describe('uniqueIdMatch', () => {
    const ids = [ID_A, ID_B, ID_C];

    test('returns the exact match first', () => {
        expect(uniqueIdMatch(ids, ID_A)).toBe(ID_A);
    });

    test('resolves a unique prefix', () => {
        expect(uniqueIdMatch(ids, ID_C.slice(0, 12))).toBe(ID_C);
        expect(uniqueIdMatch(ids, 'bbbb')).toBe(ID_C);
    });

    test('returns null for an ambiguous prefix', () => {
        // ID_A and ID_B share the first 8 chars
        expect(uniqueIdMatch(ids, 'aaaaaaaa-')).toBeNull();
    });

    test('returns null when nothing matches', () => {
        expect(uniqueIdMatch(ids, 'cccc')).toBeNull();
    });

    test('a full-length id must match exactly (no prefix search)', () => {
        // 36 chars, differs only in the last char — no exact match, and
        // full-length queries never run the prefix search
        expect(uniqueIdMatch(ids, 'aaaaaaaa-1111-2222-3333-444444444445')).toBeNull();
    });

    test('returns null for empty/null query', () => {
        expect(uniqueIdMatch(ids, '')).toBeNull();
        expect(uniqueIdMatch(ids, null)).toBeNull();
    });
});

describe('findItemIndex', () => {
    const list = [
        { type: 'album_marker', id: 'album-1', albumName: 'Album' },
        { type: 'item', id: ID_A },
        { type: 'item', id: ID_C },
        { type: 'album_placeholder', id: 'album-2', albumId: 'album-2' },
    ];

    test('finds an exact item id', () => {
        expect(findItemIndex(list, ID_C)).toBe(2);
    });

    test('finds an item by unique prefix', () => {
        expect(findItemIndex(list, ID_A.slice(0, 12))).toBe(1);
    });

    test('skips markers and placeholders', () => {
        expect(findItemIndex(list, 'album-1')).toBe(-1);
        expect(findItemIndex(list, 'album-2')).toBe(-1);
    });

    test('returns -1 for an ambiguous prefix', () => {
        const dup = [
            { type: 'item', id: 'aaaa1111-1111-2222-3333-444444444444' },
            { type: 'item', id: 'aaaa9999-1111-2222-3333-444444444444' },
        ];
        expect(findItemIndex(dup, 'aaaa')).toBe(-1);
    });

    test('returns -1 when nothing matches', () => {
        expect(findItemIndex(list, 'zzzz')).toBe(-1);
        expect(findItemIndex(list, '')).toBe(-1);
        expect(findItemIndex(list, null)).toBe(-1);
    });
});
