/**
 * Shared Markdown renderer (marked + DOMPurify + KaTeX math, Jest-tested).
 *
 * Extracts math segments before parsing so fenced code blocks and inline code
 * spans never have their content misinterpreted as math delimiters.
 */

(function () {
    // -----------------------------------------------------------------------
    // Local helper - do NOT rely on core.js escapeHtml here
    // -----------------------------------------------------------------------
    function escapeHtml(text) {
        return text
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    // -----------------------------------------------------------------------
    // 1. extractMathSegments(text) -> { text, segments }
    // -----------------------------------------------------------------------
    function extractMathSegments(text) {
        var segments = [];
        var result = '';
        var i = 0;
        var len = text.length;

        while (i < len) {
            // --- Fenced code block handling (``` or ~~~ opener at line start) ---
            if ((text[i] === '`' || text[i] === '~') && atIndentedLineStart(text, i)) {
                var fenceMatch = text.slice(i).match(/^(`{3,}|~{3,})/);
                if (fenceMatch) {
                    var markerChar = fenceMatch[0].charAt(0);
                    var fenceLen = fenceMatch[0].length;
                    // Copy lines verbatim until the closing fence
                    result += fenceMatch[0];
                    i += fenceMatch[0].length;
                    while (i < len) {
                        if (text[i] === '\n') {
                            var closeRest = text.slice(i + 1);
                            var closeMatch = closeRest.match(/^[ \t]*(`{3,}|~{3,})[ \t]*(?:\n|$)/);
                            if (closeMatch && closeMatch[1].charAt(0) === markerChar && closeMatch[1].length >= fenceLen) {
                                result += '\n' + closeMatch[0];
                                i = i + 1 + closeMatch[0].length;
                                break;
                            }
                            result += '\n';
                            i++;
                        } else {
                            result += text[i];
                            i++;
                        }
                    }
                    continue;
                }
            }

            // --- Inline code span handling ---
            if (text[i] === '`') {
                var btStart = i;
                while (i < len && text[i] === '`') i++;
                var btCount = i - btStart;
                var foundClose = false;
                while (i < len) {
                    if (text[i] === '`') {
                        var closeStart = i;
                        while (i < len && text[i] === '`') i++;
                        if (i - closeStart === btCount) {
                            foundClose = true;
                            break;
                        }
                    } else {
                        i++;
                    }
                }
                if (foundClose) {
                    result += text.slice(btStart, i);
                } else {
                    // Not a proper code span - emit the backticks literally
                    result += text.slice(btStart, i);
                }
                continue;
            }

            // --- Math delimiter detection ---
            var matched = false;

            // $$ ... $$ (display math)
            if (text[i] === '$' && text[i + 1] === '$') {
                if (text[i + 2] !== '$') {
                    var closeDd = findClosingDelim(text, i + 2, '$$', len);
                    if (closeDd >= 0) {
                        var innerDd = text.slice(i + 2, closeDd).trim();
                        if (innerDd.length > 0 && text[closeDd - 1] !== '$') {
                            result += '%%SYNTHMDM' + segments.length + '%%';
                            segments.push(text.slice(i, closeDd + 2));
                            i = closeDd + 2;
                            matched = true;
                        }
                    }
                }
            }

            // \[ ... \] (display math)
            if (!matched && text[i] === '\\' && text[i + 1] === '[') {
                var closeBk = findClosingDelim(text, i + 2, '\\]', len);
                if (closeBk >= 0) {
                    var innerBk = text.slice(i + 2, closeBk).trim();
                    if (innerBk.length > 0) {
                        result += '%%SYNTHMDM' + segments.length + '%%';
                        segments.push(text.slice(i, closeBk + 2));
                        i = closeBk + 2;
                        matched = true;
                    }
                }
            }

            // \( ... \) (inline math)
            if (!matched && text[i] === '\\' && text[i + 1] === '(') {
                var closePn = findClosingDelim(text, i + 2, '\\)', len);
                if (closePn >= 0) {
                    var innerPn = text.slice(i + 2, closePn);
                    if (innerPn.indexOf('\n') === -1 && innerPn.trim().length > 0) {
                        result += '%%SYNTHMDM' + segments.length + '%%';
                        segments.push(text.slice(i, closePn + 2));
                        i = closePn + 2;
                        matched = true;
                    }
                }
            }

            // $ ... $ (inline math, single dollar)
            if (!matched && text[i] === '$') {
                // Not part of $$
                if (text[i + 1] !== '$') {
                    // Opener must not be followed by whitespace or newline
                    if (i + 1 < len && text[i + 1] !== ' ' && text[i + 1] !== '\n') {
                        var closeSg = findClosingDelim(text, i + 1, '$', len);
                        if (closeSg >= 0) {
                            var innerSg = text.slice(i + 1, closeSg);
                            if (innerSg.indexOf('\n') === -1 && innerSg.trim().length > 0) {
                                // Closing $ must not be preceded by whitespace
                                if (closeSg > 0 && text[closeSg - 1] !== ' ') {
                                    // Must contain at least one ASCII letter or backslash
                                    if (/[A-Za-z\\]/.test(innerSg)) {
                                        result += '%%SYNTHMDM' + segments.length + '%%';
                                        segments.push(text.slice(i, closeSg + 1));
                                        i = closeSg + 1;
                                        matched = true;
                                    }
                                }
                            }
                        }
                    }
                }
            }

            if (!matched) {
                result += text[i];
                i++;
            }
        }

        return { text: result, segments: segments };
    }

    // True when only spaces/tabs precede position i on its line.
    function atIndentedLineStart(text, i) {
        var j = i;
        while (j > 0 && (text[j - 1] === ' ' || text[j - 1] === '\t')) j--;
        return j === 0 || text[j - 1] === '\n';
    }

    function findClosingDelim(text, start, delim, len) {
        var dLen = delim.length;
        // Closers that themselves start with a backslash (\) and \]) must not
        // be swallowed by the escape-skip below.
        var isBackslashCloser = delim.length > 1 && delim.charAt(0) === '\\';
        for (var j = start; j <= len - dLen; j++) {
            if (text[j] === '\\' && j + 1 < len) {
                if (isBackslashCloser && text[j + 1] === delim.charAt(1)) {
                    return j; // found the \) / \] closer itself
                }
                j++; // skip escaped char in the content
                continue;
            }
            if (text.slice(j, j + dLen) === delim) {
                return j;
            }
        }
        return -1;
    }

    // -----------------------------------------------------------------------
    // 2. restoreMathSegments(html, segments) -> html
    // -----------------------------------------------------------------------
    function restoreMathSegments(html, segments) {
        return html.replace(/%%SYNTHMDM(\d+)%%/g, function (all, idx) {
            var raw = segments[Number(idx)];
            return (raw == null) ? all : escapeHtml(raw);
        });
    }

    // -----------------------------------------------------------------------
    // 3. renderMarkdown(text, opts) -> html string
    // -----------------------------------------------------------------------
    function renderMarkdown(text, opts) {
        opts = opts || {};
        if (!text) return '';
        try {
            if (!window.marked || !window.marked.parse) throw new Error('marked unavailable');
            var src = opts.preprocess ? opts.preprocess(text) : text;
            if (typeof normalizeMarkdownLists === 'function') src = normalizeMarkdownLists(src);
            var ex = extractMathSegments(src);
            var html = window.marked.parse(ex.text);
            if (window.DOMPurify && window.DOMPurify.sanitize) {
                html = window.DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
            }
            return restoreMathSegments(html, ex.segments);
        } catch (e) {
            if (opts.fallbackText) return opts.fallbackText(text);
            return '<p>' + escapeHtml(text) + '</p>';
        }
    }

    // -----------------------------------------------------------------------
    // 4. enhanceMarkdown(container, opts)
    // -----------------------------------------------------------------------
    function enhanceMarkdown(container, opts) {
        opts = opts || {};
        if (opts.hljs && window.hljs) {
            container.querySelectorAll('pre code').forEach(function (el) {
                try { window.hljs.highlightElement(el); } catch (e) {}
            });
        }
        if (opts.math !== false && window.renderMathInElement) {
            try {
                window.renderMathInElement(container, {
                    delimiters: [
                        { left: '$$', right: '$$', display: true },
                        { left: '\\[', right: '\\]', display: true },
                        { left: '\\(', right: '\\)', display: false },
                        { left: '$', right: '$', display: false }
                    ],
                    throwOnError: false
                });
            } catch (e) {}
        }
        if (opts.copyButtons) addCodeCopyButtons(container);
    }

    // -----------------------------------------------------------------------
    // 5. addCodeCopyButtons(container)
    // -----------------------------------------------------------------------
    function addCodeCopyButtons(container) {
        container.querySelectorAll('pre code').forEach(function (codeBlock) {
            var pre = codeBlock.parentElement;
            if (pre.querySelector('.code-copy-btn')) return;

            var btn = document.createElement('button');
            btn.className = 'code-copy-btn';
            btn.title = 'Copy code';
            btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>';
            btn.addEventListener('click', async function () {
                var code = codeBlock.innerText;
                var ok = false;
                try {
                    if (window.copyToClipboard) {
                        ok = await window.copyToClipboard(code);
                    } else if (navigator.clipboard && navigator.clipboard.writeText) {
                        ok = await navigator.clipboard.writeText(code);
                    }
                } catch (e) {
                    // Clipboard unavailable - keep the button plain.
                }
                btn.classList.toggle('copied', !!ok);
                setTimeout(function () { btn.classList.remove('copied'); }, 1500);
            });

            pre.style.position = 'relative';
            pre.appendChild(btn);
        });
    }

    // -----------------------------------------------------------------------
    // Export
    // -----------------------------------------------------------------------
    if (typeof window !== 'undefined') {
        window.SynthMD = {
            renderMarkdown: renderMarkdown,
            extractMathSegments: extractMathSegments,
            restoreMathSegments: restoreMathSegments,
            enhanceMarkdown: enhanceMarkdown,
            addCodeCopyButtons: addCodeCopyButtons
        };
    }

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = {
            renderMarkdown: renderMarkdown,
            extractMathSegments: extractMathSegments,
            restoreMathSegments: restoreMathSegments,
            enhanceMarkdown: enhanceMarkdown,
            addCodeCopyButtons: addCodeCopyButtons
        };
    }
})();
