// Run with: npx tsx --test tests/formatText.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import formatTextModule from '../src/utils/formatText.jsx';
const formatText = formatTextModule.default || formatTextModule;

/** Flatten React element tree to plain text. */
function toText(node) {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(toText).join('');
  if (node.props) return toText(node.props.children);
  return '';
}

/** Collect all element types used in tree (e.g. 'strong', 'ul', 'li', 'div'). */
function collectTypes(node) {
  const types = new Set();
  if (node == null || typeof node === 'string' || typeof node === 'number') return types;
  if (Array.isArray(node)) { node.forEach(n => collectTypes(n).forEach(t => types.add(t))); return types; }
  if (node.type) types.add(node.type);
  if (node.props && node.props.children) collectTypes(node.props.children).forEach(t => types.add(t));
  return types;
}

/** Walk tree and count elements matching a predicate. */
function countNodes(node, predicate) {
  let count = 0;
  (function walk(n) {
    if (n == null || typeof n === 'string') return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (predicate(n)) count++;
    if (n.props && n.props.children) walk(n.props.children);
  })(node);
  return count;
}

const isIndentDiv = (n) => n.type === 'div' && n.props && n.props.style && n.props.style.paddingLeft;

// --- Null / empty ---

test('formatText returns null/undefined as-is', () => {
  assert.equal(formatText(null), null);
  assert.equal(formatText(undefined), undefined);
  assert.equal(formatText(''), '');
});

// --- Plain text ---

test('formatText renders plain text without markup', () => {
  const result = formatText('Hello world');
  assert.equal(toText(result), 'Hello world');
});

// --- Bold ---

test('formatText renders **bold** as <strong>', () => {
  const result = formatText('This is **bold** text');
  const types = collectTypes(result);
  assert.ok(types.has('strong'), 'should contain a <strong> element');
  assert.equal(toText(result), 'This is bold text');
});

test('formatText renders multiple bold segments', () => {
  const result = formatText('**one** and **two**');
  assert.equal(toText(result), 'one and two');
  assert.equal(countNodes(result, n => n.type === 'strong'), 2);
});

// --- Top-level bullet points ---

test('formatText renders top-level bullet points as <ul>/<li>', () => {
  const result = formatText('- First\n- Second\n- Third');
  const types = collectTypes(result);
  assert.ok(types.has('ul'), 'should contain a <ul> element');
  assert.ok(types.has('li'), 'should contain <li> elements');
  assert.ok(toText(result).includes('First'));
  assert.ok(toText(result).includes('Third'));
});

test('formatText supports bold inside bullet points', () => {
  const result = formatText('- **Important** item');
  const types = collectTypes(result);
  assert.ok(types.has('ul'));
  assert.ok(types.has('strong'));
  assert.equal(toText(result), 'Important item');
});

// --- Indented blocks ---

test('formatText renders indented block with > prefix', () => {
  const result = formatText('Normal\n> Indented line\nBack to normal');
  const text = toText(result);
  assert.ok(text.includes('Normal'));
  assert.ok(text.includes('Indented line'));
  assert.ok(text.includes('Back to normal'));
  assert.equal(countNodes(result, isIndentDiv), 1);
});

test('formatText groups consecutive > lines into one block', () => {
  const result = formatText('> Line one\n> Line two\n> Line three');
  assert.equal(countNodes(result, isIndentDiv), 1, 'consecutive > lines should form one block');
});

test('formatText ends indent block when line has no > prefix', () => {
  const result = formatText('> Indent\nNormal\n> Another indent');
  assert.equal(countNodes(result, isIndentDiv), 2, 'separate > groups should form separate blocks');
});

test('formatText supports tab-indented lines', () => {
  const result = formatText('\tIndented with tab');
  assert.equal(countNodes(result, isIndentDiv), 1, 'tab should produce indented block');
});

test('formatText supports 4-space-indented lines', () => {
  const result = formatText('    Indented with spaces');
  assert.equal(countNodes(result, isIndentDiv), 1, '4 spaces should produce indented block');
});

// --- Bullets inside indent blocks ---

test('formatText renders bullet points inside indented block', () => {
  const result = formatText('> - Bullet in indent\n> - Second bullet');
  const types = collectTypes(result);
  assert.ok(types.has('ul'), 'should have <ul> inside indent block');
  assert.ok(types.has('li'), 'should have <li> inside indent block');
  // The ul should be nested inside the indented div
  let ulInsideIndent = false;
  (function walk(n, insideIndent) {
    if (n == null || typeof n === 'string') return;
    if (Array.isArray(n)) { n.forEach(c => walk(c, insideIndent)); return; }
    if (n.type === 'ul' && insideIndent) ulInsideIndent = true;
    if (n.props && n.props.children) walk(n.props.children, insideIndent || isIndentDiv(n));
  })(result, false);
  assert.ok(ulInsideIndent, 'bullets should be nested inside the indent block');
});

test('formatText renders mixed text and bullets inside indent block', () => {
  const result = formatText('> Header text\n> - Point A\n> - Point B\n> Footer text');
  const text = toText(result);
  assert.ok(text.includes('Header text'));
  assert.ok(text.includes('Point A'));
  assert.ok(text.includes('Point B'));
  assert.ok(text.includes('Footer text'));
  assert.equal(countNodes(result, isIndentDiv), 1, 'all in one indent block');
});

// --- Mixed content ---

test('formatText handles mixed content: text, indent with bullets, text', () => {
  const input = 'Intro\n> **Key point**\n> - Detail one\n> - Detail two\nConclusion';
  const result = formatText(input);
  const text = toText(result);
  assert.ok(text.includes('Intro'));
  assert.ok(text.includes('Key point'));
  assert.ok(text.includes('Detail one'));
  assert.ok(text.includes('Detail two'));
  assert.ok(text.includes('Conclusion'));
  const types = collectTypes(result);
  assert.ok(types.has('strong'), 'bold inside indent');
  assert.ok(types.has('ul'), 'bullets inside indent');
});

test('formatText handles bullets then indent then bullets', () => {
  const input = '- Top bullet\n> Indented\n> - Nested bullet\n- Back to top bullet';
  const result = formatText(input);
  const text = toText(result);
  assert.ok(text.includes('Top bullet'));
  assert.ok(text.includes('Indented'));
  assert.ok(text.includes('Nested bullet'));
  assert.ok(text.includes('Back to top bullet'));
  // Should have 2 top-level <ul>s (one before indent, one after) and 1 inside indent
  assert.equal(countNodes(result, isIndentDiv), 1);
});
