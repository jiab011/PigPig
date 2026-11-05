import type { ReactNode } from 'react';

function inlineText(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, index) => part.startsWith('**') ? <strong key={index}>{part.slice(2, -2)}</strong> : part.startsWith('`') ? <code key={index}>{part.slice(1, -1)}</code> : part);
}

// Render text and fenced code without interpreting model output as HTML.
export function AnswerContent({ text }: { text: string }) {
  return <div className="formatted-answer">{text.split(/(```[\s\S]*?```)/g).map((block, index) => {
    if (block.startsWith('```')) {
      const code = block.slice(3, -3).replace(/^[^\n]*\n/, '');
      return <pre key={index}><code>{code}</code></pre>;
    }
    return <div key={index}>{block.split('\n').map((line, lineIndex) => /^#{1,3}\s/.test(line) ? <h3 key={lineIndex}>{inlineText(line.replace(/^#{1,3}\s+/, ''))}</h3> : line.trim() ? <p key={lineIndex}>{inlineText(line)}</p> : <div className="answer-paragraph-gap" key={lineIndex} />)}</div>;
  })}</div>;
}
