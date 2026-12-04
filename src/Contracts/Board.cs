using System;
using System.Collections;
using System.Collections.Generic;
using System.Text;

namespace OekakiLogic.Api;

/// <summary>読み取り専用の 1 本の行または列。<see cref="IReadOnlyList{T}"/> なので LINQ や foreach で読める。</summary>
public interface IReadOnlyLine : IReadOnlyList<CellState>
{
    /// <summary>この行・列の参照。</summary>
    LineRef Id { get; }

    /// <summary>行か列か。</summary>
    Axis Axis { get; }

    /// <summary>行なら Y、列なら X。</summary>
    int Index { get; }

    /// <summary>マス数（行なら盤面の幅、列なら高さ）。<see cref="IReadOnlyCollection{T}.Count"/> と同じ。</summary>
    int Length { get; }

    /// <summary>ヒント（黒ブロックの長さを左から右・上から下の順に並べたもの）。空なら黒マスなし。</summary>
    IReadOnlyList<int> Clues { get; }

    /// <summary>position 番目（0 始まり）のマスの盤面上の座標。</summary>
    Cell ToCell(int position);

    /// <summary>position 番目のマスを state に確定する <see cref="CellAssignment"/> を作る。盤面は変わらない。</summary>
    CellAssignment Assign(int position, CellState state);
}

/// <summary>読み取り専用の盤面。プラグインはこの型だけを通して盤面を読む。</summary>
public interface IReadOnlyBoard
{
    /// <summary>列数（X の範囲は 0 ～ Width-1）。</summary>
    int Width { get; }

    /// <summary>行数（Y の範囲は 0 ～ Height-1）。</summary>
    int Height { get; }

    /// <summary>(x, y) のマスの状態。</summary>
    CellState this[int x, int y] { get; }

    /// <summary>cell のマスの状態。</summary>
    CellState this[Cell cell] { get; }

    /// <summary>y 行目。</summary>
    IReadOnlyLine GetRow(int y);

    /// <summary>x 列目。</summary>
    IReadOnlyLine GetColumn(int x);

    /// <summary>参照で指定した行・列。</summary>
    IReadOnlyLine GetLine(LineRef line);

    /// <summary>全行（上から）。</summary>
    IReadOnlyList<IReadOnlyLine> Rows { get; }

    /// <summary>全列（左から）。</summary>
    IReadOnlyList<IReadOnlyLine> Columns { get; }

    /// <summary>全行のあとに全列を並べたもの。行と列を同じコードで扱うときに使う。</summary>
    IEnumerable<IReadOnlyLine> Lines { get; }

    /// <summary>cell が盤面の範囲内か。</summary>
    bool Contains(Cell cell);
}

/// <summary>
/// 不変の盤面スナップショット。問題（ヒント）と各マスの状態を持つ。
/// 変更系の操作は常に新しい <see cref="Board"/> を返し、元の盤面は変わらない。
/// </summary>
public sealed class Board : IReadOnlyBoard
{
    private readonly CellState[] cells; // row-major: index = y * Width + x
    private readonly Line[] rows;
    private readonly Line[] columns;

    private Board(Puzzle puzzle, CellState[] cells)
    {
        Puzzle = puzzle;
        this.cells = cells;
        rows = new Line[puzzle.Height];
        columns = new Line[puzzle.Width];
        for (var y = 0; y < rows.Length; y++) rows[y] = new Line(this, LineRef.Row(y), puzzle.Width, puzzle.RowClues[y]);
        for (var x = 0; x < columns.Length; x++) columns[x] = new Line(this, LineRef.Column(x), puzzle.Height, puzzle.ColumnClues[x]);
        var unknown = 0;
        foreach (var state in cells) if (state == CellState.Unknown) unknown++;
        UnknownCount = unknown;
    }

    /// <summary>この盤面の問題。</summary>
    public Puzzle Puzzle { get; }

    /// <inheritdoc/>
    public int Width => Puzzle.Width;

    /// <inheritdoc/>
    public int Height => Puzzle.Height;

    /// <summary>未確定マスの数。</summary>
    public int UnknownCount { get; }

