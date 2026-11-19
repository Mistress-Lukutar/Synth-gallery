/**
 * Unit tests for the pure album-weight helper from gallery-selection.js:
 * a selected album counts as the number of items it contains, not as one
 * unit (2 photos + an album of 3 -> the counter shows 5).
 */
const { albumSelectionWeight } = require('../../app/static/js/gallery-selection.js');

describe('albumSelectionWeight', () => {
    test('prefers the matching-items count from search results', () => {
        expect(albumSelectionWeight('id1,id2,id3', '10')).toBe(3);
    });

    test('ignores empty or comma-only matching-items attributes', () => {
        expect(albumSelectionWeight('', '4')).toBe(4);
        expect(albumSelectionWeight('  ', '4')).toBe(4);
        expect(albumSelectionWeight(',,', '4')).toBe(4);
    });

    test('tolerates a trailing comma in matching items', () => {
        expect(albumSelectionWeight('id1,id2,', '9')).toBe(2);
    });

    test('falls back to the card item count', () => {
        expect(albumSelectionWeight(undefined, '5')).toBe(5);
        expect(albumSelectionWeight(null, '5')).toBe(5);
    });

    test('an empty album weighs 0', () => {
        expect(albumSelectionWeight(undefined, '0')).toBe(0);
    });

    test('missing or invalid item count falls back to 1', () => {
        expect(albumSelectionWeight(undefined, undefined)).toBe(1);
        expect(albumSelectionWeight(undefined, 'not-a-number')).toBe(1);
        expect(albumSelectionWeight(undefined, '-3')).toBe(1);
    });
});
