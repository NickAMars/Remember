import React from 'react';

/**
 * Parses simple formatting syntax in text and returns React elements.
 *
 * Supported syntax:
 *   **text**       → bold
 *   - text         → bullet point (filled circle)
 *   > text         → starts/continues an indented block
 *   > - text       → bullet point inside an indented block
 *   \t or 4 spaces → indented line (also starts/continues a block)
 *   Newlines preserved via <br/>
 *
 * Indented blocks: consecutive lines starting with > (or tab/4-spaces)
 * are grouped together. The block ends when a line without a leading
 * indent marker appears.
 */

function parseInline(content, lineIndex) {
  const parts = [];
  const boldRegex = /\*\*(.+?)\*\*/g;
  let lastIndex = 0;
  let match;

  while ((match = boldRegex.exec(content)) !== null) {
    if (match.index > lastIndex) {
      parts.push(content.slice(lastIndex, match.index));
    }
    parts.push(<strong key={`b-${lineIndex}-${match.index}`}>{match[1]}</strong>);
    lastIndex = boldRegex.lastIndex;
  }
  if (lastIndex < content.length) {
    parts.push(content.slice(lastIndex));
  }

  return parts.length > 0 ? parts : content;
}

/**
 * Classify each line as: indent, bullet, indent-bullet, or plain.
 * Strip the prefix markers and return the cleaned content.
 */
function classifyLine(raw) {
  let content = raw;

  // Check for indent marker (> or tab/4-spaces)
  let indented = false;
  if (/^>\s?/.test(content)) {
    indented = true;
    content = content.replace(/^>\s?/, '');
  } else if (/^(\t| {4,})/.test(content)) {
    indented = true;
    content = content.replace(/^(\t| {4,})/, '');
  }

  // Check for bullet after stripping indent
  let bullet = false;
  if (/^-\s/.test(content)) {
    bullet = true;
    content = content.replace(/^-\s/, '');
  }

  let type = 'plain';
  if (indented && bullet) type = 'indent-bullet';
  else if (indented) type = 'indent';
  else if (bullet) type = 'bullet';

  return { type, content };
}

/** Render a list of parsed items (plain text and bullets) inside a block. */
function renderBlockChildren(items) {
  const elements = [];
  let bulletGroup = [];

  const flushBullets = () => {
    if (bulletGroup.length === 0) return;
    elements.push(
      <ul key={`ul-${bulletGroup[0].key}`} style={{ margin: '0.3em 0', paddingLeft: '1.5em', listStyleType: 'disc' }}>
        {bulletGroup.map(b => <li key={b.key}>{b.content}</li>)}
      </ul>
    );
    bulletGroup = [];
  };

  items.forEach((item) => {
    if (item.bullet) {
      bulletGroup.push(item);
    } else {
      flushBullets();
      if (elements.length > 0) elements.push(<br key={`br-${item.key}`} />);
      elements.push(<React.Fragment key={item.key}>{item.content}</React.Fragment>);
    }
  });

  flushBullets();
  return elements;
}

export default function formatText(text) {
  if (!text) return text;

  const lines = text.split('\n');
  const elements = [];

  // Accumulate indent-block children here
  let indentBlock = []; // { bullet: bool, content, key }

  const flushIndentBlock = () => {
    if (indentBlock.length === 0) return;
    elements.push(
      <div key={`indent-${indentBlock[0].key}`} style={{ paddingLeft: '1.5em', borderLeft: '2px solid var(--color-border, #ccc)', marginTop: '0.3em', marginBottom: '0.3em', paddingTop: '0.2em', paddingBottom: '0.2em' }}>
        {renderBlockChildren(indentBlock)}
      </div>
    );
    indentBlock = [];
  };

  // Accumulate top-level bullets here
  let bulletGroup = [];

  const flushBullets = () => {
    if (bulletGroup.length === 0) return;
    elements.push(
      <ul key={`ul-${bulletGroup[0].key}`} style={{ margin: '0.3em 0', paddingLeft: '1.5em', listStyleType: 'disc' }}>
        {bulletGroup.map(b => <li key={b.key}>{b.content}</li>)}
      </ul>
    );
    bulletGroup = [];
  };

  lines.forEach((line, i) => {
    const { type, content } = classifyLine(line);
    const inlineContent = parseInline(content, i);
    const key = `line-${i}`;

    if (type === 'indent' || type === 'indent-bullet') {
      // We're entering or continuing an indent block — flush top-level bullets first
      flushBullets();
      indentBlock.push({ bullet: type === 'indent-bullet', content: inlineContent, key });
    } else if (type === 'bullet') {
      // Top-level bullet — flush indent block first
      flushIndentBlock();
      bulletGroup.push({ content: inlineContent, key });
    } else {
      // Plain line — flush everything
      flushIndentBlock();
      flushBullets();
      if (elements.length > 0) elements.push(<br key={`br-${i}`} />);
      elements.push(<React.Fragment key={key}>{inlineContent}</React.Fragment>);
    }
  });

  flushIndentBlock();
  flushBullets();

  return elements;
}
