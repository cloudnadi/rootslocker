export interface FaqItem {
  g: string;
  q: string;
  a: string;
}

/** URL fragment for a question: "Can you ship food?" → "can-you-ship-food". Stable, so shared links keep working. */
export function faqSlug(question: string): string {
  return question
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
}

/** Items whose question or answer contains every word typed (case-insensitive). An empty query keeps everything. */
export function filterFaq<T extends { q: string; a: string }>(items: T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  return items.filter((i) => {
    const text = `${i.q} ${i.a}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}
