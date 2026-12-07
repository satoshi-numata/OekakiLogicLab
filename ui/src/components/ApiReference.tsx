// The plugin API reference beside the studio editor: the entry for the symbol under the caret, a guide for the
// plugin's role, and every public type with signatures and examples that can be inserted at the caret.
import { Fragment, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import {
  anchorOf, apiType, memberLabel, reference, search, typeNames,
  type ApiMember, type ApiType, type Resolved,
} from '../reference/apiReference';
import { kindLabels, type FileKind } from '../types';
import { Icon } from './Icon';

/** Where to scroll: changes of `seq` re-run the jump even to the same entry. */
export interface ReferenceTarget { type: string; member?: string; seq: number }
export interface CursorSymbol { resolved: Resolved; variable?: string }

interface Props {
  /** The open file's kind: its role guide is shown (a general class has a guide of its own). */
  kind: FileKind;
  cursor: CursorSymbol | null;
  target: ReferenceTarget | null;
  follow: boolean;
  onFollowChange: (follow: boolean) => void;
  onInsert?: (code: string) => void;
  onCopy: (code: string) => void;
}

// ---- C# highlighting with links to API types ----------------------------------------------------------
const KEYWORDS = new Set(('abstract as base bool break byte case catch class const continue default do double else enum false for foreach '
  + 'get if in init int interface is long new null object out override private protected public readonly record return sealed '
  + 'static string struct switch this throw true try using var void while yield').split(' '));
const TOKEN = /(\/\/[^\n]*)|("(?:[^"\\]|\\.)*")|([A-Za-z_][A-Za-z0-9_]*)|(\d+)|(\s+|[^\sA-Za-z0-9_"/]+|\/)/g;
const API_TYPES = new Set(typeNames);

export function Code({ code, block }: { code: string; block?: boolean }) {
  const parts = useMemo(() => {
    const out: ReactNode[] = [];
    let i = 0;
    for (const [text, comment, str, word, num] of code.matchAll(TOKEN)) {
      const key = i++;
      if (comment) out.push(<span key={key} className="tk-comment">{text}</span>);
      else if (str) out.push(<span key={key} className="tk-string">{text}</span>);
      else if (word && API_TYPES.has(word)) out.push(<button key={key} type="button" className="tk-type ref-link" data-type={word}>{text}</button>);
      else if (word && KEYWORDS.has(word)) out.push(<span key={key} className="tk-keyword">{text}</span>);
      else if (word && /^[A-Z]/.test(word)) out.push(<span key={key} className="tk-name">{text}</span>);
      else if (num) out.push(<span key={key} className="tk-number">{text}</span>);
      else out.push(<Fragment key={key}>{text}</Fragment>);
    }
    return out;
  }, [code]);
  return block ? <pre className="ref-code"><code>{parts}</code></pre> : <code className="ref-sig">{parts}</code>;
}

function Example({ code, onInsert, onCopy }: { code: string; onInsert?: (code: string) => void; onCopy: (code: string) => void }) {
  return (
    <div className="ref-example">
      <Code code={code} block />
      <div className="ref-example-actions">
        {onInsert && <button type="button" onClick={() => onInsert(code)} title="エディタのカーソル位置に挿入します"><Icon name="input" size={16} />挿入</button>}
        <button type="button" onClick={() => onCopy(code)}><Icon name="content_copy" size={16} />コピー</button>
      </div>
    </div>
  );
}

function MemberBody({ member, onInsert, onCopy }: { member: ApiMember; onInsert?: (c: string) => void; onCopy: (c: string) => void }) {
  return (
    <>
      {member.signature.split('\n').map((line, i) => <div key={i}><Code code={line} /></div>)}
      <p className="ref-summary">{member.summary}{member.inherited && <span className="tag">{member.inherited} から</span>}</p>
      {member.params && (
        <dl className="ref-params">
          {Object.entries(member.params).map(([name, text]) => <Fragment key={name}><dt><code>{name}</code></dt><dd>{text}</dd></Fragment>)}
        </dl>
      )}
      {member.returns && <p className="ref-returns"><strong>戻り値</strong> {member.returns}</p>}
      {member.throws && (
        <>
          <p className="ref-returns"><strong>投げる例外</strong></p>
          <dl className="ref-params ref-throws">
            {Object.entries(member.throws).map(([type, text]) => <Fragment key={type}><dt><Code code={type} /></dt><dd>{text}</dd></Fragment>)}
          </dl>
        </>
      )}
      {member.notes?.map((note, i) => <p key={i} className="ref-note">{note}</p>)}
      {member.example && <Example code={member.example} onInsert={onInsert} onCopy={onCopy} />}
    </>
  );
}

