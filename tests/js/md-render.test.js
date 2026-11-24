/**
 * Unit tests for md-render.js - extractMathSegments, restoreMathSegments,
 * renderMarkdown, enhanceMarkdown, addCodeCopyButtons.
 */

const md = require('../../app/static/js/md-render.js');
const { normalizeMarkdownLists } = require('../../app/static/js/markdown-normalize.js');

// ---------------------------------------------------------------------------
// extractMathSegments
// ---------------------------------------------------------------------------

describe('extractMathSegments', () => {

    test('extracts \\( ... \\) inline math with subscripts', () => {
        const input = 'summarnoe vremya vseh zaryadok \\(T_{\\text{z}}\\);';
        const result = md.extractMathSegments(input);
        expect(result.segments).toHaveLength(1);
        expect(result.segments[0]).toBe('\\(T_{\\text{z}}\\)');
        expect(result.text).toContain('%%SYNTHMDM0%%');
    });

    test('extracts \\[ ... \\] display math', () => {
        const input = '\\[E=mc^2\\]';
        const result = md.extractMathSegments(input);
        expect(result.segments).toHaveLength(1);
        expect(result.segments[0]).toBe('\\[E=mc^2\\]');
    });

    test('extracts multiline $$ ... $$ display math', () => {
        const input = '$$\n\\sum_{i=1}^{n} i\n$$';
        const result = md.extractMathSegments(input);
        expect(result.segments).toHaveLength(1);
        expect(result.segments[0]).toBe('$$\n\\sum_{i=1}^{n} i\n$$');
    });

    test('extracts single $ ... $ inline math', () => {
        const input = 'value is $x_1$ here';
        const result = md.extractMathSegments(input);
        expect(result.segments).toHaveLength(1);
        expect(result.segments[0]).toBe('$x_1$');
    });

    test('does not extract currency amounts like $5', () => {
        const input = 'price $5 and $10 plus $100-$200';
        const result = md.extractMathSegments(input);
        expect(result.segments).toHaveLength(0);
        expect(result.text).toBe(input);
    });

    test('does not extract unclosed $ delimiter', () => {
        const input = 'no closing $x here';
        const result = md.extractMathSegments(input);
        expect(result.segments).toHaveLength(0);
        expect(result.text).toBe(input);
    });

    test('skips math inside a backtick fenced code block', () => {
        const input = '```\n$$x$$\n```\noutside $$y$$';
        const result = md.extractMathSegments(input);
        expect(result.segments).toHaveLength(1);
        expect(result.segments[0]).toBe('$$y$$');
        expect(result.text).toContain('$$x$$');
    });

    test('skips math inside a tilde fenced code block', () => {
        const input = '~~~\n$$x$$\n~~~\noutside $$y$$';
        const result = md.extractMathSegments(input);
        expect(result.segments).toHaveLength(1);
        expect(result.segments[0]).toBe('$$y$$');
        expect(result.text).toContain('$$x$$');
    });

    test('does not extract inline code span content', () => {
        const input = 'code `$$w$$` here';
        const result = md.extractMathSegments(input);
        expect(result.segments).toHaveLength(0);
        expect(result.text).toBe('code `$$w$$` here');
    });

    test('assigns sequential placeholder tokens for multiple spans', () => {
        const input = '$a$ and $b$';
        const result = md.extractMathSegments(input);
        expect(result.segments).toHaveLength(2);
        expect(result.segments[0]).toBe('$a$');
        expect(result.segments[1]).toBe('$b$');
        expect(result.text).toContain('%%SYNTHMDM0%%');
        expect(result.text).toContain('%%SYNTHMDM1%%');
    });
});

// ---------------------------------------------------------------------------
// restoreMathSegments
// ---------------------------------------------------------------------------

describe('restoreMathSegments', () => {

    test('escapes HTML in restored math content', () => {
        const html = 'result: %%SYNTHMDM0%%';
        const segments = ['\\(a<b\\)'];
        const result = md.restoreMathSegments(html, segments);
        expect(result).toBe('result: \\(a&lt;b\\)');
    });

    test('leaves unknown / overflowing token as-is', () => {
        const html = 'result: %%SYNTHMDM9%%';
        const segments = [];
        const result = md.restoreMathSegments(html, segments);
        expect(result).toBe('result: %%SYNTHMDM9%%');
    });
});

// ---------------------------------------------------------------------------
// renderMarkdown
// ---------------------------------------------------------------------------

