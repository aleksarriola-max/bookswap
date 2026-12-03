// Listing visuals. Seller photos always come first, then catalog artwork, then a designed
// fallback (rendered by <BookCover>). Pure module: no imports, so Node tests can load it.

const STORAGE_MARK = '/storage/v1/object/public/book-covers/';
const CATALOG_HOSTS = ['covers.openlibrary.org', 'books.google.com', 'books.googleusercontent.com'];

export const isSellerUpload = url => typeof url === 'string' && (url.includes(STORAGE_MARK) || url.startsWith('data:image/'));
export const isCatalogArt = url => {
  if (typeof url !== 'string') return false;
  try { return CATALOG_HOSTS.includes(new URL(url).hostname); } catch { return false; }
};

// Newer listings store `sellerPhotos` and `catalogCoverUrl` separately. Older listings only
// have `imageDataUrl` (lead image: seller photo OR catalog art) and `photoUrls` (extra
// seller photos), so the kind of the lead image is inferred.
export function listingImages(book) {
  if (!book) return { seller: [], catalog: null, items: [], lead: null };
  let seller;
  let catalog = book.catalogCoverUrl || null;
  if (Array.isArray(book.sellerPhotos)) {
    seller = book.sellerPhotos.filter(src => typeof src === 'string' && src);
  } else {
    const lead = typeof book.imageDataUrl === 'string' && book.imageDataUrl ? book.imageDataUrl : null;
    const extra = (Array.isArray(book.photoUrls) ? book.photoUrls : []).filter(src => typeof src === 'string' && src);
    const leadIsSeller = lead && (isSellerUpload(lead) || (extra.length > 0 && !isCatalogArt(lead)));
    seller = [...(leadIsSeller ? [lead] : []), ...extra];
    if (!catalog && lead && !leadIsSeller) catalog = lead;
  }
  seller = [...new Set(seller)];
  if (catalog && seller.includes(catalog)) catalog = null;
  const items = [...seller.map(src => ({ src, kind: 'seller' })), ...(catalog ? [{ src: catalog, kind: 'catalog' }] : [])];
  return { seller, catalog, items, lead: items[0] || null };
}

// Small cover image for lists. Open Library serves -S/-M/-L sizes from the same id.
export const coverSize = (src, size = 'M') => typeof src === 'string' && src.includes('covers.openlibrary.org')
  ? src.replace(/-[SML]\.jpg/, `-${size}.jpg`) : src;

const PALETTES = [
  ['#264C3B', '#FBF8F2'], ['#1E2431', '#F4EEE3'], ['#8A3F26', '#FBF8F2'], ['#4B453C', '#F4EEE3'],
  ['#2F4A6B', '#FBF8F2'], ['#6B3A4A', '#FBF8F2'], ['#3F5D3A', '#F4EEE3'], ['#7A5A2B', '#FBF8F2'],
];
export function palette(title = '') {
  let hash = 0;
  for (let i = 0; i < title.length; i++) hash = (hash * 31 + title.charCodeAt(i)) | 0;
  const [bg, ink] = PALETTES[Math.abs(hash) % PALETTES.length];
  return { bg, ink };
}