function TypeHead({ type }: { type: ApiType }) {
  return (
    <>
      <span className="ref-kind">{type.kind}</span>
      <strong>{type.name}</strong>
      {type.assembly !== 'OekakiLogic.Api' && <small className="ref-assembly">{type.assembly}</small>}
    </>
  );
}

/** One entry in full, used for the caret card and search results. */
function Entry({ resolved, onInsert, onCopy, onJump }: { resolved: Resolved; onInsert?: (c: string) => void; onCopy: (c: string) => void; onJump: (type: string, member?: string) => void }) {
  const { type, member } = resolved;
  if (member) return (
    <div className="ref-entry">
      <div className="ref-entry-title">
        <button type="button" className="ref-link" data-type={type.name}>{type.name}</button>
        <span>.</span><strong>{memberLabel(type.name, member.name)}</strong>
      </div>
      <MemberBody member={member} onInsert={onInsert} onCopy={onCopy} />
    </div>
  );
  return (
    <div className="ref-entry">
      <div className="ref-entry-title"><TypeHead type={type} /></div>
      <Code code={type.signature} />
      <p className="ref-summary">{type.summary}</p>
      {type.members.length > 0 && (
        <div className="ref-chips" aria-label={`${type.name} のメンバー`}>
          {type.members.map(m => (
            <button type="button" key={m.name} onClick={() => onJump(type.name, m.name)} title={m.summary}>{memberLabel(type.name, m.name)}</button>
          ))}
        </div>
      )}
      {type.example && <Example code={type.example} onInsert={onInsert} onCopy={onCopy} />}
    </div>
  );
}