describe('renderMarkdown', () => {

    let origMarked, origDOMPurify, origNormalize;

    beforeEach(() => {
        origMarked = window.marked;
        origDOMPurify = window.DOMPurify;
        origNormalize = global.normalizeMarkdownLists;

        window.marked = { parse: jest.fn((s) => '<p>' + s + '</p>') };
        window.DOMPurify = { sanitize: (h) => h };
        global.normalizeMarkdownLists = normalizeMarkdownLists;
    });

    afterEach(() => {
        window.marked = origMarked;
        window.DOMPurify = origDOMPurify;
        if (origNormalize !== undefined) {
            global.normalizeMarkdownLists = origNormalize;
        } else {
            delete global.normalizeMarkdownLists;
        }
    });

    test('end-to-end: mixed text + inline math -> placeholders passed to marked, original delimiters restored', () => {
        const input = 'f: \\(T_{\\text{z}}\\) and $x_1$';
        const output = md.renderMarkdown(input);

        expect(output).toContain('\\(');
        expect(output).toContain('$x_1$');
        expect(output).not.toContain('%%SYNTHMDM');

        // marked.parse received the text with placeholders, not raw $x_1$
        expect(window.marked.parse.mock.calls[0][0]).not.toContain('$x_1$');
    });

    test('applies preprocess callback before parsing', () => {
        const input = 'AA BB';
        md.renderMarkdown(input, {
            preprocess: (t) => t.replace('AA', 'BB'),
        });
        expect(window.marked.parse.mock.calls[0][0]).toContain('BB');
    });

    test('uses fallbackText when marked.parse throws', () => {
        window.marked.parse.mockImplementation(() => { throw new Error('boom'); });
        const fallback = jest.fn((t) => '<p>fallback: ' + t + '</p>');
        const output = md.renderMarkdown('hello', { fallbackText: fallback });
        expect(output).toBe('<p>fallback: hello</p>');
        expect(fallback).toHaveBeenCalledWith('hello');
    });

    test('returns escaped HTML as default fallback when marked is undefined', () => {
        window.marked = undefined;
        const output = md.renderMarkdown('<script>alert(1)</script>');
        expect(output).toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>');
    });

    test('returns empty string for empty input', () => {
        expect(md.renderMarkdown('')).toBe('');
    });
});

// ---------------------------------------------------------------------------
// enhanceMarkdown + addCodeCopyButtons (DOM-based)
// ---------------------------------------------------------------------------

describe('enhanceMarkdown', () => {

    let origRenderMath, origHljs;

    beforeEach(() => {
        document.body.innerHTML = '';
        origRenderMath = window.renderMathInElement;
        origHljs = window.hljs;
        window.renderMathInElement = jest.fn();
        window.hljs = { highlightElement: jest.fn() };
    });

    afterEach(() => {
        window.renderMathInElement = origRenderMath;
        window.hljs = origHljs;
    });

    test('calls renderMathInElement once with all four delimiter pairs and throwOnError', () => {
        const container = document.createElement('div');
        container.innerHTML = '<p>hello</p>';
        document.body.appendChild(container);

        md.enhanceMarkdown(container);

        expect(window.renderMathInElement).toHaveBeenCalledTimes(1);
        const opts = window.renderMathInElement.mock.calls[0][1];
        expect(opts.throwOnError).toBe(false);
        expect(opts.delimiters).toEqual([
            { left: '$$', right: '$$', display: true },
            { left: '\\[', right: '\\]', display: true },
            { left: '\\(', right: '\\)', display: false },
            { left: '$', right: '$', display: false }
        ]);
    });

    test('calls hljs.highlightElement only when { hljs: true }', () => {
        const container = document.createElement('div');
        container.innerHTML = '<pre><code>code</code></pre>';
        document.body.appendChild(container);

        md.enhanceMarkdown(container, { hljs: true });
        expect(window.hljs.highlightElement).toHaveBeenCalledTimes(1);

        window.hljs.highlightElement.mockClear();
        md.enhanceMarkdown(container, { hljs: false });
        expect(window.hljs.highlightElement).not.toHaveBeenCalled();
    });

    test('appends code-copy-btn only when { copyButtons: true }', () => {
        const container = document.createElement('div');
        container.innerHTML = '<pre><code>x=1</code></pre>';
        document.body.appendChild(container);

        md.enhanceMarkdown(container, { copyButtons: true });
        expect(container.querySelector('.code-copy-btn')).toBeTruthy();

        window.document.body.innerHTML = '';
        const container2 = document.createElement('div');
        container2.innerHTML = '<pre><code>y=2</code></pre>';
        window.document.body.appendChild(container2);

        md.enhanceMarkdown(container2, { copyButtons: false });
        expect(container2.querySelector('.code-copy-btn')).toBeFalsy();
    });

    test('suppresses renderMathInElement when { math: false }', () => {
        const container = document.createElement('div');
        container.innerHTML = '<p>hello</p>';
        document.body.appendChild(container);

        md.enhanceMarkdown(container, { math: false });
        expect(window.renderMathInElement).not.toHaveBeenCalled();
    });
});

describe('addCodeCopyButtons', () => {

    let origCopyToClipboard, origClipboard;

    beforeEach(() => {
        document.body.innerHTML = '';
        origCopyToClipboard = window.copyToClipboard;
        origClipboard = window.navigator.clipboard;
        window.copyToClipboard = jest.fn().mockResolvedValue(true);
        window.navigator.clipboard = undefined;
    });

    afterEach(() => {
        window.copyToClipboard = origCopyToClipboard;
        window.navigator.clipboard = origClipboard;
    });

    test('appends a button with code-copy-btn class to each pre', () => {
        const container = document.createElement('div');
        container.innerHTML = '<pre><code>x=1</code></pre>';
        document.body.appendChild(container);

        md.addCodeCopyButtons(container);

        const btn = container.querySelector('.code-copy-btn');
        expect(btn).toBeTruthy();
        expect(btn.title).toBe('Copy code');
    });
});
