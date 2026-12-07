// The jump menu's list for a C# plugin source: the types, functions (methods, constructors, operators), properties and
// variables (fields, constants, events) it declares, and its TODO / FIXME / MARK comments and #region lines, in source
// order. It reads only the shape of the source text (braces, parentheses, keywords) — no Roslyn, so it works before
// the compiler Worker is ready — and nothing about puzzles or cells. Locals inside method bodies are not listed.

export interface OutlineItem {
  label: string;
  /** What the item is (クラス, 関数, 変数, TODO …), shown small at the right of the list. */
  kind: string;
  /** Draws a separator above the item (// MARK: - label). */
  separator?: boolean;
  /** A separator only (// MARK: -): not an item that can be chosen. */
  separatorOnly?: boolean;
  /** Indent level: members of a type are one level below it. */
  depth: number;
  /** Where the jump goes (the declaration's start) and where the item ends; offsets into the source. */
  from: number;
  to: number;
}

type TokenType = 'ident' | 'punct' | 'literal' | 'comment' | 'region';
interface Token { type: TokenType; text: string; from: number; to: number }

const TYPE_KINDS: Record<string, string> = { class: 'クラス', struct: '構造体', interface: 'インターフェイス', record: 'レコード', enum: '列挙型' };
const PUNCT2 = new Set(['=>', '==', '!=', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '??', '&&', '||', '++', '--', '->', '::']);
const isIdentStart = (c: string) => /[\p{L}_@]/u.test(c);
const isIdentPart = (c: string) => /[\p{L}\p{N}_]/u.test(c);

/** Skips a string literal starting at `i` (at its prefix: $, @ or the quote) and returns the index after it. */
function skipString(source: string, i: number): number {
  let dollars = 0, verbatim = false;
  while (source[i] === '$' || source[i] === '@') {
    if (source[i] === '$') dollars++; else verbatim = true;
    i++;
  }
  // Raw string: three or more quotes, ended by the same number of quotes.
  let quotes = 0;
  while (source[i + quotes] === '"') quotes++;
  if (quotes >= 3) {
    const end = source.indexOf('"'.repeat(quotes), i + quotes);
    return end < 0 ? source.length : end + quotes;
  }
  i++; // the opening quote
  while (i < source.length) {
    const c = source[i];
    if (!verbatim && c === '\\') { i += 2; continue; }
    if (!verbatim && c === '\n') return i; // an unclosed string ends at the line's end
    if (c === '"') {
      if (verbatim && source[i + 1] === '"') { i += 2; continue; }
      return i + 1;
    }
    if (dollars && c === '{') {
      if (source[i + 1] === '{') { i += 2; continue; }
      i = skipBalanced(source, i + 1);
      continue;
    }
    i++;
  }
  return i;
}