export function ApiReference({ kind, cursor, target, follow, onFollowChange, onInsert, onCopy }: Props) {
  const [query, setQuery] = useState('');
  const guide = kind === 'class' ? null : reference.roles[kind];
  const [open, setOpen] = useState<Set<string>>(() => new Set(guide ? [guide.base] : []));
  const [flash, setFlash] = useState<string | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const body = useRef<HTMLDivElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const results = useMemo(() => search(query), [query]);

  // Open the role's base class when the plugin changes.
  useEffect(() => { if (guide) setOpen(o => new Set(o).add(guide.base)); }, [guide?.base]); // eslint-disable-line react-hooks/exhaustive-deps

  const jump = (type: string, member?: string, remember = true) => {
    if (!apiType(type)) return;
    setQuery('');
    setOpen(o => new Set(o).add(type));
    const id = anchorOf(type, member);
    if (remember && body.current) setHistory(h => [...h.slice(-19), String(body.current!.scrollTop)]);
    // Wait for the details element to open before scrolling.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const element = document.getElementById(id);
      const container = body.current;
      if (!element || !container) return;
      const top = element.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop - 8;
      container.scrollTo({ top, behavior: 'smooth' });
      setFlash(id);
    }));
  };

  useEffect(() => {
    if (target) jump(target.type, target.member);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.seq]);

  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 1400);
    return () => clearTimeout(timer);
  }, [flash]);

  const back = () => {
    const top = history.at(-1);
    if (top === undefined) return;
    setHistory(h => h.slice(0, -1));
    body.current?.scrollTo({ top: Number(top), behavior: 'smooth' });
  };

  // Type names inside signatures and examples are links.
  const onClick = (event: MouseEvent) => {
    const link = (event.target as HTMLElement).closest<HTMLElement>('[data-type]');
    if (link?.dataset.type) jump(link.dataset.type);
  };

  const toggle = (name: string, isOpen: boolean) => setOpen(o => {
    const next = new Set(o);
    if (isOpen) next.add(name); else next.delete(name);
    return next;
  });

  return (
    <div className="api-ref" onClick={onClick}>
      <div className="ref-head">
        <h2>API リファレンス</h2>
        <label className="check" title="エディタのカーソル位置にある API の説明を自動で表示します">
          <input type="checkbox" checked={follow} onChange={e => onFollowChange(e.target.checked)} /> カーソルに追従
        </label>
      </div>
      <div className="ref-search">
        <input
          ref={searchBox} type="search" value={query} onChange={e => setQuery(e.target.value)}
          placeholder="型・メンバー・説明を検索" aria-label="API リファレンスを検索" spellCheck={false}
          onKeyDown={e => { if (e.key === 'Escape') setQuery(''); }}
        />
        <button type="button" onClick={back} disabled={!history.length} title="ジャンプする前の位置に戻る" aria-label="戻る"><Icon name="arrow_back" /></button>
      </div>

      <div className="ref-body" ref={body} data-testid="api-reference">
        {query ? (
          <section aria-label="検索結果">
            <p className="muted">{results.length ? `${results.length} 件` : '見つかりません。型名（例: IReadOnlyLine）やメンバー名（例: Clues）、日本語（例: ヒント）で探せます。'}</p>
            {results.slice(0, 40).map(r => (
              <div key={anchorOf(r.type.name, r.member?.name)} className="ref-result">
                <Entry resolved={r} onInsert={onInsert} onCopy={onCopy} onJump={jump} />
                <button type="button" className="link" onClick={() => jump(r.type.name, r.member?.name)}>一覧で見る</button>
              </div>
            ))}
          </section>
        ) : (
          <>
            <section className="ref-cursor" aria-label="カーソル位置の API" aria-live="polite" data-testid="cursor-reference">
              <h3>カーソル位置{cursor?.variable && <> · <code>{cursor.variable}</code> の型</>}</h3>
              {cursor ? <Entry resolved={cursor.resolved} onInsert={onInsert} onCopy={onCopy} onJump={jump} /> : (
                <p className="muted">
                  エディタで <code>board</code> や <code>Clues</code> などの API の名前にカーソルを置くと、ここに説明が出ます。
                  名前にマウスを重ねると説明が浮かび、<kbd>F1</kbd> で下の一覧の該当箇所へ移動します。
                </p>
              )}
            </section>

            {guide ? (
<details className="ref-guide" open>
              <summary>{kindLabels[kind]} の書き方</summary>
              <p>{guide.summary}</p>
              <p>
                <button type="button" className="ref-link" data-type={guide.base}>{guide.base}</button> を継承し、
                <button type="button" className="link" onClick={() => jump(guide.base, guide.method)}>{guide.method}</button> を override します。
                using は <code>System.Collections.Generic</code>・<code>System.Linq</code>・<code>System.Threading</code>・<code>OekakiLogic.Api</code> が使えます。
              </p>
              <ul>{guide.rules.map((rule, i) => <li key={i}>{rule}</li>)}</ul>
            </details>
            ) : (
              <details className="ref-guide" open>
                <summary>{kindLabels.class} の書き方</summary>
                <p>親クラスを持たないクラスです。ヘルパー関数（static メソッド）や、プラグインで使うデータの型などをまとめ、どのプラグインからも使えます。</p>
                <ul>
                  <li>「ビルド」でコンパイルして、エラーがないか確かめられます（実行用のコードは作りません）。プラグインをビルドするときに、すべての一般クラスが一緒にコンパイルされます。</li>
                  <li>一般クラスを変えると、プラグインは次の実行やビルドの前にコンパイルし直されます。</li>
                  <li>ファイルの種類はソースの親クラスに従います。プラグインとして作ったファイルも、親クラスを消してエラーがなくなると一般クラスになります。</li>
                  <li>using はプラグインと同じもの（<code>System.Collections.Generic</code>・<code>System.Linq</code>・<code>OekakiLogic.Api</code> など）が使え、API の型を引数や戻り値にできます。</li>
                  <li>static なフィールドは、プラグインごとに別々の値を持ちます（それぞれのプラグインと一緒にコンパイルされるため）。</li>
                </ul>
              </details>
            )}

            <nav className="ref-toc" aria-label="型の目次">
              {reference.groups.map(group => (
                <div key={group.title}>
                  <h3>{group.title}</h3>
                  <div className="ref-chips">
                    {group.types.map(name => <button type="button" key={name} className={name === guide?.base ? 'current' : undefined} onClick={() => jump(name)}>{name}</button>)}
                  </div>
                </div>
              ))}
            </nav>

            {reference.groups.map(group => (
              <section key={group.title} className="ref-group" aria-label={group.title}>
                <h3 className="ref-group-title">{group.title}</h3>
                {group.types.map(name => {
                  const type = apiType(name)!;
                  const id = anchorOf(name);
                  return (
                    <details key={name} id={id} className={`ref-type${flash === id ? ' flash' : ''}`} open={open.has(name)}
                      onToggle={e => toggle(name, (e.currentTarget as HTMLDetailsElement).open)}>
                      <summary><TypeHead type={type} /><span className="ref-oneline">{type.summary}</span></summary>
                      <Code code={type.signature} />
                      <p className="ref-summary">{type.summary}</p>
                      {type.notes?.map((note, i) => <p key={i} className="ref-note">{note}</p>)}
                      {type.example && <Example code={type.example} onInsert={onInsert} onCopy={onCopy} />}
                      {type.members.map(member => {
                        const mid = anchorOf(name, member.name);
                        return (
                          <div key={member.name} id={mid} className={`ref-member${flash === mid ? ' flash' : ''}`}>
                            <h4>{memberLabel(name, member.name)}</h4>
                            <MemberBody member={member} onInsert={onInsert} onCopy={onCopy} />
                          </div>
                        );
                      })}
                    </details>
                  );
                })}
              </section>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