    /// <summary>全マスが確定しているか（ヒントとの整合は問わない）。</summary>
    public bool IsComplete => UnknownCount == 0;

    /// <inheritdoc/>
    public CellState this[int x, int y]
    {
        get
        {
            if ((uint)x >= (uint)Width) throw new ArgumentOutOfRangeException(nameof(x), x, $"X は 0 ～ {Width - 1} です。");
            if ((uint)y >= (uint)Height) throw new ArgumentOutOfRangeException(nameof(y), y, $"Y は 0 ～ {Height - 1} です。");
            return cells[y * Width + x];
        }
    }

    /// <inheritdoc/>
    public CellState this[Cell cell] => this[cell.X, cell.Y];

    /// <inheritdoc/>
    public IReadOnlyList<IReadOnlyLine> Rows => rows;

    /// <inheritdoc/>
    public IReadOnlyList<IReadOnlyLine> Columns => columns;

    /// <inheritdoc/>
    public IEnumerable<IReadOnlyLine> Lines
    {
        get
        {
            foreach (var row in rows) yield return row;
            foreach (var column in columns) yield return column;
        }
    }

    /// <inheritdoc/>
    public IReadOnlyLine GetRow(int y) =>
        (uint)y < (uint)rows.Length ? rows[y] : throw new ArgumentOutOfRangeException(nameof(y), y, $"Y は 0 ～ {Height - 1} です。");

    /// <inheritdoc/>
    public IReadOnlyLine GetColumn(int x) =>
        (uint)x < (uint)columns.Length ? columns[x] : throw new ArgumentOutOfRangeException(nameof(x), x, $"X は 0 ～ {Width - 1} です。");

    /// <inheritdoc/>
    public IReadOnlyLine GetLine(LineRef line) => line.Axis switch
    {
        Axis.Row => GetRow(line.Index),
        Axis.Column => GetColumn(line.Index),
        _ => throw new ArgumentOutOfRangeException(nameof(line), line, "未定義の Axis です。"),
    };

    /// <inheritdoc/>
    public bool Contains(Cell cell) => (uint)cell.X < (uint)Width && (uint)cell.Y < (uint)Height;

    /// <summary>問題の初期盤面（初期マスだけが確定し、残りは未確定）。</summary>
    /// <exception cref="PuzzleException">問題に構造上の不備がある。</exception>
    public static Board Create(Puzzle puzzle)
    {
        ArgumentNullException.ThrowIfNull(puzzle);
        puzzle.EnsureValid();
        var cells = new CellState[puzzle.Width * puzzle.Height];
        foreach (var (cell, state) in puzzle.InitialCells) cells[cell.Y * puzzle.Width + cell.X] = state;
        return new Board(puzzle, cells);
    }

    /// <summary>
    /// テキストから盤面を作る。1 行 1 文字列で、<c>#</c> = 黒、<c>x</c> = 白、<c>.</c> = 未確定。
    /// 問題の初期マスとの整合は確認しない（手動編集・分岐用）。
    /// </summary>
    public static Board Parse(Puzzle puzzle, IEnumerable<string> rows)
    {
        ArgumentNullException.ThrowIfNull(puzzle);
        ArgumentNullException.ThrowIfNull(rows);
        puzzle.EnsureValid();
        var lines = new List<string>(rows);
        if (lines.Count != puzzle.Height)
            throw new FormatException($"盤面の行数 {lines.Count} が問題の高さ {puzzle.Height} と一致しません。");
        var cells = new CellState[puzzle.Width * puzzle.Height];
        for (var y = 0; y < lines.Count; y++)
        {
            var text = lines[y] ?? throw new FormatException($"{y} 行目が null です。");
            if (text.Length != puzzle.Width)
                throw new FormatException($"{y} 行目の長さ {text.Length} が問題の幅 {puzzle.Width} と一致しません。");
            for (var x = 0; x < text.Length; x++)
                cells[y * puzzle.Width + x] = text[x] switch
                {
                    '#' => CellState.Filled,
                    'x' => CellState.Empty,
                    '.' => CellState.Unknown,
                    var c => throw new FormatException($"({x}, {y}) の文字 '{c}' は使えません。# x . のいずれかです。"),
                };
        }
        return new Board(puzzle, cells);
    }

