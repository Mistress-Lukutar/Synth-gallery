/**
 * Regression test: pins the CSS contract for the note editor (EasyMDE inside
 * `.note-reader`) via a textual scanner over style.css and gallery-notes.js.
 *
 * The note editor uses its own background/borders/sizes that differ from the
 * reading view. A fix will unify them. This test captures the TARGET contract:
 * transparent backgrounds, matching font sizes, no borders on editor chrome.
 */
const fs = require('fs');
const path = require('path');

const CSS_FILE = path.join(__dirname, '..', '..', 'app', 'static', 'style.css');
const JS_FILE = path.join(__dirname, '..', '..', 'app', 'static', 'js', 'gallery-notes.js');

// --- CSS scanner (mirrors ai-chat-list-animation.test.js) --------------------

/**
 * Strip block comments from CSS text while preserving line structure.
 */
function stripComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, (match) =>
        match.replace(/[^\n]/g, ' ')
    );
}

/**
 * Find the index of the closing brace that matches the opening brace at `start`.
 * Returns -1 if not found. Handles simple nesting only (no nested rules in
 * these selectors).
 */
function findMatchingBrace(css, start) {
    let depth = 0;
    for (let j = start; j < css.length; j++) {
        if (css[j] === '{') depth++;
        else if (css[j] === '}') {
            depth--;
            if (depth === 0) return j;
        }
    }
    return -1;
}

/**
 * Extract the declaration block text for a given selector string.
 * Walks every declaration block and matches when `selector` is one of the
 * block's comma-separated selectors (exact item, not a prefix of a longer
 * selector like ".note-editor .CodeMirror-scroll"). Top-level rules only -
 * blocks inside @media are not matched here. Returns the declarations text
 * between braces, or null if not found.
 */
function extractBlock(cssText, selector) {
    const css = stripComments(cssText);
    let searchFrom = 0;
    for (;;) {
        const braceOpen = css.indexOf('{', searchFrom);
        if (braceOpen === -1) return null;
        const closePos = findMatchingBrace(css, braceOpen);
        if (closePos === -1) return null;
        const prevClose = css.lastIndexOf('}', braceOpen);
        const selectorText = css.slice(prevClose + 1, braceOpen);
        const items = selectorText.split(',').map((s) => s.trim());
        if (items.includes(selector)) {
            return css.slice(braceOpen + 1, closePos);
        }
        searchFrom = braceOpen + 1;
    }
}

/**
 * Check that a declaration block contains all expected key-value pairs.
 */
