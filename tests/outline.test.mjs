// Unit tests of the studio's jump menu list (pure TypeScript, loaded by Node's type stripping).
// Run with `node --test tests/outline.test.mjs`. The sources below are C# text only; nothing is compiled or run.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { outline } from '../ui/src/outline.ts';

const rows = source => outline(source).map(i => `${'  '.repeat(i.depth)}${i.kind} ${i.label}${i.separator ? ' (sep)' : ''}${i.separatorOnly ? ' (separator only)' : ''}`);

test('outline: types, functions, variables and tagged comments in source order', () => {
  const source = `using System;
using System.Collections.Generic;
using OekakiLogic.Api;

namespace Lab;

// TODO: ヒントが 0 個の行も扱う
public sealed class MyDeduction : BoardDeductionPlugin
{
    private const int Limit = 3;
    private readonly Dictionary<int, List<string>> seen = new(), other = new() { [1] = new() { "a" } };
    private int a = 1, b, c = Math.Max(1, 2);
    public int Count { get; private set; } = 0;
    public string Name => "x";
    public int this[int i] => i;
    public event EventHandler? Changed;
    public delegate bool Test<T>(T value);

    public MyDeduction() { }
    ~MyDeduction() { }

    #region 補助
    // MARK: - 盤面の読み取り
    public override void Deduce(IBoard board)
    {
        var local = 1; // ローカル変数は載せない
        /* FIXME(numata): 列も見る */
        Func<int, int> f = x => { return x; };
        Log($"{local} {{ }} {f(1)} \\"quoted\\" { new { A = "}" }.A }");
    }

    private static T Pick<T>(IReadOnlyList<T> items) where T : class => items[0];
    public static MyDeduction operator +(MyDeduction a, MyDeduction b) => a;
    // MARK: -
    [Obsolete("old")]
    void IDisposable.Dispose() { }
    #endregion

    private record struct Span(int Start, int Length);
    private enum Mode { Black, White }

    private sealed class Inner
    {
        public int Value;
        string Text = @"verbatim "" } { ";
        string Raw = """
            raw { } " "" ;
            """;
        char Brace = '{';
    }
}
`;
  assert.deepEqual(rows(source), [
    'TODO ヒントが 0 個の行も扱う',
    'クラス MyDeduction',
    '  定数 MyDeduction.Limit',
    '  変数 MyDeduction.seen',
    '  変数 MyDeduction.other',
    '  変数 MyDeduction.a',
    '  変数 MyDeduction.b',
    '  変数 MyDeduction.c',
    '  プロパティ MyDeduction.Count',
    '  プロパティ MyDeduction.Name',
    '  インデクサー MyDeduction.this[]',
    '  イベント MyDeduction.Changed',
    '  デリゲート MyDeduction.Test<T>',
    '  コンストラクター MyDeduction.MyDeduction()',
    '  ファイナライザー MyDeduction.~MyDeduction()',
    '  #region 補助',
    '  MARK 盤面の読み取り (sep)',
    '  関数 MyDeduction.Deduce()',
    '    FIXME 列も見る',
    '  関数 MyDeduction.Pick<T>()',
    '  演算子 MyDeduction.operator +()',
    '  MARK  (separator only)',
    '  関数 MyDeduction.IDisposable.Dispose()',
    '  レコード MyDeduction.Span',
    '  列挙型 MyDeduction.Mode',
    '  クラス MyDeduction.Inner',
    '    変数 MyDeduction.Inner.Value',
    '    変数 MyDeduction.Inner.Text',
    '    変数 MyDeduction.Inner.Raw',
    '    変数 MyDeduction.Inner.Brace',
  ]);
});

test('outline: each item spans its declaration, so the caret finds the innermost one', () => {
  const source = 'class A\n{\n    void F()\n    {\n        // TODO: x\n    }\n    int P => 1;\n}\n';
  const [a, f, todo, p] = outline(source);
  assert.equal(source.slice(a.from, a.to), source.trimEnd());
  assert.equal(source.slice(f.from, f.to), 'void F()\n    {\n        // TODO: x\n    }');
  assert.equal(source.slice(todo.from, todo.to), '// TODO: x');
  assert.equal(source.slice(p.from, p.to), 'int P => 1;');
});

test('outline: unfinished code while typing does not throw and keeps what it can read', () => {
  assert.deepEqual(rows('class A\n{\n    void F(\n'), ['クラス A']);
  assert.deepEqual(rows('class A { string s = "unclosed\n int x; }'), ['クラス A', '  変数 A.s']);
  assert.deepEqual(rows(''), []);
});
