/**
 * Gallery Search module
 * Phase 5: Search functionality
 */

(function() {
    let searchInput = null;
    let suggestions = null;
    let searchTimeout = null;

    // Store last folder content for clearing search
    let lastFolderData = null;
    let isSearchActive = false;

    // --- Pure helpers (exported for unit tests) ---

    // Split a search query into words and describe the word being typed.
    // A leading "-" marks a negative tag search (e.g. "-wat" -> "wat").
    function parseSearchQuery(query) {
        const words = query.split(/\s+/);
        const currentWord = words[words.length - 1].toLowerCase();
        const isNegative = currentWord.startsWith('-');
        const searchWord = isNegative ? currentWord.substring(1) : currentWord;
        return { words, currentWord, isNegative, searchWord };
    }

    // Replace the last word of the input with a picked suggestion,
    // preserving the negative marker, and keep a trailing space.
    function applySuggestionToInput(value, tag, wasNegative) {
        const words = value.trim().split(/\s+/);
        words[words.length - 1] = (wasNegative ? '-' : '') + tag;
        return words.join(' ') + ' ';
    }

    // Tag autocomplete endpoint URL. With folderId, counts are scoped to
    // that folder (live-computed) instead of the global usage count.
    function buildTagSearchApiUrl(baseUrl, query, limit = 50, folderId = null) {
        let url = `${baseUrl}/api/tags/search?q=${encodeURIComponent(query)}&limit=${limit}`;
        if (folderId) {
            url += `&folder_id=${encodeURIComponent(folderId)}`;
        }
        return url;
    }

    // Gallery search endpoint URL.
    function buildSearchApiUrl(baseUrl, { tags, folderId, sort }) {
        return `${baseUrl}/api/search?tags=${encodeURIComponent(tags)}`
            + `&folder_id=${encodeURIComponent(folderId)}`
            + `&sort=${encodeURIComponent(sort)}`;
    }

    function init() {
        searchInput = document.getElementById('tag-search-input');
        suggestions = document.getElementById('tag-suggestions');

        if (!searchInput) {
            return;
        }

        setupEventListeners();
        
        // Initialize sort UI from current mode
        if (window.currentSortMode && typeof window.updateSortDropdownUI === 'function') {
            window.updateSortDropdownUI(window.currentSortMode);
        }
        
    }

    function setupEventListeners() {
        // Sort dropdown toggle
        const sortBtn = document.getElementById('sort-btn');
        const sortMenu = document.getElementById('sort-menu');
        if (sortBtn && sortMenu) {
            sortBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                sortMenu.classList.toggle('hidden');
            });

            // Sort option selection
            sortMenu.querySelectorAll('.sort-option').forEach(option => {
                option.addEventListener('click', () => {
                    const sort = option.dataset.sort;
                    sortMenu.classList.add('hidden');
                    
                    // Update active state
                    sortMenu.querySelectorAll('.sort-option').forEach(o => o.classList.remove('active'));
                    option.classList.add('active');
                    
                    // Update tooltip
                    sortBtn.setAttribute('title', window.getSortLabel ? window.getSortLabel(sort) : sort);
                    
                    // Update sort mode and rebuild masonry
                    window.currentSortMode = sort;
                    if (typeof window.rebuildMasonry === 'function') {
                        window.rebuildMasonry(true);
                    }
                    
                    // Save preference to server
                    if (window.currentFolderId) {
                        csrfFetch(`${getBaseUrl()}/api/folders/${window.currentFolderId}/sort`, {
                            method: 'PUT',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ sort_by: sort })
                        }).then(resp => {
                            if (resp.ok) {
                            }
                        }).catch(err => {
                            console.error('[Sort] Error saving preference:', err);
                        });
                    }
                });
            });

            // Close sort menu on click outside
            document.addEventListener('click', (e) => {
                if (!e.target.closest('.sort-dropdown')) {
                    sortMenu.classList.add('hidden');
                }
            });
            
            // Export function to update sort UI from external code
            window.updateSortDropdownUI = function(sort) {
                sortMenu.querySelectorAll('.sort-option').forEach(o => o.classList.remove('active'));
                const activeOption = sortMenu.querySelector(`[data-sort="${sort}"]`);
                if (activeOption) activeOption.classList.add('active');
                sortBtn.setAttribute('title', window.getSortLabel ? window.getSortLabel(sort) : sort);
            };
        }

        // Search input with debounce
        searchInput.addEventListener('input', (e) => {
            clearTimeout(searchTimeout);
            const query = e.target.value.trim();

            // Update URL without reloading
            updateSearchURL(query);

            if (query.length === 0) {
                // Clear search - return to folder view
                if (suggestions) suggestions.classList.add('hidden');
                isSearchActive = false;
                if (window.currentFolderId) {
                    window.navigateToFolder(window.currentFolderId, false);
                }
                return;
            }

            // Show suggestions for autocomplete
            if (query.length >= 2) {
                searchTimeout = setTimeout(() => {
                    loadSearchSuggestions(query);
                }, 150);
            } else {
                if (suggestions) suggestions.classList.add('hidden');
            }

            // Perform search with debounce
            searchTimeout = setTimeout(() => {
                performSearch(query);
            }, 300);
        });

        // Close suggestions on click outside
        document.addEventListener('click', (e) => {
            if (suggestions && !e.target.closest('.search-container')) {
                suggestions.classList.add('hidden');
            }
        });

        // Keyboard navigation
        searchInput.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                if (suggestions) suggestions.classList.add('hidden');
                // Optional: clear search on Escape
                // searchInput.value = '';
                // performSearch('');
            }
        });
    }

    function updateSearchURL(query) {
        const url = new URL(window.location);
        if (query) {
            url.searchParams.set('q', query);
        } else {
            url.searchParams.delete('q');
        }
        window.history.replaceState({}, '', url);
    }

    async function loadSearchSuggestions(query) {
        try {
            // Get last word being typed
            const { isNegative, searchWord } = parseSearchQuery(query);

            if (searchWord.length < 2) return;

            // Fetch matching tags from new API (counts scoped to the
            // folder the search is running in)
            const resp = await fetch(buildTagSearchApiUrl(getBaseUrl(), searchWord, 50, window.currentFolderId));
            if (!resp.ok) return;

            const data = await resp.json();
            const matches = data.tags || [];

            if (matches.length === 0) {
                if (suggestions) suggestions.classList.add('hidden');
                return;
            }

            if (!suggestions) return;

            suggestions.innerHTML = matches.map(t => `
                <div class="suggestion-item" data-tag="${escapeHtml(t.name)}" data-negative="${isNegative}" style="--tag-color: ${t.category_color || '#6b7280'}">
                    <span class="tag-dot" style="background-color: ${t.category_color || '#6b7280'}"></span>
                    <span>${escapeHtml(t.name)}</span>
                    <span class="tag-count">${t.count || 0}</span>
                </div>
            `).join('');

            suggestions.querySelectorAll('.suggestion-item').forEach(item => {
                item.addEventListener('click', () => {
                    const tag = item.dataset.tag.toLowerCase();
                    const wasNegative = item.dataset.negative === 'true';
                    searchInput.value = applySuggestionToInput(searchInput.value, tag, wasNegative);
                    suggestions.classList.add('hidden');
                    searchInput.focus();
                    updateSearchURL(searchInput.value.trim());
                    performSearch(searchInput.value.trim());
                });
            });

            suggestions.classList.remove('hidden');
        } catch (err) {
            console.error('Failed to load suggestions:', err);
        }
    }

    async function performSearch(query) {
        // Clear any active selection before showing new search results
        if (typeof window.clearSelection === 'function') {
            window.clearSelection();
        }

        if (!query) {
            isSearchActive = false;
            return;
        }

        // Need folder context for search
        if (!window.currentFolderId) {
            console.warn('[search] No current folder ID available');
            return;
        }

        isSearchActive = true;

        try {
            const sort = window.currentSortMode || 'uploaded';
            const resp = await fetch(buildSearchApiUrl(getBaseUrl(), {
                tags: query,
                folderId: window.currentFolderId,
                sort,
            }));
            if (!resp.ok) throw new Error('Search failed');

            const data = await resp.json();

            // Render search results using same format as folder content
            renderSearchResults(data);
        } catch (err) {
            console.error('Search failed:', err);
        }
    }

    function renderSearchResults(data) {
        const gallery = document.getElementById('gallery');
        if (!gallery) return;

        // Update folder header to show search mode
        const folderNameEl = document.querySelector('.folder-header h2');
        if (folderNameEl) {
            folderNameEl.textContent = `Search: "${searchInput.value.trim()}"`;
        }

        // Build gallery HTML using same format as navigation.js
        let html = '';
        const items = data.items || [];

        items.forEach(item => {
            if (item.type === 'album') {
                const album = item;
                const coverId = album.cover_item_id;
                
                const rawWidth = album.cover_thumb_width || 280;
                const rawHeight = album.cover_thumb_height || 280;
                const clamped = window.clampGalleryAspect ? window.clampGalleryAspect(rawWidth, rawHeight) : { width: rawWidth, height: rawHeight };
                const thumbWidth = Math.round(clamped.width);
                const thumbHeight = Math.round(clamped.height);
                const dimsAttr = `data-thumb-width="${thumbWidth}" data-thumb-height="${thumbHeight}"`;
                const aspectStyle = `style="aspect-ratio: ${thumbWidth} / ${thumbHeight};"`;
                
                // Unified image handling - use data attributes for async resolution
                let imgHtml;
                if (coverId) {
                    imgHtml = `
                        <div class="gallery-placeholder"></div>
                        <img data-item-id="${coverId}"
                             alt="${escapeHtml(album.name)}"
                             loading="lazy"
                             onload="this.previousElementSibling.style.display='none'; this.style.opacity='1';"
                             onerror="handleImageError(this, 'access')"
                             style="opacity: 0;">
                    `;
                } else {
                    imgHtml = `
                        <div class="album-placeholder">
                            <span>Empty Album</span>
                        </div>
                    `;
                }
                
                const matchingItemsAttr = album.matching_item_ids ? `data-matching-items="${album.matching_item_ids.join(',')}"` : '';
                const albumUploadedAt = album.uploaded_at || '';
                const albumTakenAt = album.taken_at || '';
                
                html += `
                    <div class="gallery-item album-item" data-album-id="${album.id}" data-item-type="album"
                         ${coverId ? `data-cover-photo-id="${coverId}"` : ''}
                         ${dimsAttr}
                         data-item-count="${album.item_count || 0}"
                         ${matchingItemsAttr}
                         data-uploaded-at="${escapeHtml(albumUploadedAt)}"
                         data-taken-at="${escapeHtml(albumTakenAt)}">
                        <div class="gallery-link" onclick="handleAlbumClick('${album.id}')" ${aspectStyle}>
                            ${imgHtml}
                            <div class="album-badge">
                                <svg viewBox="0 0 24 24" fill="currentColor" width="12" height="12">
                                    <rect x="3" y="3" width="7" height="7" rx="1"/>
                                    <rect x="14" y="3" width="7" height="7" rx="1"/>
                                    <rect x="3" y="14" width="7" height="7" rx="1"/>
                                    <rect x="14" y="14" width="7" height="7" rx="1"/>
                                </svg>
                                <span>${album.item_count || 0}</span>
                            </div>
                        </div>
                        <div class="select-indicator" title="Select">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3">
                                <polyline points="20 6 9 17 4 12"></polyline>
                            </svg>
                        </div>
                    </div>
                `;
            } else if (item.type === 'photo') {
                const photo = item;
                const mediaType = photo.media_type || 'image';
                
                const hasDims = photo.thumb_width && photo.thumb_height;
                const rawWidth = hasDims ? photo.thumb_width : 280;
                const rawHeight = hasDims ? photo.thumb_height : 210;
                const clamped = window.clampGalleryAspect ? window.clampGalleryAspect(rawWidth, rawHeight) : { width: rawWidth, height: rawHeight };
                const finalWidth = Math.round(clamped.width);
                const finalHeight = Math.round(clamped.height);
                const dimsAttr = `data-thumb-width="${finalWidth}" data-thumb-height="${finalHeight}"`;
                const aspectStyle = `style="aspect-ratio: ${finalWidth} / ${finalHeight};"`;
                
                const photoUploadedAt = photo.uploaded_at || '';
                const photoTakenAt = photo.taken_at || '';
                
                // Unified template for all photos - uses data attributes for async resolution
                html += `
                    <div class="gallery-item" 
                         data-item-id="${photo.id}"
                         data-item-type="photo"
                         data-media-type="${mediaType}"
                         ${dimsAttr}
                         data-uploaded-at="${escapeHtml(photoUploadedAt)}"
                         data-taken-at="${escapeHtml(photoTakenAt)}">
                        <div class="gallery-link" onclick="openPhoto('${photo.id}')" ${aspectStyle}>
                            <div class="gallery-placeholder"></div>
                            <img data-item-id="${photo.id}"
                                 alt="${escapeHtml(photo.original_name)}"
                                 loading="lazy"
                                 onload="this.previousElementSibling.style.display='none'; this.style.opacity='1';"
                                 onerror="handleImageError(this, 'access')"
                                 style="opacity: 0;">
                            ${mediaType === 'video' ? `
                                <div class="video-badge">
                                    <svg viewBox="0 0 24 24" fill="currentColor" width="16" height="16">
                                        <polygon points="5 3 19 12 5 21 5 3"></polygon>
                                    </svg>
                                </div>
                            ` : ''}
                        </div>
                        <div class="select-indicator" title="Select">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3">
                                <polyline points="20 6 9 17 4 12"></polyline>
                            </svg>
                        </div>
                    </div>
                `;
            }
        });

        // Empty state
        if (html === '') {
            html = `
                <div class="empty-state">
                    <p>No results found</p>
                    <p>Try different tags or check your spelling</p>
                </div>
            `;
        }

        // Clear and set HTML
        gallery.innerHTML = html;
        gallery.style.opacity = '1';

        // Trigger masonry rebuild
        if (typeof window.rebuildMasonry === 'function') {
            window.rebuildMasonry(true);
        }

        // Resolve thumbnails via FileAccessService (handles both regular and E2E files)
        if (typeof window.resolveGalleryThumbnails === 'function') {
            window.resolveGalleryThumbnails();
        }
    }

    // Export performSearch for external use
    window.performSearch = performSearch;
    window.renderSearchResults = renderSearchResults;

    // Init on DOM ready
    document.addEventListener('DOMContentLoaded', () => {
        init();

        // Check for search query in URL on page load
        const urlParams = new URLSearchParams(window.location.search);
        const searchQuery = urlParams.get('q');
        if (searchQuery && searchInput) {
            searchInput.value = searchQuery;
            performSearch(searchQuery);
        }
    });

    // CommonJS export for Jest unit tests (no-op in the browser).
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = {
            parseSearchQuery,
            applySuggestionToInput,
            buildTagSearchApiUrl,
            buildSearchApiUrl,
        };
    }

})();
