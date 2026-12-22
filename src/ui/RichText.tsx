import { Fragment, memo, useMemo } from 'react';
import katex from 'katex';
import { splitRich } from './richParts';

export function texToHtml(latex: string, display = false): { html: string; error: string | null } {
  try {
    return { html: katex.renderToString(latex, { displayMode: display, throwOnError: true, strict: false, trust: false, output: 'html' }), error: null };
  } catch (error) {
    return { html: '', error: error instanceof Error ? error.message.replace(/^KaTeX parse error:\s*/, '') : 'This formula could not be read.' };
  }
}

export const RichText = memo(function RichText({ text }: { text: string }) {
  const parts = useMemo(() => splitRich(text), [text]);
  return parts.map((p, i) => {
    if (p.kind === 'text') return <Fragment key={i}>{p.text}</Fragment>;
    const { html, error } = texToHtml(p.latex, p.display);
    return error ? <code key={i}>{p.latex}</code> : <span key={i} dangerouslySetInnerHTML={{ __html: html }} />;
  });
});