/** Skips an interpolation hole's expression (after its `{`) up to and past the matching `}`. */
function skipBalanced(source: string, i: number): number {
  let depth = 1;
  while (i < source.length && depth > 0) {
    const c = source[i];
    if (c === '"' || ((c === '$' || c === '@') && /^[$@]*"/.test(source.slice(i, i + 4)))) { i = skipString(source, i); continue; }
    if (c === "'") { i = skipChar(source, i); continue; }
    if (c === '{') depth++;
    else if (c === '}') depth--;
    i++;
  }
  return i;
}

function skipChar(source: string, i: number): number {
  i++;
  while (i < source.length && source[i] !== "'" && source[i] !== '\n') i += source[i] === '\\' ? 2 : 1;
  return Math.min(i + 1, source.length);
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let lineStart = true; // only whitespace since the line began (for # directives)
  while (i < source.length) {
    const c = source[i];
    if (c === '\n') { lineStart = true; i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    const from = i;
    if (c === '#' && lineStart) {
      const end = source.indexOf('\n', i);
      const line = source.slice(i, end < 0 ? source.length : end);
      i = end < 0 ? source.length : end;
      const region = /^#\s*region\b\s*(.*)$/.exec(line.trimEnd());
      if (region) tokens.push({ type: 'region', text: region[1], from, to: i });
      continue;
    }
    lineStart = false;
    if (c === '/' && source[i + 1] === '/') {
      const end = source.indexOf('\n', i);
      i = end < 0 ? source.length : end;
      tokens.push({ type: 'comment', text: source.slice(from, i), from, to: i });
      continue;
    }
    if (c === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end < 0 ? source.length : end + 2;
      tokens.push({ type: 'comment', text: source.slice(from, i), from, to: i });
      continue;
    }
    if (c === '"' || ((c === '$' || c === '@') && /^[$@]*"/.test(source.slice(i, i + 4)))) {
      i = skipString(source, i);
      tokens.push({ type: 'literal', text: '""', from, to: i });
      continue;
    }
    if (c === "'") {
      i = skipChar(source, i);
      tokens.push({ type: 'literal', text: "''", from, to: i });
      continue;
    }
    if (isIdentStart(c)) {
      i++;
      while (i < source.length && isIdentPart(source[i])) i++;
      tokens.push({ type: 'ident', text: source.slice(from, i).replace(/^@/, ''), from, to: i });
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(source[i + 1] ?? ''))) {
      i++;
      while (i < source.length && /[\w.]/.test(source[i])) i++;
      tokens.push({ type: 'literal', text: '0', from, to: i });
      continue;
    }
    const two = source.slice(i, i + 2);
    const text = PUNCT2.has(two) ? two : c;
    i += text.length;
    tokens.push({ type: 'punct', text, from, to: i });
  }
  return tokens;
}

/**
 * Where the identifier `name` is written as code (not in comments, string or character literals), as offsets. A
 * verbatim identifier (@name) is found too; the range then leaves out the @. Used to rename a plugin's class.
 */
export function identifierRanges(source: string, name: string): { from: number; to: number }[] {
  return tokenize(source).filter(t => t.type === 'ident' && t.text === name).map(t => ({ from: t.to - name.length, to: t.to }));
}

// // TODO: text, /* FIXME(name): text */, // MARK: - section (upper-case keywords only), as the C/C++ Playground reads them.
const TAGGED_COMMENT = /^(?:\/\/+|\/\*+)\s*(TODO|FIXME|MARK)\b(?:\([^)]*\))?\s*:?\s*(.*)$/;

/** A MARK comment: "label" is an item, "- label" an item under a separator, "-" alone a separator only. */
function markItem(text: string, depth: number, from: number, to: number): OutlineItem {
  const separator = /^-(\s|$)/.test(text.trim());
  const label = (separator ? text.trim().replace(/^-\s*/, '') : text).trim();
  if (separator && !label) return { label: '', kind: 'MARK', separatorOnly: true, depth, from, to };
  return { label: label || 'MARK', kind: 'MARK', separator, depth, from, to };
}

function commentItem(token: Token, source: string, depth: number): OutlineItem | null {
  // A block comment is read on its first line only.
  const lineEnd = source.indexOf('\n', token.from);
  const firstLine = source.slice(token.from, lineEnd < 0 || lineEnd > token.to ? token.to : lineEnd);
  const match = TAGGED_COMMENT.exec(firstLine.replace(/\s*\*\/\s*$/, '').trim());
  if (!match) return null;
  const [, keyword, rest] = match;
  if (keyword === 'MARK') return markItem(rest, depth, token.from, token.to);
  return { label: rest.trim() || keyword, kind: keyword, depth, from: token.from, to: token.to };
}

type Scope =
  | { kind: 'namespace' }
  | { kind: 'type'; name: string; item: OutlineItem }
  /** A method or accessor body, an enum's members, or any other block whose inside is not listed. */
  | { kind: 'block'; item?: OutlineItem };

const OPEN = new Set(['(', '[']);
const CLOSE = new Set([')', ']']);

/** The header's tokens without the attributes ([…]) before the declaration. */
function stripAttributes(header: Token[]): Token[] {
  let i = 0;
  while (header[i]?.text === '[') {
    let depth = 0;
    for (; i < header.length; i++) {
      if (OPEN.has(header[i].text)) depth++;
      else if (CLOSE.has(header[i].text) && --depth === 0) { i++; break; }
    }
  }
  return header.slice(i);
}

/** The index of the first top-level token (outside parentheses and brackets) that is one of `texts`, or -1. */
function firstTopLevel(tokens: Token[], texts: string[]): number {
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i].text;
    if (depth === 0 && texts.includes(t)) return i;
    if (OPEN.has(t)) depth++;
    else if (CLOSE.has(t)) depth--;
  }
  return -1;
}

/** Steps back over a generic argument list (`<…>`) that ends at `end`; returns the index before it. */
function skipGenericBack(tokens: Token[], end: number): number {
  if (tokens[end]?.text !== '>') return end;
  let depth = 0;
  for (let i = end; i >= 0; i--) {
    if (tokens[i].text === '>') depth++;
    else if (tokens[i].text === '<' && --depth === 0) return i - 1;
  }
  return end;
}

