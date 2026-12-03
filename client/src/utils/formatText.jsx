import React from 'react';

/**
 * Parses simple formatting syntax in text and returns React elements.
 *
 * Supported syntax:
 *   **text**   → bold
 *   > text     → indented block (line must start with >)
 *   \t or 4 spaces at start → indented line
 *   Newlines are preserved via <br/>
 */
export default function formatText(text) {
  if (!text) return text;

  const lines = text.split('\n');
  const elements = [];

  lines.forEach((line, i) => {
    if (i > 0) elements.push(<br key={`br-${i}`} />);

    let indent = false;
    let content = line;

    // Lines starting with > get indented
    if (/^>\s?/.test(content)) {
      indent = true;
      content = content.replace(/^>\s?/, '');
    }
    // Lines starting with tab or 4+ spaces get indented
    else if (/^(\t| {4,})/.test(content)) {
      indent = true;
      content = content.replace(/^(\t| {4,})/, '');
    }

    // Parse **bold** within the line
    const parts = [];
    const boldRegex = /\*\*(.+?)\*\*/g;
    let lastIndex = 0;
    let match;

    while ((match = boldRegex.exec(content)) !== null) {
      if (match.index > lastIndex) {
        parts.push(content.slice(lastIndex, match.index));
      }
      parts.push(<strong key={`b-${i}-${match.index}`}>{match[1]}</strong>);
      lastIndex = boldRegex.lastIndex;
    }
    if (lastIndex < content.length) {
      parts.push(content.slice(lastIndex));
    }

    const lineContent = parts.length > 0 ? parts : content;

    if (indent) {
      elements.push(
        <span key={`line-${i}`} style={{ display: 'inline-block', paddingLeft: '1.5em' }}>
          {lineContent}
        </span>
      );
    } else {
      elements.push(<React.Fragment key={`line-${i}`}>{lineContent}</React.Fragment>);
    }
  });

  return elements;
}
