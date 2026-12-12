// Remove Dreamy's encoded client metadata from export clones only.
// Match the decoded schema, rather than deleting arbitrary long strings.
function isDreamyMetadataToken(candidate) {
    try {
        let token = candidate.replace(/[\u200b-\u200d\ufeff]/g, '').replace(/-/g, '+').replace(/_/g, '/');
        token += '='.repeat((4 - token.length % 4) % 4);
        let data = JSON.parse(atob(token));
        return data !== null && typeof data === 'object' && !Array.isArray(data) &&
            Object.keys(data).length === 3 &&
            typeof data.u === 'string' && data.u.length > 0 &&
            Number.isSafeInteger(data.t) && data.t > 0 &&
            typeof data.a === 'string' && data.a.startsWith('Mozilla/');
    } catch (_) {
        return false;
    }
}

function removeDreamyMetadataTokens(root) {
    if (location.hostname !== 'dreamy-translations.com') return 0;
    let walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let count = 0;
    let clean = node => {
        node.nodeValue = node.nodeValue.replace(/[A-Za-z0-9+/_\-\u200b-\u200d\ufeff]{40,}={0,2}/g, candidate => {
            if (!isDreamyMetadataToken(candidate)) return candidate;
            count++;
            return '';
        });
    };
    if (root.nodeType === Node.TEXT_NODE) clean(root);
    let node;
    while ((node = walker.nextNode())) clean(node);
    return count;
}
