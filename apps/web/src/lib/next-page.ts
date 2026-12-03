/** The page after the last one loaded, or undefined once the last page is on screen ("Mostrar mais" hides). */
export function nextPage(last: { page: number; totalPages: number }): number | undefined {
  if (last.page < last.totalPages) {
    return last.page + 1;
  }
  return undefined;
}