function assertDeclarations(block, expected, context) {
    for (const [prop, value] of Object.entries(expected)) {
        const re = new RegExp(prop.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*:\\s*' + value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        expect(re.test(block)).toBe(true);
    }
}

/**
 * Parse a CSS text into an array of rule descriptors with top-level @media support.
 */
function parseRules(cssText) {
    const css = stripComments(cssText);
    const result = [];
    let i = 0;

    while (i < css.length) {
        if (/\s/.test(css[i])) { i++; continue; }

        if (css.startsWith('@media', i)) {
            const closeBrace = findMatchingBrace(css, i);
            if (closeBrace === -1) break;
            const mediaBlock = css.slice(i, closeBrace + 1);
            const queryEnd = mediaBlock.indexOf('{');
            const mediaQuery = mediaBlock.slice('@media'.length, queryEnd).trim();

            const inner = mediaBlock.slice(queryEnd + 1, -1);
            const rules = parseRules(inner);
            result.push({ type: 'media', mediaQuery, rules });
            i = closeBrace + 1;
            continue;
        }

        const bracePos = css.indexOf('{', i);
        if (bracePos === -1) break;

        const selector = css.slice(i, bracePos).trim();
        const closeBrace = findMatchingBrace(css, bracePos);
        if (closeBrace === -1) break;

        result.push({ type: 'rule', selector });
        i = closeBrace + 1;
    }

    return result;
}

// --- Load files once --------------------------------------------------------

const cssText = fs.readFileSync(CSS_FILE, 'utf8');
const jsText = fs.readFileSync(JS_FILE, 'utf8');

// --- Assertions -------------------------------------------------------------

describe('note-editor CSS contract', () => {

    // 1. .note-editor .CodeMirror
    test('.note-editor .CodeMirror has transparent background, no border, min-height: 0, flex: 1, font-size: 1rem, line-height: 1.7', () => {
        const block = extractBlock(cssText, '.note-editor .EasyMDEContainer .CodeMirror');
        expect(block).not.toBeNull();
        assertDeclarations(block, {
            'background': 'transparent',
            'border': 'none',
            'min-height': '0',
            'flex': '1',
            'font-size': '1rem',
            'line-height': '1.7',
        }, '.note-editor .EasyMDEContainer .CodeMirror');
    });

    // 2. .note-editor .CodeMirror-scroll
    test('.note-editor .CodeMirror-scroll has max-height: none and min-height: 0', () => {
        const block = extractBlock(cssText, '.note-editor .EasyMDEContainer .CodeMirror-scroll');
        expect(block).not.toBeNull();
        assertDeclarations(block, {
            'max-height': 'none',
            'min-height': '0',
        }, '.note-editor .EasyMDEContainer .CodeMirror-scroll');
    });

    // 3. .note-code-editor
    test('.note-code-editor has transparent background, no border, font-family: inherit, font-size: 1rem, line-height: 1.7, min-height: 0', () => {
        const block = extractBlock(cssText, '.note-code-editor');
        expect(block).not.toBeNull();
        assertDeclarations(block, {
            'background': 'transparent',
            'border': 'none',
            'font-family': 'inherit',
            'font-size': '1rem',
            'line-height': '1.7',
            'min-height': '0',
        }, '.note-code-editor');
    });

    // 4. .note-editor .editor-toolbar
    test('.note-editor .editor-toolbar has transparent background and no border', () => {
        const block = extractBlock(cssText, '.note-editor .editor-toolbar');
        expect(block).not.toBeNull();
        assertDeclarations(block, {
            'background': 'transparent',
            'border': 'none',
            'flex-shrink': '0',
        }, '.note-editor .editor-toolbar');
    });

    // 5. .note-editor .CodeMirror-fullscreen
    test('.note-editor .CodeMirror-fullscreen exists and has background: var(--bg-secondary)', () => {
        const block = extractBlock(cssText, '.note-editor .EasyMDEContainer .CodeMirror-fullscreen');
        expect(block).not.toBeNull();
        assertDeclarations(block, {
            'background': 'var(--bg-secondary)',
        }, '.note-editor .EasyMDEContainer .CodeMirror-fullscreen');
    });

    // 6. .note-editor .editor-preview and .note-editor .editor-preview-side
    test('.note-editor .editor-preview has background: var(--bg-secondary) and padding: 0', () => {
        const block = extractBlock(cssText, '.note-editor .editor-preview');
        expect(block).not.toBeNull();
        assertDeclarations(block, {
            'background': 'var(--bg-secondary)',
            'padding': '0',
        }, '.note-editor .editor-preview');
    });

    test('.note-editor .editor-preview-side has background: var(--bg-secondary)', () => {
        const block = extractBlock(cssText, '.note-editor .editor-preview-side');
        expect(block).not.toBeNull();
        assertDeclarations(block, {
            'background': 'var(--bg-secondary)',
        }, '.note-editor .editor-preview-side');
    });

    // 7. .note-editor .editor-preview .markdown-preview
    test('.note-editor .editor-preview .markdown-preview has transparent background, padding: 0, font-size: 1rem', () => {
        const block = extractBlock(cssText, '.note-editor .editor-preview .markdown-preview');
        expect(block).not.toBeNull();
        assertDeclarations(block, {
            'background': 'transparent',
            'padding': '0',
            'font-size': '1rem',
        }, '.note-editor .editor-preview .markdown-preview');
    });

    // 8. Grouped selectors extending reader child-styling to editor preview
    test('grouped pre selector includes both .note-reader-content.markdown-preview and .note-editor .editor-preview', () => {
        const rules = parseRules(cssText);
        let found = false;
        for (const entry of rules) {
            if (entry.type === 'rule') {
                const sel = entry.selector;
                if (sel.includes('.note-reader-content.markdown-preview pre') &&
                    sel.includes('.note-editor .editor-preview pre')) {
                    found = true;
                    break;
                }
            }
        }
        expect(found).toBe(true);
    });

    test('grouped table selector includes both contexts', () => {
        const rules = parseRules(cssText);
        let found = false;
        for (const entry of rules) {
            if (entry.type === 'rule') {
                const sel = entry.selector;
                if (sel.includes('.note-reader-content.markdown-preview table') &&
                    sel.includes('.note-editor .editor-preview table')) {
                    found = true;
                    break;
                }
            }
        }
        expect(found).toBe(true);
    });

    test('grouped th/td selector includes both contexts', () => {
        const rules = parseRules(cssText);
        let found = false;
        for (const entry of rules) {
            if (entry.type === 'rule') {
                const sel = entry.selector;
                if (sel.includes('.note-reader-content.markdown-preview td') &&
                    sel.includes('.note-editor .editor-preview th') &&
                    sel.includes('.note-editor .editor-preview td')) {
                    found = true;
                    break;
                }
            }
        }
        expect(found).toBe(true);
    });
    test('.note-editor has height: 100% so only the editor content scrolls', () => {
        const block = extractBlock(cssText, '.note-editor');
        expect(block).not.toBeNull();
        assertDeclarations(block, {
            'height': '100%',
        }, '.note-editor');
    });

    test('.note-editor-header does not shrink (stays pinned)', () => {
        const block = extractBlock(cssText, '.note-editor-header');
        expect(block).not.toBeNull();
        assertDeclarations(block, {
            'flex-shrink': '0',
        }, '.note-editor-header');
    });

    test('.note-editor .editor-toolbar.fullscreen keeps the reader palette', () => {
        const block = extractBlock(cssText, '.note-editor .editor-toolbar.fullscreen');
        expect(block).not.toBeNull();
        assertDeclarations(block, {
            'background': 'var(--bg-secondary)',
        }, '.note-editor .editor-toolbar.fullscreen');
    });
});

describe('note-editor JS contract', () => {

    // 9. previewRender callback in EasyMDE config
    test('EasyMDE config contains previewRender: callback wrapping output in markdown-preview div', () => {
        expect(jsText).toContain('previewRender:');
        expect(jsText).toContain('<div class="markdown-preview">');
    });
});
