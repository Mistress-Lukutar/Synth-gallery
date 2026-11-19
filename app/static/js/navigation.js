/**
 * Navigation module - SPA navigation without page reload
 * Phase 2: Navigation Module
 */

(function() {
    // Current sort preference
    let currentSort = 'uploaded';

    // Saved inline display values of gallery sections, captured by showTagsView.
    const tagsViewSaved = { subfolders: '' };

    // Expose to window for masonry sorting
    window.currentSortMode = currentSort;

    // --- Pure helpers (exported for unit tests) ---

    // SPA URL for a folder view.
    function buildFolderUrl(baseUrl, folderId) {
        return `${baseUrl}/?folder_id=${folderId}`;
    }

    // SPA URL for the in-gallery tags view (with optional tag name).
    function buildTagsUrl(baseUrl, tagName) {
        return tagName
            ? `${baseUrl}/?view=tags&tag=${encodeURIComponent(tagName)}`
            : `${baseUrl}/?view=tags`;
    }

    // Display extension for a note card (e.g. "notes.MD" -> "md").
    function getNoteExtension(displayName) {
        const name = displayName || '';
        return (name.includes('.') ? name.split('.').pop() : 'txt').toLowerCase();
    }

    // Tooltip label for the sort button.
    function getSortLabel(sort) {
        return sort === 'taken' ? 'Sort: Date Taken' : 'Sort: Date Uploaded';
    }
    window.getSortLabel = getSortLabel;
    window.buildTagsUrl = buildTagsUrl;

    // Navigate to folder via SPA
    // pushState: true = add history entry, false = no history change, 'replace' = replace current entry
    window.navigateToFolder = async function(folderId, pushState = true, event = null) {

        if (event) {
            event.preventDefault();
            event.stopPropagation();
        }

        // Hide tags view before navigating to a folder.
        // The stale folder content stays hidden until the new folder renders —
        // restoring it here flashes the previous folder for the duration of the fetch.
        if (typeof window.isTagsViewVisible === 'function' && window.isTagsViewVisible()) {
            window.hideTagsView();
            const staleGallery = document.getElementById('gallery');
            if (staleGallery) staleGallery.style.display = 'none';
            const staleHeader = document.querySelector('.folder-header');
            if (staleHeader) staleHeader.style.display = 'none';
        }

        const gallery = document.getElementById('gallery');
        if (gallery) {
            gallery.style.opacity = '0.5';
        }
        
        try {
            const resp = await fetch(`${getBaseUrl()}/api/folders/${folderId}/content`);
            if (!resp.ok) {
                throw new Error('Failed to load folder');
            }
            
            const data = await resp.json();
            
            if (pushState === true) {
                history.pushState({ folderId: folderId }, '', buildFolderUrl(getBaseUrl(), folderId));
            } else if (pushState === 'replace') {
                history.replaceState({ folderId: folderId }, '', buildFolderUrl(getBaseUrl(), folderId));
            }
            
            window.currentFolderId = folderId;
            
            // Clear selection when navigating to a different folder
            if (typeof window.clearSelection === 'function') {
                window.clearSelection();
            }
            
            if (data.sort) {
                currentSort = data.sort;
                window.currentSortMode = currentSort;
                updateSortUI(currentSort);
                // Also update dropdown UI if available
                if (typeof window.updateSortDropdownUI === 'function') {
                    window.updateSortDropdownUI(currentSort);
                }
            }
            
            renderFolderContent(data);
            
            if (typeof updateSidebarActiveState === 'function') {
                updateSidebarActiveState(folderId);
            }
            
            if (typeof loadFolderTree === 'function') {
                loadFolderTree();
            }
            
            // Close sidebar on mobile after navigation
            if (typeof closeSidebar === 'function') {
                closeSidebar();
            }
            
            // Reset folder header buttons
            const folderHeader = document.querySelector('.folder-header');
            if (folderHeader && data.folder) {
                const shareBtn = folderHeader.querySelector('button[title="Share"]');
                const editBtn = folderHeader.querySelector('button[title^="Edit"]');
                const sortBtn = folderHeader.querySelector('#sort-btn');
                
                if (sortBtn) sortBtn.style.display = '';
                
                const userId = window.SYNTH_USER_ID;
                const canShare = data.folder.user_id === userId;
                const canEdit = data.folder.permission === 'owner' || data.folder.permission === 'editor';
                
                if (shareBtn) shareBtn.style.display = canShare ? '' : 'none';
                if (editBtn) editBtn.style.display = canEdit ? '' : 'none';
                
                if (shareBtn) shareBtn.setAttribute('onclick', `openShareModal('${folderId}')`);
                if (editBtn) editBtn.setAttribute('onclick', `openEditFolder('${folderId}')`);
            }
            
        } catch (err) {
            console.error('[SPA] Navigation failed:', err);
            window.location.href = buildFolderUrl(getBaseUrl(), folderId);
        }
        
        return false;
    };

    // Navigate to default folder
    window.navigateToDefaultFolder = async function() {
        // Hide tags view before navigating (no-op if not visible/absent).
        if (typeof window.hideTagsView === 'function') {
            window.hideTagsView();
        }
        try {
            const resp = await fetch(`${getBaseUrl()}/api/user/default-folder`);
            if (!resp.ok) throw new Error('Failed to get default folder');
            const data = await resp.json();
            if (data.folder_id) {
                navigateToFolder(data.folder_id);
            }
        } catch (err) {
            console.error('Failed to navigate to default folder:', err);
        }
    };

    // Render folder content in gallery
    window.renderFolderContent = function(data) {
        
        // Update sort UI if sort data is available
        if (data.sort) {
            window.currentSortMode = data.sort;
            if (typeof window.updateSortDropdownUI === 'function') {
                window.updateSortDropdownUI(data.sort);
            }
        }
        
        const gallery = document.getElementById('gallery');
        
        if (!gallery) {
            console.error('[renderFolderContent] Gallery element not found!');
            return;
        }

        // Undo the stale-content hiding from navigateToFolder (tags-view exit).
        gallery.style.display = '';

        // Update folder header
        const folderHeader = document.querySelector('.folder-header');
        if (folderHeader) folderHeader.style.removeProperty('display');
        if (folderHeader && data.folder) {
            const folderNameEl = folderHeader.querySelector('h2');
            if (folderNameEl) {
                folderNameEl.textContent = data.folder.name;
            }
            
            const uploadBtn = folderHeader.querySelector('#folder-upload-btn');
            if (uploadBtn) {
                const canUpload = data.folder.permission === 'owner' || data.folder.permission === 'editor';
                uploadBtn.style.display = canUpload ? '' : 'none';
            }
            
            const shareBtn = folderHeader.querySelector('button[title="Share"]');
            const editBtn = folderHeader.querySelector('button[title^="Edit"]');
            const userId = window.SYNTH_USER_ID;
            if (shareBtn) shareBtn.style.display = data.folder.user_id === userId ? '' : 'none';
            if (editBtn) editBtn.style.display = data.folder.user_id === userId ? '' : 'none';
            
            if (shareBtn) shareBtn.setAttribute('onclick', `openShareModal('${data.folder.id}')`);
            if (editBtn) editBtn.setAttribute('onclick', `openEditFolder('${data.folder.id}')`);
        }
        
        // Handle subfolders
        const subfoldersSection = document.getElementById('subfolders-section');
        if (data.subfolders && data.subfolders.length > 0) {
            let html = '<div class="subfolders-grid">';
            data.subfolders.forEach(folder => {
                html += `
                    <a href="${getBaseUrl()}/?folder_id=${folder.id}" class="subfolder-tile" data-folder-id="${folder.id}" onclick="event.preventDefault(); event.stopPropagation(); navigateToFolder('${folder.id}'); return false;">
                        <svg class="subfolder-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
                        </svg>
                        <span class="subfolder-name">${escapeHtml(folder.name)}</span>
                        <span class="subfolder-count">${folder.item_count || 0}</span>
                    </a>
                `;
            });
            html += '</div>';
            subfoldersSection.innerHTML = html;
            subfoldersSection.style.display = '';
        } else if (subfoldersSection) {
            subfoldersSection.innerHTML = '';
            subfoldersSection.style.display = 'none';
        }
        
        // Build gallery HTML
        let html = '';
        const items = data.items || [];
        
        items.forEach(item => {
            // Phase 5: Polymorphic items only (type: 'item' with item_type)
            const isMedia = item.type === 'item' && item.item_type === 'media';
            const isNote = item.type === 'item' && item.item_type === 'note';
            
            if (item.type === 'album') {
                const album = item;
                const coverId = album.cover_item_id || album.effective_cover_item_id;
                
                // Use cover_thumb dimensions if available (v0.8.5 style), otherwise fallback to thumb dimensions
                const thumbWidth = album.cover_thumb_width || album.thumb_width;
                const thumbHeight = album.cover_thumb_height || album.thumb_height;
                const hasDims = thumbWidth && thumbHeight;
                
                // Default to square for albums without cover/dimensions
                const rawWidth = hasDims ? thumbWidth : 280;
                const rawHeight = hasDims ? thumbHeight : 280;
                const clamped = window.clampGalleryAspect ? window.clampGalleryAspect(rawWidth, rawHeight) : { width: rawWidth, height: rawHeight };
                const finalWidth = Math.round(clamped.width);
                const finalHeight = Math.round(clamped.height);
                const dimsAttr = `data-thumb-width="${finalWidth}" data-thumb-height="${finalHeight}"`;
                const aspectStyle = `style="aspect-ratio: ${finalWidth} / ${finalHeight};"`;
                
                // Unified image handling - use data attributes for async resolution
                let imgHtml;
                if (coverId) {
                    const thumbBase = `${getBaseUrl()}/files/${coverId}/thumbnail`;
                    // Thumbnails are always JPEG; do not wrap them in a JXL source.
                    imgHtml = `
                        <div class="gallery-placeholder"></div>
                        <img data-item-id="${coverId}"
                             alt="${escapeHtml(album.name)}"
                             loading="lazy"
                             onload="this.previousElementSibling.style.display='none'; this.style.opacity='1';"
                             onerror="handleImageError(this, 'access')"
                             style="opacity: 0;"
                             src="${thumbBase}">
                    `;
                } else {
                    imgHtml = `
                        <div class="album-placeholder">
                            <span>Empty Album</span>
                        </div>
                    `;
                }
                
                // Add date attributes for sorting
                const uploadedAt = album.uploaded_at || '';
                const takenAt = album.taken_at || '';
                
                html += `
                    <div class="gallery-item album-item" data-album-id="${album.id}" data-item-type="album"
                         ${coverId ? `data-cover-photo-id="${coverId}"` : ''}
                         ${dimsAttr}
                         data-item-count="${album.item_count || 0}"
                         data-uploaded-at="${uploadedAt}"
                         data-taken-at="${takenAt}">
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
            } else if (isNote) {
                // Text note: cover image (if set) or extension-icon card
                const note = item;
                const displayName = note.original_name || note.title || 'Untitled';
                const ext = getNoteExtension(displayName);
                const uploadedAt = note.uploaded_at || '';
                const takenAt = note.taken_at || '';
                const dateAttrs = `data-uploaded-at="${uploadedAt}" data-taken-at="${takenAt}"`;
                const hasCover = note.has_thumbnail === true || note.has_thumbnail === 'true';
                const thumbBase = `${getBaseUrl()}/files/${note.id}/thumbnail`;

                // With a cover, match the media-card contract: use the
                // cover's thumbnail dimensions (clamped like media items).
                // Without a cover keep the fixed extension-icon card.
                const rawWidth = (hasCover && note.thumb_width) ? note.thumb_width : 280;
                const rawHeight = (hasCover && note.thumb_height) ? note.thumb_height : 210;
                const clamped = window.clampGalleryAspect ? window.clampGalleryAspect(rawWidth, rawHeight) : { width: rawWidth, height: rawHeight };
                const finalWidth = Math.round(clamped.width);
                const finalHeight = Math.round(clamped.height);

                html += `
                    <div class="gallery-item note-item"
                         data-item-id="${note.id}"
                         data-item-type="item"
                         data-media-type="note"
                         data-note-ext="${escapeHtml(ext)}"
                         data-thumb-width="${finalWidth}"
                         data-thumb-height="${finalHeight}"
                         ${dateAttrs}>
                        <div class="gallery-link" onclick="openItem('${note.id}')" style="aspect-ratio: ${finalWidth} / ${finalHeight};">
                            ${hasCover ? `
                                <div class="note-placeholder note-cover-fallback hidden">
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" width="40" height="40">
                                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                                        <polyline points="14 2 14 8 20 8"></polyline>
                                        <line x1="16" y1="13" x2="8" y2="13"></line>
                                        <line x1="16" y1="17" x2="8" y2="17"></line>
                                    </svg>
                                    <span class="note-ext">${escapeHtml(ext)}</span>
                                </div>
                                <img class="note-cover-img"
                                     alt="${escapeHtml(displayName)}"
                                     loading="lazy"
                                     onerror="this.style.display='none'; this.previousElementSibling.classList.remove('hidden'); this.nextElementSibling.style.display='none';"
                                     src="${thumbBase}">
                                <span class="note-cover-badge">${escapeHtml(ext)}</span>
                            ` : `
                                <div class="note-placeholder">
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" width="40" height="40">
                                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                                        <polyline points="14 2 14 8 20 8"></polyline>
                                        <line x1="16" y1="13" x2="8" y2="13"></line>
                                        <line x1="16" y1="17" x2="8" y2="17"></line>
                                    </svg>
                                    <span class="note-ext">${escapeHtml(ext)}</span>
                                    <span class="note-filename" title="${escapeHtml(displayName)}">${escapeHtml(displayName)}</span>
                                </div>
                            `}
                        </div>
                        <div class="select-indicator" title="Select">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3">
                                <polyline points="20 6 9 17 4 12"></polyline>
                            </svg>
                        </div>
                    </div>
                `;
            } else if (isMedia) {
                // Unified media item handling (polymorphic items or legacy photos)
                const media = item;
                const mediaType = media.media_type || 'image';
                const displayName = media.original_name || 'Untitled';
                
                // Use stored dimensions or default to 4:3 aspect ratio
                const hasDims = media.thumb_width && media.thumb_height;
                const rawWidth = hasDims ? media.thumb_width : 280;
                const rawHeight = hasDims ? media.thumb_height : 210;
                const clamped = window.clampGalleryAspect ? window.clampGalleryAspect(rawWidth, rawHeight) : { width: rawWidth, height: rawHeight };
                const finalWidth = Math.round(clamped.width);
                const finalHeight = Math.round(clamped.height);
                const dimsAttr = `data-thumb-width="${finalWidth}" data-thumb-height="${finalHeight}"`;
                const aspectStyle = `style="aspect-ratio: ${finalWidth} / ${finalHeight};"`;
                
                // Add date attributes for sorting
                const uploadedAt = media.uploaded_at || '';
                const takenAt = media.taken_at || '';
                const dateAttrs = `data-uploaded-at="${uploadedAt}" data-taken-at="${takenAt}"`;
                
                const thumbBase = `${getBaseUrl()}/files/${media.id}/thumbnail`;

                // Unified template for all media - uses data attributes for async resolution
                // Thumbnails are always JPEG, so no JXL <source> is needed here.
                html += `
                    <div class="gallery-item" 
                         data-item-id="${media.id}"
                         data-item-type="item"
                         data-media-type="${mediaType}"
                         ${dimsAttr}
                         ${dateAttrs}>
                        <div class="gallery-link" onclick="openItem('${media.id}')" ${aspectStyle}>
                            <div class="gallery-placeholder"></div>
                            <img data-item-id="${media.id}"
                                 alt="${escapeHtml(displayName)}"
                                 loading="lazy"
                                 onload="this.previousElementSibling.style.display='none'; this.style.opacity='1';"
                                 onerror="handleImageError(this, 'access')"
                                 style="opacity: 0;"
                                 src="${thumbBase}">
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
                    <p>No photos yet</p>
                    <p>Click "Upload" to add your first photos</p>
                </div>
            `;
        }
        
        // Clear and set HTML - masonry will take over from here
        gallery.innerHTML = html;
        gallery.style.opacity = '1';
        
        // Trigger masonry rebuild - it will read items directly from DOM
        if (typeof window.rebuildMasonry === 'function') {
            window.rebuildMasonry(true);
        } else {
            // If masonry not loaded yet, wait for it
            setTimeout(() => {
                if (typeof window.rebuildMasonry === 'function') {
                    window.rebuildMasonry(true);
                }
            }, 50);
        }
    };

    // Update sort UI - update tooltip only, SVG icon stays unchanged
    function updateSortUI(sort) {
        const sortBtn = document.getElementById('sort-btn');
        if (sortBtn) {
            sortBtn.setAttribute('title', getSortLabel(sort));
        }
    }

    // Handle browser back/forward
    window.addEventListener('popstate', (event) => {
        if (event.state && event.state.tagsView) {
            window.showTagsView(false);
        } else if (event.state && event.state.folderId) {
            navigateToFolder(event.state.folderId, false);
        } else {
            // No state: default to the initial folder, hiding tags view first.
            if (typeof window.hideTagsView === 'function') {
                window.hideTagsView();
            }
            navigateToDefaultFolder();
        }
    });

    // SPA click interception: intercept sidebar/details-panel links to the tags view.
    document.addEventListener('click', (e) => {
        const a = e.target.closest && e.target.closest('a[href$="view=tags"]');
        if (a && document.getElementById('tags-view')) {
            e.preventDefault();
            window.showTagsView();
        }
    });

    // --- Tags view switch helpers ---

    // Sidebar highlight: tags link lit while the tags view is open,
    // folder items unlit (same pattern as the AI Chat toggle).
    function syncTagsSidebarHighlight() {
        const tagsLink = document.getElementById('tags-view-toggle');
        if (tagsLink) tagsLink.classList.toggle('active', window.isTagsViewVisible());
        if (window.isTagsViewVisible()) {
            document.querySelectorAll('.folder-item.active').forEach(item => {
                item.classList.remove('active');
            });
        }
    }

    /** Return true when the in-gallery tags view is currently visible. */
    window.isTagsViewVisible = function isTagsViewVisible() {
        const tv = document.getElementById('tags-view');
        return !!(tv && tv.style.display !== 'none' && tv.offsetParent !== null);
    };

    /**
     * Show the in-gallery tags view.
     * @param {boolean|string} [pushState=true] - true=push, 'replace'=replace history, false=no change.
     * @returns {boolean} false if #tags-view does not exist.
     */
    window.showTagsView = function showTagsView(pushState = true) {
        const tv = document.getElementById('tags-view');
        if (!tv) return false;

        // Hide gallery sections.
        const folderHeader = document.querySelector('.folder-header');
        if (folderHeader) folderHeader.style.display = 'none';
        const subfoldersSection = document.getElementById('subfolders-section');
        if (subfoldersSection) {
            // Remember the folder-driven visibility so hideTagsView restores it exactly.
            tagsViewSaved.subfolders = subfoldersSection.style.display;
            subfoldersSection.style.display = 'none';
        }
        const gallery = document.getElementById('gallery');
        if (gallery) gallery.style.display = 'none';

        // Show tags view.
        tv.style.removeProperty('display');

        // Lazy-init tags-page module if not already done.
        if (typeof window.initTagsPage === 'function' && !window.__tagsPageInited) {
            window.initTagsPage();
        }

        // History management.
        const baseUrl = typeof getBaseUrl === 'function' ? getBaseUrl() : '';
        if (pushState === true) {
            history.pushState({ tagsView: true }, '', buildTagsUrl(baseUrl));
        } else if (pushState === 'replace') {
            history.replaceState({ tagsView: true }, '', buildTagsUrl(baseUrl));
        }

        // Close mobile sidebar.
        if (typeof closeSidebar === 'function') {
            closeSidebar();
        }

        syncTagsSidebarHighlight();

        return true;
    };

    /** Hide the in-gallery tags view and restore the gallery. */
    window.hideTagsView = function hideTagsView() {
        const tv = document.getElementById('tags-view');
        if (tv) tv.style.display = 'none';

        // Restore gallery sections.
        const folderHeader = document.querySelector('.folder-header');
        if (folderHeader) folderHeader.style.removeProperty('display');
        const subfoldersSection = document.getElementById('subfolders-section');
        if (subfoldersSection) {
            subfoldersSection.style.display = tagsViewSaved.subfolders;
        }
        const gallery = document.getElementById('gallery');
        if (gallery) gallery.style.removeProperty('display');

        syncTagsSidebarHighlight();
    };

    // --- End tags view switch helpers ---
    // Phase 5: Uses data-item-id for polymorphic items
    async function resolveThumbnails() {
        if (typeof FileAccessService === 'undefined') {
            console.warn('[navigation] FileAccessService not available');
            return;
        }

        // Support both new (data-item-id) and legacy (data-photo-id) during transition
        const images = document.querySelectorAll('img[data-item-id]:not([src]), img[data-photo-id]:not([src])');
        
        for (const img of images) {
            const itemId = img.dataset.itemId || img.dataset.photoId;
            
            try {
                const url = `${getBaseUrl()}/files/${itemId}/thumbnail`;
                img.src = url;
            } catch (err) {
                console.error(`[navigation] Failed to resolve thumbnail for ${itemId}:`, err);
                img.dispatchEvent(new Event('error'));
            }
        }
    }

    // Expose to window for external calls
    window.resolveGalleryThumbnails = resolveThumbnails;

    // Auto-resolve on DOM ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', resolveThumbnails);
    } else {
        resolveThumbnails();
    }

    // Re-resolve after gallery renders (called from renderFolderContent)
    const originalRenderFolderContent = window.renderFolderContent;
    window.renderFolderContent = function(data) {
        originalRenderFolderContent(data);
        // Delay to let DOM update
        setTimeout(resolveThumbnails, 0);
    };

    // Phase 5: openItem is an alias for openPhoto (polymorphic items)
    window.openItem = function(itemId) {
        // Delegate to existing openPhoto function
        if (typeof window.openPhoto === 'function') {
            window.openPhoto(itemId);
        } else {
            console.error('[navigation] openPhoto not available');
        }
    };

    // CommonJS export for Jest unit tests (no-op in the browser).
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = {
            buildFolderUrl,
            buildTagsUrl,
            getNoteExtension,
            getSortLabel,
        };
    }

})();
