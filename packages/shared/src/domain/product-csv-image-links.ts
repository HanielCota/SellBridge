import { cellProblemReason, PAGE_LINK_PROBLEM } from "./product-csv-problems.ts";

/**
 * Sites whose share links open a page around the photo, not the photo itself: the marketplaces
 * cannot download them and the product went on sale without a picture.
 */
const PAGE_HOSTS: readonly string[] = [
  "docs.google.com",
  "photos.google.com",
  "photos.app.goo.gl",
  "instagram.com",
  "facebook.com",
  "fb.com",
  "tiktok.com",
  "pinterest.com",
  "pin.it",
  "youtube.com",
  "youtu.be",
  "wa.me",
];

// Drive's "/uc" and "/thumbnail" links are the file itself; "/file/d/…/view" is its page.
const DRIVE_PAGE_PATH = /^\/(?!uc\b|thumbnail\b)/;
// Dropbox's default share link ("?dl=0") opens a preview; "?dl=1" or "?raw=1" is the file.
const DROPBOX_PAGE_QUERY = /^(?!.*[?&](?:dl|raw)=1\b)/;

function isOnHost(hostname: string, host: string): boolean {
  return hostname === host || hostname.endsWith(`.${host}`);
}

function isPageUrl(url: URL): boolean {
  if (PAGE_HOSTS.some((host) => isOnHost(url.hostname, host))) {
    return true;
  }
  if (isOnHost(url.hostname, "drive.google.com")) {
    return DRIVE_PAGE_PATH.test(url.pathname);
  }
  if (isOnHost(url.hostname, "dropbox.com")) {
    return DROPBOX_PAGE_QUERY.test(url.search);
  }
  return false;
}

function isPageLink(link: string): boolean {
  return URL.canParse(link) && isPageUrl(new URL(link));
}

/** One reason when any photo link opens a page instead of the image; none otherwise. */
export function pageLinkReasons(imageUrls: readonly string[]): string[] {
  if (imageUrls.some(isPageLink)) {
    return [
      cellProblemReason(
        "Imagens",
        PAGE_LINK_PROBLEM,
        "Abra a foto, clique nela com o botão direito, escolha Copiar endereço da imagem e cole esse link; links de página do Google Drive, Instagram ou Dropbox não servem",
      ),
    ];
  }
  return [];
}
