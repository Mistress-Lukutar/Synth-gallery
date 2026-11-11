/**
 * Gallery Lightbox module
 * Phase 3: Lightbox, photo navigation
 */

(function() {
    // Inline fallback for copyToClipboard in case core.js is cached/old
    const _copyToClipboard = window.copyToClipboard || async function(text) {
        if (navigator.clipboard && window.isSecureContext) {
            try {
                await navigator.clipboard.writeText(text);
                console.log('[clipboard] Copied using navigator.clipboard API');
                return true;
            } catch (err) {
                console.warn('[clipboard] navigator.clipboard failed:', err);
            }
        }
        try {
            const textArea = document.createElement('textarea');
            textArea.value = text;
            textArea.style.position = 'fixed';
            textArea.style.left = '-9999px';
            textArea.style.top = '0';
            textArea.setAttribute('readonly', '');
            document.body.appendChild(textArea);
            textArea.focus();
            textArea.select();
            const successful = document.execCommand('copy');
            document.body.removeChild(textArea);
            if (successful) {
                console.log('[clipboard] Copied using execCommand fallback');
                return true;
            }
            console.warn('[clipboard] execCommand returned false');
        } catch (err) {
            console.warn('[clipboard] execCommand fallback failed:', err);
        }
        console.warn('[clipboard] All automated clipboard methods failed');
        return false;
    };

    let lightbox = null;
    let currentPhotoId = null;
    let currentMediaType = null; // 'image' | 'video' | null (notes) — used by hotkeys
    let currentPhotos = [];
    let currentIndex = 0;

    // Copy-link deep URLs carry 12-char id prefixes; full ids are UUIDs
    const ID_PREFIX_LEN = 12;
    const FULL_ID_LEN = 36;

    // Resolve an id that may be a short prefix: exact match wins, otherwise
    // a UNIQUE prefix matches. Returns the matched id or null (not found /
    // ambiguous — never guess between several candidates).
    function uniqueIdMatch(ids, query) {
        if (!query) return null;
        if (ids.indexOf(query) !== -1) return query;
        if (query.length >= FULL_ID_LEN) return null;
        const matches = ids.filter(id => id.startsWith(query));
        return matches.length === 1 ? matches[0] : null;
    }

    // Index of the nav-order entry whose id matches exactly or via a unique
    // prefix. Only real items count (markers/placeholders are skipped).
    function findItemIndex(list, idQuery) {
        if (!idQuery) return -1;
        const isItem = p => p.type === 'item' || p.type === 'photo';
        let idx = list.findIndex(p => isItem(p) && p.id === idQuery);
        if (idx !== -1) return idx;
        if (idQuery.length >= FULL_ID_LEN) return -1;
        const matches = [];
        list.forEach((p, i) => {
            if (isItem(p) && p.id.startsWith(idQuery)) matches.push(i);
        });
        return matches.length === 1 ? matches[0] : -1;
    }
    
    // Album context
    let albumContext = null; // { photos: [], index: 0 }
    
    // Cancellation support for image loading
    let currentFetchController = null;
    let currentImageLoadController = null;
    let currentFullImageLoader = null;
    
    // Zoom / pan state
    let zoomState = {
        scale: 1,
        translateX: 0,
        translateY: 0,
        isDragging: false,
        lastMouseX: 0,
        lastMouseY: 0,
        minScale: 1,
        maxScale: 10,
        hintTimeout: null
    };
    
    // Cancel any pending image loads for lightbox only (does not affect gallery thumbnails)
    function cancelImageLoading() {
        if (currentImageLoadController) {
            currentImageLoadController.abort();
            currentImageLoadController = null;
        }
        if (currentFetchController) {
            currentFetchController.abort();
            currentFetchController = null;
        }
        if (currentFullImageLoader) {
            currentFullImageLoader.src = '';
            currentFullImageLoader.onload = null;
            currentFullImageLoader.onerror = null;
            currentFullImageLoader = null;
        }
        // Note: window.stop() must NEVER be used here (or on close): it
        // cancels ALL page requests, including the AI chat SSE stream and
        // gallery thumbnails the user is about to see again.
    }

    // Show an overlay explaining the video cannot be played inline, with a
    // download link. Used for MKV (audio codecs browsers can't decode) or when
    // <video> fires 'error' for any other unsupported container/codec.
    function showVideoUnsupportedOverlay(
        mediaContainer,
        downloadUrl,
        downloadName,
        isMkv
    ) {
        const reason = isMkv
            ? 'MKV uses audio codecs (AC3/DTS/eAC3/FLAC) that browsers cannot decode, so inline playback would be silent. Download to watch with sound.'
            : 'This video could not be played in the browser.';
        const sizeText = downloadName ? `<div class="video-fallback-name">${downloadName}</div>` : '';
        mediaContainer.innerHTML =
            `<div class="video-fallback">
                <div class="video-fallback-icon" aria-hidden="true">▶</div>
                <div class="video-fallback-title">Video not playable inline</div>
                ${sizeText}
                <div class="video-fallback-reason">${reason}</div>
                <a class="video-fallback-download" href="${downloadUrl}" download="${downloadName}">
                    Download
                </a>
            </div>`;
    }

    function init() {
        lightbox = document.getElementById('lightbox');
        if (!lightbox) {
            return;
        }
        setupEventListeners();
    }
    
    // Lazy load album when navigating to it
    async function expandAlbumInNavOrder(albumId, insertIndex) {
        // Check cache first
        const cached = albumCache.get(albumId);
        if (cached && (Date.now() - cached.timestamp) < ALBUM_CACHE_TTL) {
            return cached.photos;
        }
        
        // Fetch album
        try {
            const resp = await fetch(`${getBaseUrl()}/api/albums/${albumId}`);
            if (!resp.ok) return null;
            
            const album = await resp.json();
            const albumItems = album.items || [];
            if (albumItems.length === 0) return null;
            
            // Cache album data
            albumCache.set(albumId, {
                photos: albumItems,
                name: album.name,
                timestamp: Date.now()
            });
            
            // Expand in flatNavOrder - Phase 5: polymorphic items
            const albumPhotos = albumItems.map(p => ({
                type: 'item',  // Phase 5: polymorphic item
                id: p.id,
                albumId: albumId
            }));
            
            // Replace placeholder with actual photos
            flatNavOrder.splice(insertIndex, 1, 
                { type: 'album_marker', id: albumId, albumName: album.name },
                ...albumPhotos
            );
            
            return albumPhotos;
        } catch (e) {
            console.warn('[lightbox] Failed to expand album:', albumId);
            return null;
        }
    }

    function isEditingText() {
        // Check if user is typing in an input field
        const activeEl = document.activeElement;
        if (!activeEl) return false;
        
        // Check for input/textarea
        if (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA') {
            return true;
        }
        
        // Check for CodeMirror (EasyMDE editor)
        if (activeEl.classList.contains('CodeMirror') || 
            activeEl.closest('.CodeMirror')) {
            return true;
        }
        
        // Check for contenteditable
        if (activeEl.isContentEditable) {
            return true;
        }
        
        return false;
    }

    function setupEventListeners() {
        // Keyboard navigation (Escape is handled by BackButtonManager)
        document.addEventListener('keydown', (e) => {
            if (lightbox.classList.contains('hidden')) return;

            // Notes are documents, not slides: no arrow navigation in reader mode
            if (lightbox.classList.contains('note-mode')) return;

            // Don't navigate if user is typing
            if (isEditingText()) return;
            
            if (e.key === 'ArrowLeft') {
                window.navigateLightbox(-1);
            } else if (e.key === 'ArrowRight') {
                window.navigateLightbox(1);
            }
        });

        // Shift+D: download dialog for the item on screen (hotkey registry in hotkeys.js)
        if (window.Hotkeys) {
            window.Hotkeys.register('Shift+D', () => {
                if (!currentPhotoId) return;
                if (typeof window.openDownloadModal !== 'function') return;
                const downloadModal = document.getElementById('download-modal');
                if (downloadModal && !downloadModal.classList.contains('hidden')) return; // already open
                window.openDownloadModal({ items: [{ id: currentPhotoId, mediaType: currentMediaType }] });
            }, {
                when: () => !lightbox.classList.contains('hidden')
                    && !lightbox.classList.contains('note-mode')
                    && !isEditingText()
            });
        }

        // Close on overlay click
        const overlay = lightbox.querySelector('.lightbox-overlay');
        if (overlay) {
            overlay.addEventListener('click', window.closeLightbox);
        }

        // Prev/Next buttons
        const prevBtn = lightbox.querySelector('.lightbox-prev');
        const nextBtn = lightbox.querySelector('.lightbox-next');
        if (prevBtn) prevBtn.addEventListener('click', () => window.navigateLightbox(-1));
        if (nextBtn) nextBtn.addEventListener('click', () => window.navigateLightbox(1));

        // Close button
        const closeBtn = lightbox.querySelector('.lightbox-close');
        if (closeBtn) closeBtn.addEventListener('click', window.closeLightbox);
        
        // Touch swipe navigation for mobile
        setupTouchNavigation();
        
        // Desktop wheel zoom + drag pan
        setupZoomHandlers();
    }
    
    // ---------- Zoom / Pan ----------
    
    function getZoomImage() {
        const mediaContainer = lightbox?.querySelector('.lightbox-media');
        if (!mediaContainer) return null;
        return mediaContainer.querySelector('img.lightbox-image');
    }
    
    function isFullQualityImage() {
        const img = getZoomImage();
        return !!(img && img.dataset.quality === 'full' && img.complete && img.naturalWidth > 0);
    }
    
    function getZoomContainer() {
        return lightbox?.querySelector('.lightbox-media');
    }
    
    function getZoomHint() {
        let hint = lightbox?.querySelector('.lightbox-zoom-hint');
        if (!hint && lightbox) {
            hint = document.createElement('div');
            hint.className = 'lightbox-zoom-hint';
            lightbox.appendChild(hint);
        }
        return hint;
    }
    
    function showZoomHint(text) {
        const hint = getZoomHint();
        if (!hint) return;
        hint.textContent = text;
        hint.classList.add('visible');
        if (zoomState.hintTimeout) {
            clearTimeout(zoomState.hintTimeout);
        }
        zoomState.hintTimeout = setTimeout(() => {
            hint.classList.remove('visible');
        }, 1200);
    }
    
    function resetZoom(animate = false) {
        zoomState.scale = 1;
        zoomState.translateX = 0;
        zoomState.translateY = 0;
        zoomState.isDragging = false;
        applyZoom(!animate);
        const container = getZoomContainer();
        if (container) container.classList.remove('panning');
    }
    
    function applyZoom(noTransition = false) {
        const img = getZoomImage();
        const container = getZoomContainer();
        if (!img) {
            if (container) container.classList.remove('can-pan', 'zoomed');
            return;
        }
        if (noTransition) {
            img.classList.add('no-transition');
        } else {
            img.classList.remove('no-transition');
        }
        img.style.transform = `translate(${zoomState.translateX}px, ${zoomState.translateY}px) scale(${zoomState.scale})`;
        if (container) {
            if (zoomState.scale > 1 && isFullQualityImage()) {
                container.classList.add('can-pan', 'zoomed');
            } else {
                container.classList.remove('can-pan', 'zoomed');
            }
        }
        if (noTransition) {
            // Force reflow then re-enable transitions
            img.offsetHeight;
            img.classList.remove('no-transition');
        }
    }
    
    function getImageBaseScale(img, containerRect) {
        if (!img.naturalWidth || !img.naturalHeight) return 1;
        const scaleX = containerRect.width / img.naturalWidth;
        const scaleY = containerRect.height / img.naturalHeight;
        // object-fit: contain -> fit inside container, never upscale beyond natural size
        return Math.min(scaleX, scaleY, 1);
    }
    
    function clampPan() {
        const img = getZoomImage();
        const container = getZoomContainer();
        if (!img || !container) return;
        const rect = container.getBoundingClientRect();
        const baseScale = getImageBaseScale(img, rect);
        const scaledWidth = img.naturalWidth * baseScale * zoomState.scale;
        const scaledHeight = img.naturalHeight * baseScale * zoomState.scale;
        const maxTranslateX = Math.max(0, (scaledWidth - rect.width) / 2);
        const maxTranslateY = Math.max(0, (scaledHeight - rect.height) / 2);
        zoomState.translateX = Math.max(-maxTranslateX, Math.min(maxTranslateX, zoomState.translateX));
        zoomState.translateY = Math.max(-maxTranslateY, Math.min(maxTranslateY, zoomState.translateY));
    }
    
    function zoomAt(clientX, clientY, newScale) {
        const img = getZoomImage();
        const container = getZoomContainer();
        if (!img || !container) return;
        const rect = container.getBoundingClientRect();
        const mouseX = clientX - rect.left - rect.width / 2;
        const mouseY = clientY - rect.top - rect.height / 2;
        
        const oldScale = zoomState.scale;
        newScale = Math.max(zoomState.minScale, Math.min(zoomState.maxScale, newScale));
        if (newScale === oldScale) return;
        
        // Keep the point under the cursor stable during the zoom
        const ratio = newScale / oldScale;
        zoomState.translateX = mouseX - (mouseX - zoomState.translateX) * ratio;
        zoomState.translateY = mouseY - (mouseY - zoomState.translateY) * ratio;
        zoomState.scale = newScale;
        
        // When zooming out to 1, always re-center
        if (zoomState.scale <= 1) {
            zoomState.scale = 1;
            zoomState.translateX = 0;
            zoomState.translateY = 0;
        }
        
        clampPan();
        applyZoom(false);
        showZoomHint(`${Math.round(zoomState.scale * 100)}%`);
    }
    
    function onWheel(e) {
        if (lightbox.classList.contains('hidden')) return;
        if (!isFullQualityImage()) return;
        e.preventDefault();
        // Support both vertical mouse wheel and horizontal trackpad gestures
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        const factor = delta < 0 ? 1.15 : 0.87;
        zoomAt(e.clientX, e.clientY, zoomState.scale * factor);
    }
    
    function onMouseDown(e) {
        if (lightbox.classList.contains('hidden')) return;
        // Only left button; ignore if clicking overlay/buttons
        if (e.button !== 0) return;
        if (!isFullQualityImage() || zoomState.scale <= 1) return;
        // Don't start panning when clicking controls or panels
        if (e.target.closest('.lightbox-nav, .lightbox-close, .lightbox-bottom-bar, .lightbox-top-bar, .item-details-panel, .album-editor-panel')) {
            return;
        }
        e.preventDefault();
        zoomState.isDragging = true;
        zoomState.lastMouseX = e.clientX;
        zoomState.lastMouseY = e.clientY;
        const container = getZoomContainer();
        if (container) container.classList.add('panning');
    }
    
    function onMouseMove(e) {
        if (!zoomState.isDragging) return;
        e.preventDefault();
        const dx = e.clientX - zoomState.lastMouseX;
        const dy = e.clientY - zoomState.lastMouseY;
        zoomState.lastMouseX = e.clientX;
        zoomState.lastMouseY = e.clientY;
        zoomState.translateX += dx;
        zoomState.translateY += dy;
        clampPan();
        applyZoom(true);
    }
    
    function onMouseUp(e) {
        if (!zoomState.isDragging) return;
        zoomState.isDragging = false;
        const container = getZoomContainer();
        if (container) container.classList.remove('panning');
    }
    
    function onDoubleClick(e) {
        if (lightbox.classList.contains('hidden')) return;
        if (!isFullQualityImage()) return;
        // Ignore on controls
        if (e.target.closest('.lightbox-nav, .lightbox-close, .lightbox-bottom-bar, .lightbox-top-bar, .item-details-panel, .album-editor-panel')) {
            return;
        }
        e.preventDefault();
        if (zoomState.scale > 1.05) {
            resetZoom(true);
            showZoomHint('Fit');
        } else {
            zoomAt(e.clientX, e.clientY, 2.5);
        }
    }
    
    function setupZoomHandlers() {
        const container = getZoomContainer();
        if (!container) return;
        container.addEventListener('wheel', onWheel, { passive: false });
        container.addEventListener('mousedown', onMouseDown);
        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
        container.addEventListener('dblclick', onDoubleClick);
    }
    
    // Touch swipe navigation
    let touchStartX = 0;
    let touchStartY = 0;
    let isSwiping = false;
    
    function setupTouchNavigation() {
        const mediaContainer = lightbox?.querySelector('.lightbox-media');
        if (!mediaContainer) return;
        
        mediaContainer.addEventListener('touchstart', handleTouchStart, { passive: true });
        mediaContainer.addEventListener('touchmove', handleTouchMove, { passive: true });
        mediaContainer.addEventListener('touchend', handleTouchEnd, { passive: true });
    }
    
    function handleTouchStart(e) {
        if (lightbox.classList.contains('hidden')) return;
        // Notes use native touch scrolling in the reader - no swipe gestures
        if (lightbox.classList.contains('note-mode')) {
            isSwiping = false;
            return;
        }
        // Ignore multi-touch gestures (pinch-to-zoom)
        if (e.touches.length > 1) {
            isSwiping = false;
            return;
        }
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
        isSwiping = true;
    }
    
    function handleTouchMove(e) {
        if (!isSwiping || lightbox.classList.contains('hidden')) return;
        // Could add visual feedback here in the future
    }
    
    function handleTouchEnd(e) {
        if (!isSwiping || lightbox.classList.contains('hidden')) return;
        
        // Ignore if gesture ended with multiple touches (pinch-to-zoom)
        if (e.changedTouches.length > 1) {
            isSwiping = false;
            return;
        }
        isSwiping = false;
        
        const touchEndX = e.changedTouches[0].clientX;
        const touchEndY = e.changedTouches[0].clientY;
        
        const diffX = touchStartX - touchEndX;
        const diffY = touchStartY - touchEndY;
        
        const swipeThreshold = 50; // Minimum swipe distance
        
        if (Math.abs(diffX) > Math.abs(diffY)) {
            // Horizontal swipe - navigation
            if (Math.abs(diffX) > swipeThreshold) {
                if (diffX > 0) {
                    // Swiped left - go to next
                    window.navigateLightbox(1, true);
                } else {
                    // Swiped right - go to previous
                    window.navigateLightbox(-1, true);
                }
            }
        } else {
            // Vertical swipe - close lightbox
            if (Math.abs(diffY) > swipeThreshold) {
                // diffY > 0 means user swiped UP (touch moved up), so image goes UP
                // diffY < 0 means user swiped DOWN (touch moved down), so image goes DOWN
                window.closeLightboxWithAnimation(diffY > 0 ? 'up' : 'down');
            }
        }
    }

    // Track currently open album editor
    let currentAlbumEditorId = null;
    
    // Set album context for navigation
    window.setAlbumContext = function(photos, startIndex = 0) {
        albumContext = {
            photos: photos,
            index: startIndex
        };
    };

    // Clear album context
    window.clearAlbumContext = function() {
        albumContext = null;
    };
    
    // Set current album editor ID
    window.setCurrentAlbumEditor = function(albumId) {
        currentAlbumEditorId = albumId;
    };
    
    // Prepare lightbox state for viewing an empty album
    window.prepareEmptyAlbumLightbox = function(albumId) {
        if (!lightbox) init();
        if (!lightbox) return;
        
        flatNavOrder = buildFlatNavOrder();
        const albumIndex = flatNavOrder.findIndex(p => 
            p.type === 'album_placeholder' && p.albumId === albumId
        );
        
        if (albumIndex >= 0) {
            currentNavIndex = albumIndex;
        } else {
            // Fallback: album not in gallery, create minimal nav order
            flatNavOrder = [{ type: 'album_placeholder', id: albumId, albumId: albumId }];
            currentNavIndex = 0;
        }
        
        albumContext = null;
        window.currentLightboxPhotoId = null;
    };
    
    // Clear current album editor
    window.clearCurrentAlbumEditor = function() {
        currentAlbumEditorId = null;
    };
    
    // Update panels when navigating between items
    function updatePanelsOnNavigation(newPhotoId, photoData) {
        // Update Details panel if open
        const detailsPanel = document.getElementById('item-details-panel');
        if (detailsPanel?.classList.contains('open')) {
            // Reload metadata for new item
            if (window.loadItemDetails) {
                window.loadItemDetails(newPhotoId);
            }
        }
        
        // Check Album Editor
        const albumEditorPanel = document.getElementById('album-editor-panel');
        if (albumEditorPanel?.classList.contains('open') && currentAlbumEditorId) {
            // Check if new item is in the current album
            const isInAlbum = albumContext && albumContext.photos.some(p => p.id === newPhotoId);
            
            if (!isInAlbum) {
                // Navigated outside the album - close editor
                window.closeAlbumEditor?.();
                currentAlbumEditorId = null;
            } else {
                // Still in album - update editor if needed
                if (window.updateAlbumEditor) {
                    window.updateAlbumEditor(newPhotoId);
                }
            }
        }
    }

    // Expose rebuild function for external use (e.g., when opening album)
    window.rebuildLightboxNavOrder = function() {
        flatNavOrder = buildFlatNavOrder();
    };
    
    // Set navigation order directly from album items (when opening album from gallery)
    window.setLightboxNavOrderFromAlbum = function(photos, startIndex = 0) {
        flatNavOrder = photos.map(p => ({
            type: 'item',  // Phase 5: polymorphic item
            id: p.id,
            albumId: p.albumId || null
        }));
        currentNavIndex = startIndex;
    };
    
    // Expand album in gallery navigation order (allows navigating beyond the album)
    window.expandAlbumInLightboxNav = function(albumId, albumPhotos, startIndex = 0) {
        // Build base nav order from gallery
        flatNavOrder = buildFlatNavOrder();
        
        // Find the album in the order
        const albumIndex = flatNavOrder.findIndex(p => 
            (p.type === 'album' || p.type === 'album_placeholder') && p.id === albumId
        );
        
        // Prepare album items for insertion
        const expandedPhotos = albumPhotos.map(p => ({
            type: 'item',  // Phase 5: polymorphic item
            id: p.id,
            albumId: albumId
        }));
        
        if (albumIndex >= 0) {
            // Replace album with its photos
            flatNavOrder.splice(albumIndex, 1, ...expandedPhotos);
            // Set current index to the specified photo within the album
            currentNavIndex = albumIndex + startIndex;
        } else {
            // Album not found in gallery, fallback to album-only navigation
            flatNavOrder = expandedPhotos;
            currentNavIndex = startIndex;
        }
        
    };

    // Build flat navigation list from gallery order
    // Uses chronological order based on current sort mode, not visual masonry order
    function buildFlatNavOrder() {
        const gallery = document.getElementById('gallery');
        if (!gallery) return [];
        
        // Get all gallery items (photos and albums) from DOM
        const allItems = Array.from(gallery.querySelectorAll('.gallery-item'));
        if (allItems.length === 0) return [];
        
        // Get current sort mode
        const sortMode = window.currentSortMode || 'uploaded';
        
        // Sort items chronologically based on current sort mode
        // This ensures lightbox navigation follows chronological order,
        // not visual masonry order (which is broken by different image heights)
        allItems.sort((a, b) => {
            let aDate, bDate;
            
            // Get dates based on sort mode
            if (sortMode === 'taken') {
                aDate = a.dataset.takenAt || a.dataset.uploadedAt;
                bDate = b.dataset.takenAt || b.dataset.uploadedAt;
            } else {
                aDate = a.dataset.uploadedAt || a.dataset.takenAt;
                bDate = b.dataset.uploadedAt || b.dataset.takenAt;
            }
            
            // Parse dates (handle ISO strings with microseconds)
            const parseDate = (d) => {
                if (!d) return 0;
                // Normalize Python datetime format (2026-03-02T11:02:41.820010)
                let normalized = d.replace(' ', 'T');
                // Trim microseconds to milliseconds if needed
                const match = normalized.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d+)?/);
                if (match && match[2] && match[2].length > 4) {
                    normalized = match[1] + match[2].substring(0, 4);
                }
                // Add Z if no timezone
                if (!normalized.endsWith('Z') && !normalized.match(/[+-]\d{2}:\d{2}$/)) {
                    normalized += 'Z';
                }
                return new Date(normalized).getTime() || 0;
            };
            const aTime = parseDate(aDate);
            const bTime = parseDate(bDate);
            
            // Descending order (newest first)
            return bTime - aTime;
        });
        
        // Build flat order - Phase 5: supports polymorphic items (type: 'item')
        const flatOrder = [];
        for (const item of allItems) {
            const itemType = item.dataset.itemType;
            
            if (itemType === 'album') {
                const albumId = item.dataset.albumId;
                // Check cache first
                const cached = albumCache.get(albumId);
                if (cached && (Date.now() - cached.timestamp) < ALBUM_CACHE_TTL) {
                    // Use cached album data
                    const cachedItems = cached.photos;
                    if (cachedItems.length > 0) {
                        flatOrder.push({ type: 'album_marker', id: albumId, albumName: cached.name });
                        for (const photo of cachedItems) {
                            flatOrder.push({
                                type: 'item',  // Phase 5: polymorphic item
                                id: photo.id,
                                albumId: albumId
                            });
                        }
                    }
                } else {
                    // Add placeholder - will be expanded when navigated to
                    flatOrder.push({
                        type: 'album_placeholder',
                        id: albumId,
                        albumId: albumId
                    });
                }
            } else if (itemType === 'item' || itemType === 'photo') {
                // Standalone item (Phase 5: type 'item', legacy: 'photo')
                // Notes are excluded: they open in reader mode which has no
                // arrow/swipe navigation, so media navigation skips them.
                if (item.dataset.mediaType === 'note') continue;

                const itemId = item.dataset.itemId || item.dataset.photoId;
                flatOrder.push({
                    type: 'item',  // Phase 5: polymorphic item
                    id: itemId
                });
            }
        }
        
        return flatOrder;
    }
    
    // Store flat navigation order
    let flatNavOrder = [];
    let currentNavIndex = -1;
    let albumCache = new Map(); // Cache album data: albumId -> { photos, timestamp }
    const ALBUM_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

    window.openPhoto = async function(photoId, albumHintId) {
        if (!lightbox) init();
        if (!lightbox) return;

        // Check access permissions on the gallery item. photoId may be a
        // short prefix (copy-link deep URLs), so resolve it against the
        // rendered folder items first.
        const gallery = document.getElementById('gallery');
        const domItemIds = Array.from(gallery?.querySelectorAll('.gallery-item[data-item-id]') || [])
            .map(el => el.dataset.itemId);
        const domMatch = uniqueIdMatch(domItemIds, photoId);
        if (domMatch) {
            const galleryItem = gallery.querySelector(`.gallery-item[data-item-id="${domMatch}"]`);
            if (galleryItem && galleryItem.dataset.access === 'denied') {
                return;
            }
        }

        // Check if clicked item is an album (not a photo)
        const clickedAlbum = gallery?.querySelector(`.gallery-item[data-album-id="${photoId}"]`);
        if (clickedAlbum) {
            // User clicked on album - let openAlbum handle it
            if (typeof window.openAlbum === 'function') {
                window.openAlbum(photoId);
                return;
            }
        }

        // Deep links may carry an album hint (?album_id=<prefix>): resolve
        // it against the album cards in the folder view.
        let hintAlbumId = null;
        if (albumHintId) {
            const albumElIds = Array.from(gallery?.querySelectorAll('.gallery-item[data-item-type="album"]') || [])
                .map(el => el.dataset.albumId);
            hintAlbumId = uniqueIdMatch(albumElIds, albumHintId);
        }

        // Build flat navigation order (quick, without waiting for album fetches)
        flatNavOrder = buildFlatNavOrder();

        // Find current item in flat order (exact id or unique prefix)
        currentNavIndex = findItemIndex(flatNavOrder, photoId);

        // If not found, expand the hinted album first (deep links carry it)
        if (currentNavIndex === -1 && hintAlbumId) {
            const placeholderIndex = flatNavOrder.findIndex(p => p.type === 'album_placeholder' && p.albumId === hintAlbumId);
            if (placeholderIndex >= 0) {
                await expandAlbumInNavOrder(hintAlbumId, placeholderIndex);
            }
            currentNavIndex = findItemIndex(flatNavOrder, photoId);
        }

        // If still not found, search every album in the folder (deep links
        // without an album hint: the photo may live in any of them).
        if (currentNavIndex === -1) {
            const albumItems = gallery?.querySelectorAll('.gallery-item[data-item-type="album"]') || [];
            for (const albumItem of albumItems) {
                const albumId = albumItem.dataset.albumId;
                if (!albumId || albumId === hintAlbumId) continue;
                const placeholderIndex = flatNavOrder.findIndex(p => p.type === 'album_placeholder' && p.albumId === albumId);
                if (placeholderIndex < 0) continue;
                const photos = await expandAlbumInNavOrder(albumId, placeholderIndex);
                if (!photos) continue;
                // Re-find item after expansion
                currentNavIndex = findItemIndex(flatNavOrder, photoId);
                if (currentNavIndex !== -1) break;
            }
        }

        // Resolve a short prefix to the full id — everything downstream
        // (URL, loadPhoto) consumes full ids only.
        if (currentNavIndex !== -1) {
            photoId = flatNavOrder[currentNavIndex].id;
        } else if (photoId.length < FULL_ID_LEN) {
            // A short id matching nothing in this folder can't be loaded
            // (the item API takes full ids) — don't open a broken lightbox.
            console.warn('[lightbox] Could not resolve short photo id:', photoId);
            return;
        }
        
        // If still not found, add as standalone - Phase 5: polymorphic item
        if (currentNavIndex === -1) {
            flatNavOrder = [{ type: 'item', id: photoId }];  // Phase 5
            currentNavIndex = 0;
            window.clearAlbumContext();
        } else {
            // Check if this photo is part of an album
            const finalItem = flatNavOrder[currentNavIndex];
            if (finalItem && finalItem.albumId) {
                // Find all photos in this album
                const albumPhotos = flatNavOrder.filter(p => p.albumId === finalItem.albumId);
                const albumIndex = albumPhotos.findIndex(p => p.id === photoId);
                
                // Set album context
                albumContext = {
                    photos: albumPhotos,
                    index: albumIndex >= 0 ? albumIndex : 0,
                    albumId: finalItem.albumId
                };
            } else {
                window.clearAlbumContext();
            }
        }
        
        currentPhotoId = photoId;
        
        // Cancel any pending image load
        if (currentImageLoadController) {
            currentImageLoadController.abort();
            currentImageLoadController = null;
        }

        // Update URL with photo_id (and album_id when in album context)
        // without reloading page
        const url = new URL(window.location.href);
        url.searchParams.set('photo_id', photoId);
        if (albumContext && albumContext.albumId) {
            url.searchParams.set('album_id', albumContext.albumId);
        } else {
            url.searchParams.delete('album_id');
        }
        window.history.pushState({ photoId: photoId }, '', url.toString());

        await window.loadPhoto(currentPhotoId);
        window.showLightbox();
    };

    window.showLightbox = function() {
        if (!lightbox) return;
        lightbox.classList.remove('hidden');
        document.body.style.overflow = 'hidden';
        
        // Register with BackButtonManager for mobile back button support
        // skipHistoryPush = true because openPhoto() already did pushState for URL
        if (window.BackButtonManager) {
            window.BackButtonManager.register('lightbox', window.closeLightbox, { 
                backState: { photoId: currentPhotoId },
                skipHistoryPush: true
            });
        }
    };

    window.closeLightbox = function() {
        if (!lightbox) return;
        
        // Unregister from BackButtonManager first
        if (window.BackButtonManager) {
            window.BackButtonManager.unregister('lightbox', true); // skipHistoryBack since we handle it below
        }
        
        // Cancel any pending image loads (lightbox-scoped only; never
        // window.stop() — see cancelImageLoading)
        cancelImageLoading();

        // Leaving the note editor saves pending changes (fire-and-forget)
        window.NoteViewer?.saveIfEditing?.();
        
        // Reset zoom so the next opened photo starts unzoomed
        resetZoom(false);
        
        // Remove zoom hint and clear its timeout
        const hint = lightbox.querySelector('.lightbox-zoom-hint');
        if (hint) hint.remove();
        if (zoomState.hintTimeout) {
            clearTimeout(zoomState.hintTimeout);
            zoomState.hintTimeout = null;
        }
        
        lightbox.classList.add('hidden');
        document.body.style.overflow = '';
        // Also close any open panels (skip refresh since lightbox is closing)
        window.closeTagEditor?.();
        window.closeAlbumEditor?.(true);
        // Clear album context
        window.clearAlbumContext();
        // Clear current photo ID
        window.currentLightboxPhotoId = null;
        currentMediaType = null;
        
        // Remove photo_id from URL
        const url = new URL(window.location.href);
        if (url.searchParams.has('photo_id')) {
            url.searchParams.delete('photo_id');
            window.history.pushState({}, '', url.toString());
        }
    };

    window.closeLightboxWithAnimation = async function(direction = 'down') {
        if (!lightbox) return;
        
        // Reset zoom before sliding so the animation uses the base transform
        resetZoom(false);
        
        const mediaContainer = lightbox.querySelector('.lightbox-media');
        const currentImg = mediaContainer?.querySelector('img, video');
        
        if (currentImg) {
            // Animate the image sliding out
            const containerHeight = mediaContainer.offsetHeight;
            const slideOutY = direction === 'down' ? containerHeight : -containerHeight;
            
            currentImg.style.transition = 'transform 0.25s ease-out, opacity 0.25s ease-out';
            currentImg.style.transform = `translateY(${slideOutY}px)`;
            currentImg.style.opacity = '0';
            
            // Wait for animation
            await new Promise(resolve => setTimeout(resolve, 250));
        }
        
        // Call the standard close function
        window.closeLightbox();
        
        // Reset styles after closing (for next open)
        if (currentImg) {
            currentImg.style.transition = '';
            currentImg.style.transform = '';
            currentImg.style.opacity = '';
        }
    };

    window.navigateLightbox = async function(direction, animate = false) {
        if (flatNavOrder.length === 0) return;
        
        const mediaContainer = lightbox?.querySelector('.lightbox-media');
        
        // Cancel any pending image load
        if (mediaContainer) {
            mediaContainer.dataset.loadingId = '';
        }
        
        // Abort any pending fetch
        if (currentFetchController) {
            currentFetchController.abort();
            currentFetchController = null;
        }
        
        // Abort any pending full image load
        if (currentFullImageLoader) {
            currentFullImageLoader.src = '';
            currentFullImageLoader = null;
        }
        
        let targetIndex = currentNavIndex + direction;
        
        // Wrap around
        if (targetIndex < 0) targetIndex = flatNavOrder.length - 1;
        if (targetIndex >= flatNavOrder.length) targetIndex = 0;
        
        let item = flatNavOrder[targetIndex];
        let attempts = 0;
        const maxAttempts = flatNavOrder.length;
        
        // Find next valid item (skip album_markers, expand placeholders)
        // Phase 5: supports polymorphic items (type: 'item')
        while (attempts < maxAttempts) {
            if (!item) break;
            
            if (item.type === 'item' || item.type === 'photo') {
                // Found an item - this is our target (Phase 5: 'item', legacy: 'photo')
                break;
            } else if (item.type === 'album_placeholder') {
                // Need to expand album
                const albumPhotos = await expandAlbumInNavOrder(item.albumId, targetIndex);
                if (albumPhotos && albumPhotos.length > 0) {
                    // Album expanded, get first/last photo based on direction
                    if (direction > 0) {
                        // Going forward - first photo of album
                        targetIndex = targetIndex + 1; // Skip marker, go to first photo
                        item = flatNavOrder[targetIndex];
                    } else {
                        // Going backward - last photo of album
                        targetIndex = targetIndex + albumPhotos.length;
                        item = flatNavOrder[targetIndex];
                    }
                    break;
                } else {
                    // Album empty or failed to load, skip it
                    targetIndex += direction;
                    if (targetIndex < 0) targetIndex = flatNavOrder.length - 1;
                    if (targetIndex >= flatNavOrder.length) targetIndex = 0;
                    item = flatNavOrder[targetIndex];
                }
            } else if (item.type === 'album_marker') {
                // Skip album markers, go to next item
                targetIndex += direction;
                if (targetIndex < 0) targetIndex = flatNavOrder.length - 1;
                if (targetIndex >= flatNavOrder.length) targetIndex = 0;
                item = flatNavOrder[targetIndex];
            }
            attempts++;
        }
        
        // Phase 5: support polymorphic items (type: 'item') and legacy (type: 'photo')
        if (!item || (item.type !== 'item' && item.type !== 'photo')) return;
        
        // Reset zoom before navigating so slide animations aren't affected by transforms
        resetZoom(false);
        
        // Animation setup
        let currentImg = null;
        let slideOutX = 0;
        let slideInX = 0;
        
        if (animate && mediaContainer) {
            currentImg = mediaContainer.querySelector('img, video');
            if (currentImg) {
                const containerWidth = mediaContainer.offsetWidth;
                slideOutX = direction > 0 ? -containerWidth : containerWidth;
                slideInX = direction > 0 ? containerWidth : -containerWidth;
                
                // Apply transition to current image
                currentImg.style.transition = 'transform 0.2s ease-out';
                currentImg.style.transform = `translateX(${slideOutX}px)`;
                
                // Wait for animation
                await new Promise(resolve => setTimeout(resolve, 200));
            }
        }
        
        currentNavIndex = targetIndex;
        const newPhotoId = item.id;
        currentPhotoId = newPhotoId;
        
        // Check if this photo is part of an album
        if (item.albumId) {
            // Find all photos in this album and set context
            const albumPhotos = flatNavOrder.filter(p => p.albumId === item.albumId);
            const albumIndex = albumPhotos.findIndex(p => p.id === newPhotoId);
            
            albumContext = {
                photos: albumPhotos,
                index: albumIndex >= 0 ? albumIndex : 0,
                albumId: item.albumId
            };
        } else {
            window.clearAlbumContext();
        }
        
        // Load and display
        await window.loadPhoto(newPhotoId);
        
        // Animate new image in
        if (animate && slideInX !== 0) {
            const newImg = mediaContainer?.querySelector('img, video');
            if (newImg) {
                newImg.style.transition = 'none';
                newImg.style.transform = `translateX(${slideInX}px)`;
                
                // Force reflow
                newImg.offsetHeight;
                
                // Animate in
                newImg.style.transition = 'transform 0.2s ease-out';
                newImg.style.transform = 'translateX(0)';
            }
        }
        
        // Update album indicator if in album
        if (albumContext) {
            window.updateAlbumIndicator?.(albumContext.index, albumContext.photos.length);
        }
        
        // Update URL
        const url = new URL(window.location.href);
        url.searchParams.set('photo_id', newPhotoId);
        window.history.pushState({ photoId: newPhotoId }, '', url.toString());
    };

    // Render a single lightbox image. For JXL, use <picture> so capable browsers
    // load the JXL original while others fall back to the server-rendered JPEG.
    function renderLightboxImage(mediaContainer, src, isJxl, photoName, quality = 'fit') {
        const alt = escapeHtml(photoName || '');
        if (isJxl) {
            mediaContainer.innerHTML = `
                <picture>
                    <source srcset="${src}" type="image/jxl">
                    <img class="lightbox-image" data-quality="${quality}" src="${src}?format=jpeg" alt="${alt}">
                </picture>
            `;
        } else {
            mediaContainer.innerHTML = `
                <img class="lightbox-image" data-quality="${quality}" src="${src}" alt="${alt}">
            `;
        }
        resetZoom(false);
    }

    window.loadPhoto = async function(photoId) {
        if (!lightbox) return;
        
        const mediaContainer = lightbox.querySelector('.lightbox-media');
        const albumIndicator = document.getElementById('lightbox-album-indicator');
        const albumBars = document.getElementById('lightbox-album-bars');
        const editAlbumBtn = document.getElementById('lightbox-edit-album');

        if (!mediaContainer) return;

        // Cancel any previous image loading
        cancelImageLoading();

        try {
            // Create new AbortController for this fetch
            currentFetchController = new AbortController();
            const signal = currentFetchController.signal;
            
            const resp = await fetch(`${getBaseUrl()}/api/items/${photoId}`, { signal });
            if (!resp.ok) throw new Error('Failed to load photo');
            
            const photo = await resp.json();

            // Check if cancelled
            if (signal.aborted) {
                return;
            }

            // Update current photo ID
            currentPhotoId = photoId;
            window.currentLightboxPhotoId = photoId;  // For tag editor compatibility

            currentMediaType = photo.media_type || null;

            // Reader mode for notes: centered document column with its own
            // toolbar (close/edit), no arrow/swipe navigation.
            lightbox.classList.toggle('note-mode', photo.type === 'note');

            // Render media using FileAccessService (handles server-side encrypted files)
            const mimeType = photo.content_type || (photo.media_type === 'video' ? 'video/mp4' : 'image/jpeg');

            if (photo.type === 'note') {
                // Text notes: fetch decrypted content and hand it to the
                // NoteViewer reader (markdown rendering or syntax highlighting).
                try {
                    const textUrl = await FileAccessService.getFileUrl(photoId, { photo });
                    // cache:'reload' bypasses a stale browser-cached body:
                    // notes are rewritten under the same /files/{id} URL.
                    const textResp = await fetch(textUrl, { cache: 'reload' });
                    if (!textResp.ok) throw new Error(`HTTP ${textResp.status}`);
                    const text = await textResp.text();
                    if (currentPhotoId !== photoId) return;  // Navigated away meanwhile
                    window.NoteViewer.renderReader(
                        mediaContainer, text, photo, photo.can_edit !== false
                    );
                } catch (err) {
                    console.error('[lightbox] Failed to load note:', err);
                    mediaContainer.innerHTML = `<p>Error: Failed to load text</p>`;
                }
            } else if (photo.media_type === 'video') {
                // Videos: load directly via FileAccessService.
                // Browsers cannot decode MKV reliably in <video> (most audio
                // codecs in MKV — AC3/DTS/eAC3/FLAC — are unsupported, so the
                // video plays muted). For MKV we skip <video> entirely and show
                // a download overlay. Other containers (MP4/WebM/animated WebP)
                // try to play inline and fall back to download on error.
                try {
                    const videoUrl = await FileAccessService.getFileUrl(photoId, { photo });
                    const downloadName = photo.original_name || photo.title || `${photoId}.bin`;
                    const ct = photo.content_type || '';
                    const isMkv = ct.includes('matroska') || ct.includes('mkv')
                        || /\.(mkv)$/i.test(downloadName);

                    if (isMkv) {
                        // Skip <video> entirely: MKV audio codecs are typically
                        // unsupported, so inline playback would be silent.
                        showVideoUnsupportedOverlay(
                            mediaContainer,
                            videoUrl,
                            downloadName,
                            true
                        );
                    } else {
                        mediaContainer.innerHTML =
                            `<video class="lightbox-video" controls autoplay preload="metadata" src="${videoUrl}"></video>`;
                        const videoEl = mediaContainer.querySelector('video');
                        videoEl.addEventListener('error', () => {
                            showVideoUnsupportedOverlay(
                                mediaContainer,
                                videoUrl,
                                downloadName,
                                false
                            );
                        });
                    }
                } catch (err) {
                    console.error('[lightbox] Failed to load video:', err);
                    mediaContainer.innerHTML = `<p>Error: Failed to load video</p>`;
                }
            } else {
                // Images
                const loadId = Date.now();
                mediaContainer.dataset.loadingId = loadId;
                const isJxl = photo.content_type === 'image/jxl';

                // All images: start with the thumbnail, then load the full image in the
                // background and swap to it once ready. A single <img> element is used;
                // zoom switches it from fit CSS to natural-size CSS so detail is preserved.
                try {
                    const thumbUrl = await FileAccessService.getThumbnailUrl(photoId, { photo });
                    renderLightboxImage(mediaContainer, thumbUrl, false, photo.original_name, 'thumbnail');
                } catch (err) {
                    console.error('[lightbox] Failed to load thumbnail:', err);
                    mediaContainer.innerHTML = `<p>Error: Failed to load thumbnail</p>`;
                    return; // Don't try to load full image if thumbnail failed
                }

                // Load full image in background
                try {
                    const fullUrl = await FileAccessService.getFileUrl(photoId, { photo });

                    if (isJxl) {
                        // For JXL: start loading the progressive JXL original. JXL-capable
                        // browsers will decode it; if the browser doesn't support JXL,
                        // onerror fires and we fall back to the server-rendered JPEG.
                        const jxlImg = new Image();
                        currentFullImageLoader = jxlImg;

                        jxlImg.onload = () => {
                            if (mediaContainer.dataset.loadingId == loadId && currentPhotoId === photoId && currentFullImageLoader === jxlImg) {
                                currentFullImageLoader = null;
                                renderLightboxImage(mediaContainer, fullUrl, true, photo.original_name, 'full');
                            }
                        };

                        jxlImg.onerror = () => {
                            if (currentFullImageLoader === jxlImg) {
                                currentFullImageLoader = null;
                            }
                            // Browser doesn't support JXL or the JXL request failed;
                            // load the full JPEG fallback instead.
                            const jpegUrl = `${fullUrl}?format=jpeg`;
                            const jpegImg = new Image();
                            currentFullImageLoader = jpegImg;

                            jpegImg.onload = () => {
                                if (mediaContainer.dataset.loadingId == loadId && currentPhotoId === photoId && currentFullImageLoader === jpegImg) {
                                    currentFullImageLoader = null;
                                    renderLightboxImage(mediaContainer, fullUrl, true, photo.original_name, 'full');
                                }
                            };

                            jpegImg.onerror = () => {
                                if (currentFullImageLoader === jpegImg) {
                                    currentFullImageLoader = null;
                                }
                                console.warn('[lightbox] Failed to load JXL fallback JPEG, keeping thumbnail');
                            };

                            jpegImg.src = jpegUrl;
                        };

                        jxlImg.src = fullUrl;
                    } else {
                        const fullImg = new Image();
                        currentFullImageLoader = fullImg;

                        fullImg.onload = () => {
                            if (mediaContainer.dataset.loadingId == loadId && currentPhotoId === photoId && currentFullImageLoader === fullImg) {
                                currentFullImageLoader = null;
                                renderLightboxImage(mediaContainer, fullUrl, false, photo.original_name, 'full');
                            }
                        };
                        fullImg.onerror = () => {
                            if (currentFullImageLoader === fullImg) {
                                currentFullImageLoader = null;
                            }
                            console.warn('[lightbox] Failed to load full image, keeping thumbnail');
                        };
                        fullImg.src = fullUrl;
                    }
                } catch (err) {
                    console.warn('[lightbox] Failed to start full image load:', err);
                }
            }

            // Note: Tags and date are now shown in the details panel only

            // Debug album data

            // Album indicator - show if in album context
            if (albumContext) {
                if (albumIndicator) albumIndicator.classList.remove('hidden');
                if (albumBars) {
                    albumBars.innerHTML = albumContext.photos.map((p, i) => 
                        `<div class="album-bar ${i === albumContext.index ? 'active' : ''}"></div>`
                    ).join('');
                }
                if (editAlbumBtn) {
                    editAlbumBtn.classList.remove('hidden');
                    // Get album ID from first photo in album context
                    const albumId = albumContext.photos[0]?.albumId;
                    if (albumId) {
                        editAlbumBtn.onclick = function() {
                            if (typeof window.openAlbumEditor === 'function') {
                                window.openAlbumEditor(albumId);
                            }
                        };
                    }
                }
            } else if (photo.album) {
                // Photo is part of an album
                if (albumIndicator) albumIndicator.classList.remove('hidden');
                if (albumBars) {
                    albumBars.innerHTML = photo.album.item_ids.map((id, i) =>
                        `<div class="album-bar ${i + 1 === photo.album.current ? 'active' : ''}"></div>`
                    ).join('');
                }
                if (editAlbumBtn) {
                    editAlbumBtn.classList.remove('hidden');
                    const albumId = photo.album.id;
                    if (!albumId) {
                        console.error('[lightbox] Album ID is undefined! photo.album:', photo.album);
                        editAlbumBtn.classList.add('hidden');
                    } else {
                        editAlbumBtn.onclick = function() {
                            if (typeof window.openAlbumEditor === 'function') {
                                window.openAlbumEditor(albumId);
                            } else {
                                console.error('[lightbox] openAlbumEditor is not available');
                            }
                        };
                    }
                }
            } else {
                if (albumIndicator) albumIndicator.classList.add('hidden');
                if (editAlbumBtn) editAlbumBtn.classList.add('hidden');
            }

            // Edit details button (now in bottom bar)
            const editDetailsBtn = document.getElementById('lightbox-edit-details');
            if (editDetailsBtn) {
                editDetailsBtn.onclick = () => window.openItemDetails?.(photoId);
            }
            
            // Update panels if open
            updatePanelsOnNavigation(photoId, photo);

        } catch (err) {
            if (err.name === 'AbortError') {
                return;
            }
            console.error('Failed to load photo:', err);
            mediaContainer.innerHTML = '<p>Error loading photo</p>';
        } finally {
            // Clear fetch controller when done (unless aborted, which returns early)
            currentFetchController = null;
        }
    };

    window.updateAlbumIndicator = function(index, total) {
        const albumBars = document.getElementById('lightbox-album-bars');
        
        if (albumBars && albumContext) {
            albumBars.innerHTML = albumContext.photos.map((p, i) => 
                `<div class="album-bar ${i === index ? 'active' : ''}"></div>`
            ).join('');
        }
    };

    // Reload current photo (for refreshing tags after edit)
    window.reloadCurrentPhoto = function() {
        if (currentPhotoId) {
            window.loadPhoto(currentPhotoId);
        }
    };

    // Copy link to current photo
    window.copyPhotoLink = async function() {
        const photoId = currentPhotoId || window.currentLightboxPhotoId;
        if (!photoId) {
            console.warn('[lightbox] No photo ID available to copy');
            return;
        }
        
        const externalHost = window.SYNTH_EXTERNAL_HOST;
        const baseUrl = window.SYNTH_BASE_URL || '';

        // Copy-link URLs carry 12-char id prefixes (resolved on the server
        // for the folder and on the client for photo/album when opened).
        const shortId = (id) => (id ? id.slice(0, ID_PREFIX_LEN) : null);
        const params = new URLSearchParams();
        params.set('photo_id', shortId(photoId));
        if (window.currentFolderId) {
            params.set('folder_id', shortId(window.currentFolderId));
        }
        if (albumContext && albumContext.albumId) {
            params.set('album_id', shortId(albumContext.albumId));
        }

        const query = params.toString();
        let link;
        if (externalHost) {
            link = `https://${externalHost}${baseUrl}/?${query}`;
        } else {
            link = `${window.location.origin}${baseUrl}/?${query}`;
        }
        
        const copied = await _copyToClipboard(link);
        const btn = document.getElementById('lightbox-copy-link');
        
        if (copied) {
            if (btn) {
                const originalTitle = btn.getAttribute('title');
                btn.setAttribute('title', 'Copied!');
                btn.classList.add('copied');
                setTimeout(() => {
                    btn.setAttribute('title', originalTitle || 'Copy link');
                    btn.classList.remove('copied');
                }, 1500);
            }
        } else {
            // Manual fallback modal for mobile/unsupported browsers
            console.warn('[lightbox] Automated copy failed, showing manual fallback');
            window.prompt('Copy this link manually:', link);
            if (btn) {
                btn.classList.add('copied');
                setTimeout(() => {
                    btn.classList.remove('copied');
                }, 1500);
            }
        }
    };

    // Init on DOM ready
    document.addEventListener('DOMContentLoaded', () => {
        init();
    });

    // Jest exports (inert in the browser)
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { uniqueIdMatch, findItemIndex, ID_PREFIX_LEN, FULL_ID_LEN };
    }

})();