    /// <summary>テキスト（改行区切り）から盤面を作る。<see cref="Parse(Puzzle, IEnumerable{string})"/> を参照。</summary>
    public static Board Parse(Puzzle puzzle, string text)
    {
        ArgumentNullException.ThrowIfNull(text);
        return Parse(puzzle, text.Replace("\r\n", "\n").Trim('\n').Split('\n'));
    }

    /// <summary>
    /// 確定を適用した新しい盤面を返す。未確定マスを確定するか、既に同じ値のマスを指定することだけができる。
    /// 未確定への変更・既知の値との衝突・範囲外・同じマスの矛盾した指定は例外になり、部分的に適用されることはない。
    /// </summary>
    public Board With(IEnumerable<CellAssignment> assignments)
    {
        ArgumentNullException.ThrowIfNull(assignments);
        var next = (CellState[])cells.Clone();
        foreach (var (cell, state) in assignments)
        {
            if (state is not (CellState.Filled or CellState.Empty))
                throw new ArgumentException($"{cell} を {state} にはできません。黒か白だけを指定できます。", nameof(assignments));
            if (!Contains(cell))
                throw new ArgumentOutOfRangeException(nameof(assignments), cell, $"{cell} は盤面の外です。");
            ref var target = ref next[cell.Y * Width + cell.X];
            if (target != CellState.Unknown && target != state)
                throw new InvalidOperationException($"{cell} は既に {target} なので {state} にはできません。");
            target = state;
        }
        return new Board(Puzzle, next);
    }

    /// <summary>1 マスだけ確定した新しい盤面を返す。</summary>
    public Board With(CellAssignment assignment) => With([assignment]);

    /// <summary>各行を <c>#</c> / <c>x</c> / <c>.</c> で表した文字列。</summary>
    public IReadOnlyList<string> ToRows()
    {
        var result = new string[Height];
        var builder = new StringBuilder(Width);
        for (var y = 0; y < Height; y++)
        {
            builder.Clear();
            for (var x = 0; x < Width; x++) builder.Append(Symbol(cells[y * Width + x]));
            result[y] = builder.ToString();
        }
        return result;
    }

    /// <summary>盤面全体のテキスト表現（改行区切り）。<see cref="Parse(Puzzle, string)"/> で読み戻せる。</summary>
    public override string ToString() => string.Join("\n", ToRows());

    /// <summary>同じ問題（同一インスタンス）で、全マスの状態が等しいか。</summary>
    public bool HasSameCells(Board other)
    {
        ArgumentNullException.ThrowIfNull(other);
        return ReferenceEquals(Puzzle, other.Puzzle) && cells.AsSpan().SequenceEqual(other.cells);
    }

    private static char Symbol(CellState state) => state switch
    {
        CellState.Filled => '#',
        CellState.Empty => 'x',
        _ => '.',
    };

    private sealed class Line(Board board, LineRef id, int length, IReadOnlyList<int> clues) : IReadOnlyLine
    {
        public LineRef Id => id;
        public Axis Axis => id.Axis;
        public int Index => id.Index;
        public int Length => length;
        public int Count => length;
        public IReadOnlyList<int> Clues => clues;

        public CellState this[int position] => board[ToCell(position)];

        public Cell ToCell(int position) =>
            (uint)position < (uint)length
                ? id.CellAt(position)
                : throw new ArgumentOutOfRangeException(nameof(position), position, $"位置は 0 ～ {length - 1} です。");

        public CellAssignment Assign(int position, CellState state) => new(ToCell(position), state);

        public IEnumerator<CellState> GetEnumerator()
        {
            for (var i = 0; i < length; i++) yield return this[i];
        }

        IEnumerator IEnumerable.GetEnumerator() => GetEnumerator();

        public override string ToString()
        {
            var builder = new StringBuilder(length);
            for (var i = 0; i < length; i++) builder.Append(Symbol(this[i]));
            return $"{id} [{string.Join(" ", clues)}] {builder}";
        }
    }
}
