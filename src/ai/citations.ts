import type { PageRect } from '../model/types';
import { findInPage, rangeQuads, type PaperText } from '../pdf/text';

export type CitationState =
  /** The quoted words are on that page. */
  | 'verified'
  /** A page reference with no quote to check. */
  | 'page'
  /** The quoted words are in the paper, but on another page. */
  | 'moved'
  /** The quoted words are not in the paper's text. */
  | 'missing'
  /** The paper has no such page. */
  | 'invalid';

export interface Citation { page: number; lastPage: number; quote: string; state: CitationState; quads: PageRect[] }

const PATTERN = /\[\s*pp?\.?\s*(\d{1,4})(?:\s*(?:[-–—,]|and)\s*(?:pp?\.?\s*)?(\d{1,4}))?(?:\s*[:,]\s*["“”]([\s\S]{2,600}?)["“”])?\s*\]/g;

/**
 * Swaps the assistant's page references for links and checks each one against the paper.
 * A quote that can't be found is shown as such instead of being taken on trust.
 */
export function linkCitations(answer: string, paper: PaperText | null, pageCount: number): { markdown: string; citations: Citation[] } {
  const citations: Citation[] = [];
  const markdown = answer.replace(PATTERN, (_all, first: string, second: string | undefined, quoted: string | undefined) => {
    const citation = check(Number(first), second ? Number(second) : Number(first), quoted?.replace(/\s+/g, ' ').trim() ?? '', paper, pageCount);
    citations.push(citation);
    const pages = citation.lastPage !== citation.page ? `pp. ${citation.page}–${citation.lastPage}` : `p. ${citation.page}`;
    return `[${pages}](#cite-${citations.length - 1})`;
  });
  return { markdown, citations };
}

function check(page: number, lastPage: number, quote: string, paper: PaperText | null, pageCount: number): Citation {
  const base = { page, lastPage: Math.max(page, lastPage), quote, quads: [] as PageRect[] };
  if (page < 1 || page > pageCount) return { ...base, state: 'invalid' };
  if (!quote || !paper) return { ...base, state: 'page' };
  // An ellipsis joins two real fragments; every one has to be there.
  const parts = quote.split(/\s*(?:\.\.\.|…)\s*/).map((p) => p.replace(/^[.,;:]+|[.,;:]+$/g, '').trim()).filter((p) => p.length > 1);
  const onPage = (n: number) => {
    const text = paper.pages[n - 1];
    if (!text || !parts.length) return null;
    const hits = parts.map((p) => findInPage(text, p, 1)[0]);
    return hits.every((h) => h !== undefined) ? hits.flatMap((h) => rangeQuads(paper, h!)) : null;
  };
  for (let n = page; n <= base.lastPage; n++) {
    const quads = onPage(n);
    if (quads) return { ...base, state: 'verified', quads };
  }
  for (let n = 1; n <= pageCount; n++) {
    const quads = onPage(n);
    if (quads) return { ...base, page: n, lastPage: n, state: 'moved', quads };
  }
  return { ...base, state: 'missing' };
}