/** Steps over a generic parameter list (`<…>`) that starts at `open`; returns the index of its `>`. */
function skipGenericForward(tokens: Token[], open: number): number {
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    if (tokens[i].text === '<') depth++;
    else if (tokens[i].text === '>' && --depth === 0) return i;
  }
  return open - 1;
}

/** The first index of the (possibly qualified, generic) name ending at `end`: IFoo.Bar, Run<T>. -1 if none. */
function nameStart(tokens: Token[], end: number): number {
  let i = skipGenericBack(tokens, end);
  if (tokens[i]?.type !== 'ident') return -1;
  while (tokens[i - 1]?.text === '.' && tokens[i - 2]?.type === 'ident') i -= 2;
  return i;
}

const squeeze = (source: string, from: number, to: number) => source.slice(from, to).replace(/\s+/g, ' ').trim();

/**
 * The names a field, constant or event declaration declares: `int a = 1, b;` declares a and b. Each name is the
 * identifier before a top-level `=`, `,` or the end; commas inside generic arguments (Dictionary<int, int>) and inside
 * an initializer's brackets do not separate names.
 */
function variables(tokens: Token[], prefix: string, kind: string, depth: number, end: number): OutlineItem[] {
  const items: OutlineItem[] = [];
  let angle = 0, nest = 0, initializer = false;
  const add = (i: number) => {
    const name = tokens[i];
    // A name needs a type before it.
    if (i > 0 && name?.type === 'ident') items.push({ label: `${prefix}${name.text}`, kind, depth, from: items.length ? name.from : tokens[0].from, to: end });
  };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i].text;
    if ('([{'.includes(t)) nest++;
    else if (')]}'.includes(t)) nest--;
    else if (!initializer && t === '<') angle++;
    else if (!initializer && t === '>') angle--;
    else if (nest === 0 && angle <= 0 && t === '=') {
      if (!initializer) add(i - 1);
      initializer = true;
    } else if (nest === 0 && angle <= 0 && t === ',') {
      if (!initializer) add(i - 1);
      initializer = false;
    }
  }
  if (!initializer) add(tokens.length - 1);
  return items;
}

/** What a declaration's `{` opens, and the items it declares. */
interface Declaration { items: OutlineItem[]; opens: Scope }

/**
 * Reads one declaration header: the tokens before its `{`, `=>` or `;` (for `;`, with any initializer). `end` is where
 * the declaration ends as far as is known now; items with a body get their real end when the body closes.
 */
function declare(source: string, header: Token[], scopes: Scope[], ending: '{' | '=>' | ';', end: number): Declaration {
  const block: Scope = { kind: 'block' };
  const tokens = stripAttributes(header);
  if (!tokens.length) return { items: [], opens: block };
  const first = tokens[0].text;
  if (first === 'using' || first === 'extern' || first === 'global') return { items: [], opens: block };
  if (first === 'namespace') return { items: [], opens: { kind: 'namespace' } };
  const types = scopes.filter((s): s is Extract<Scope, { kind: 'type' }> => s.kind === 'type');
  const prefix = types.map(t => `${t.name}.`).join('');
  const depth = types.length;
  const from = tokens[0].from;
  const stop = firstTopLevel(tokens, ['(', '=']);
  const until = stop < 0 ? tokens.length : stop;
  const keyword = (text: string) => tokens.slice(0, until).findIndex(t => t.type === 'ident' && t.text === text);
  const one = (label: string, kind: string): Declaration => {
    const item: OutlineItem = { label: `${prefix}${label}`, kind, depth, from, to: end };
    return { items: [item], opens: { kind: 'block', item } };
  };

  // Types: class / struct / interface / record [class|struct] / enum, then the name.
  for (let i = 0; i < until; i++) {
    const kind = TYPE_KINDS[tokens[i].text];
    if (!kind || tokens[i].type !== 'ident') continue;
    let n = i + 1;
    if (tokens[i].text === 'record' && (tokens[n]?.text === 'class' || tokens[n]?.text === 'struct')) n++;
    const name = tokens[n];
    if (name?.type !== 'ident') continue;
    const last = tokens[n + 1]?.text === '<' ? skipGenericForward(tokens, n + 1) : n;
    const item: OutlineItem = { label: `${prefix}${squeeze(source, name.from, tokens[last].to)}`, kind, depth, from, to: end };
    return { items: [item], opens: tokens[i].text === 'enum' ? { kind: 'block', item } : { kind: 'type', name: name.text, item } };
  }
  // Statements of top-level code, and anything outside a type, are not members.
  if (!types.length) return { items: [], opens: block };

  if (keyword('delegate') >= 0 && stop >= 0 && tokens[stop].text === '(') {
    const start = nameStart(tokens, stop - 1);
    if (start >= 0) return one(squeeze(source, tokens[start].from, tokens[stop - 1].to), 'デリゲート');
  }
  if (keyword('event') >= 0) {
    const items = variables(tokens, prefix, 'イベント', depth, end);
    return { items, opens: { kind: 'block', item: items[0] } };
  }

  // Functions: the first top-level `(` before any `=`, right after a name (or after `operator`).
  if (stop >= 0 && tokens[stop].text === '(') {
    const operator = keyword('operator');
    if (operator >= 0) return one(`${squeeze(source, tokens[operator].from, tokens[stop - 1].to)}()`, '演算子');
    const start = nameStart(tokens, stop - 1);
    if (start >= 0) {
      const name = squeeze(source, tokens[start].from, tokens[stop - 1].to);
      if (tokens[start - 1]?.text === '~') return one(`~${name}()`, 'ファイナライザー');
      return one(`${name}()`, name === types[types.length - 1].name ? 'コンストラクター' : '関数');
    }
  }

  const initialized = stop >= 0 && tokens[stop].text === '=';
  if (ending !== ';' && !initialized) {
    // Indexers (this[…]) and properties (Type Name { … } or Type Name => …).
    if (tokens.some((t, i) => t.text === 'this' && tokens[i + 1]?.text === '[')) return one('this[]', 'インデクサー');
    const start = nameStart(tokens, tokens.length - 1);
    if (start > 0) return one(squeeze(source, tokens[start].from, tokens[tokens.length - 1].to), 'プロパティ');
    return { items: [], opens: block };
  }
  if (ending === ';') return { items: variables(tokens, prefix, keyword('const') >= 0 ? '定数' : '変数', depth, end), opens: block };
  return { items: [], opens: block };
}

