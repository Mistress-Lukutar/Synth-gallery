/**
 * Initialization module - Page load setup
 * Phase 7: Initialization
 */

document.addEventListener('DOMContentLoaded', () => {

    // Set current folder ID from URL
    const urlParams = new URLSearchParams(window.location.search);
    window.currentFolderId = urlParams.get('folder_id');
    // Copy-link deep URLs carry shortened ids; the server resolves them at
    // page render (full ids + containing album), which lets the lightbox
    // open with a single album fetch instead of searching the whole folder.
    const photoId = window.__DEEP_LINK_PHOTO_ID || urlParams.get('photo_id');
    const albumId = window.__DEEP_LINK_ALBUM_ID || urlParams.get('album_id');

    // Deep link with an anchor (?photo_id=...#heading): navigateToFolder
    // rewrites the URL without the hash, so hand it to the note viewer now.
    if (photoId && window.location.hash && window.NoteViewer) {
        try {
            window.NoteViewer.setPendingFragment(decodeURIComponent(window.location.hash.slice(1)));
        } catch (e) {
            window.NoteViewer.setPendingFragment(window.location.hash.slice(1));
        }
    }

    // Load initial folder if provided by server
    // Wait for gallery element to be present (from gallery.html)
    // Use 'replace' to update URL without adding history entry
    if (window.INITIAL_FOLDER_ID && typeof navigateToFolder === 'function') {
        const gallery = document.getElementById('gallery');
        if (gallery) {
            // If photo_id is in URL, open it after folder loads
            if (photoId) {
                navigateToFolder(window.INITIAL_FOLDER_ID, 'replace').then(() => {
                    // Wait a bit for gallery to render, then open photo
                    setTimeout(() => {
                        if (typeof window.openPhoto === 'function') {
                            window.openPhoto(photoId, albumId);
                        }
                    }, 300);
                });
            } else {
                navigateToFolder(window.INITIAL_FOLDER_ID, 'replace');
            }
        } else {
            // Retry after short delay
            setTimeout(() => {
                if (document.getElementById('gallery')) {
                    if (photoId) {
                        navigateToFolder(window.INITIAL_FOLDER_ID, 'replace').then(() => {
                            setTimeout(() => window.openPhoto?.(photoId, albumId), 300);
                        });
                    } else {
                        navigateToFolder(window.INITIAL_FOLDER_ID, 'replace');
                    }
                }
            }, 100);
        }
    }

    // Deep link to the in-gallery tags view: /?view=tags[&tag=<name>]
    if (urlParams.get('view') === 'tags' && document.getElementById('tags-view') && typeof window.showTagsView === 'function') {
        const tagName = urlParams.get('tag');
        window.showTagsView('replace');
        if (tagName && typeof window.navigateToTagByName === 'function') {
            window.navigateToTagByName(decodeURIComponent(tagName));
        }
    }

});