/** The outline of a C# source, in source order. */
export function outline(source: string): OutlineItem[] {
  const items: OutlineItem[] = [];
  const scopes: Scope[] = [];
  let header: Token[] = [];
  /** Parentheses and brackets in the header, and braces inside an initializer or expression body. */
  let nest = 0;
  /** After a top-level `=` (initializer) or `=>` (expression body): braces up to the `;` belong to the expression. */
  let expression = false;
  /** The members whose expression body (=> …;) is being read: they end at the `;`. */
  let bodied: OutlineItem[] | null = null;

  const declaring = () => scopes.every(s => s.kind !== 'block');
  const commentDepth = () => scopes.filter(s => s.kind === 'type').length + (declaring() ? 0 : 1);
  const reset = () => { header = []; nest = 0; expression = false; bodied = null; };
  const close = (token: Token) => {
    const scope = scopes.pop();
    if (scope && scope.kind !== 'namespace' && scope.item) scope.item.to = token.to;
  };

  for (const token of tokenize(source)) {
    if (token.type === 'region') {
      items.push({ label: token.text.trim() || '#region', kind: '#region', depth: commentDepth(), from: token.from, to: token.to });
      continue;
    }
    if (token.type === 'comment') {
      const item = commentItem(token, source, commentDepth());
      if (item) items.push(item);
      continue;
    }
    const t = token.text;
    if (!declaring()) {
      // Inside a body: only the braces matter.
      if (t === '{') scopes.push({ kind: 'block' });
      else if (t === '}') close(token);
      continue;
    }
    if (OPEN.has(t)) nest++;
    else if (CLOSE.has(t)) nest--;
    else if (expression && t === '{') nest++;
    else if (t === '}' && nest > 0) nest--;
    else if (t === '}') {
      // Ends the enclosing type or namespace (a header left unfinished there is dropped).
      close(token);
      reset();
      continue;
    } else if (nest === 0 && t === ';') {
      if (bodied) for (const item of bodied) item.to = token.to;
      else items.push(...declare(source, header, scopes, ';', token.to).items);
      reset();
      continue;
    } else if (nest === 0 && !expression && t === '{') {
      const declaration = declare(source, header, scopes, '{', token.to);
      items.push(...declaration.items);
      scopes.push(declaration.opens);
      reset();
      continue;
    } else if (nest === 0 && !expression && t === '=>') {
      bodied = declare(source, header, scopes, '=>', token.to).items;
      items.push(...bodied);
      expression = true;
    } else if (nest === 0 && t === '=') {
      expression = true;
    }
    header.push(token);
  }
  return items.sort((a, b) => a.from - b.from);
}
