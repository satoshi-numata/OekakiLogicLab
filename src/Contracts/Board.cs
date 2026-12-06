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

    /// <summary>position 番目（0 始まり）のマスの状態（<see cref="CellState.Unknown"/> なら未確定）。添字 <c>line[position]</c> と同じ。</summary>
    CellState GetAnswer(int position);

    /// <summary>position 番目のマスの、レイヤー layer（0 ～ <see cref="Board.LayerCount"/>-1）の推論タグ。なければ null。</summary>
    string? GetTag(int position, int layer);
}

/// <summary>
/// 書き込める 1 本の行または列（LineDeductionPlugin.DeduceLine に渡される）。<see cref="SetAnswer"/> でマスを黒・白に確定し、
/// マスごとの推論タグを書き込める。書いた内容は呼出しが終わると盤面に反映され、一手として記録される。
/// </summary>
public interface ILine : IReadOnlyLine
{
    /// <summary>
    /// position 番目のマスを state（<see cref="CellState.Black"/> か <see cref="CellState.White"/>）に確定する。未確定のマスを確定するか、
    /// 既に同じ値のマスに同じ値を書くことだけができる。clueIndex には、この結論の元にしたこの行・列のヒントの番号
    /// （<see cref="IReadOnlyLine.Clues"/> の 0 始まりの添字）を書く。既定の -1 は対応するヒントがないことを表す。
    /// reason には、その結論の理由（人が読む説明。履歴に表示される）を書く。null か空文字列なら理由なし。
    /// </summary>
    /// <exception cref="InvalidOperationException">既に別の値に確定しているマスに書いた、または <see cref="CellState.Unknown"/> を書いた。</exception>
    /// <exception cref="ArgumentOutOfRangeException">position が範囲外、または clueIndex が -1 でもヒントの番号でもない。</exception>
    void SetAnswer(int position, CellState state, int clueIndex = -1, string? reason = null);

    /// <summary>position 番目のマスのレイヤー layer に推論タグを書く。null（または空文字列）で消す。reason はその理由（省略可）。</summary>
    void SetTag(int position, int layer, string? tag, string? reason = null);

    /// <summary>この行・列の全マスから、レイヤー layer のタグを消す。</summary>
    void ClearTags(int layer);

    /// <summary>この行・列の全マスから、全レイヤーのタグを消す。</summary>
    void ClearTags();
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

    /// <summary>(x, y) のマスの状態（<see cref="CellState.Unknown"/> なら未確定）。添字 <c>board[x, y]</c> と同じ。</summary>
    CellState GetAnswer(int x, int y);

    /// <summary>cell のマスの状態。</summary>
    CellState GetAnswer(Cell cell);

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

    /// <summary>(x, y) のマスの、レイヤー layer（0 ～ <see cref="Board.LayerCount"/>-1）の推論タグ。なければ null。</summary>
    string? GetTag(int x, int y, int layer);

    /// <summary>cell のマスの、レイヤー layer の推論タグ。なければ null。</summary>
    string? GetTag(Cell cell, int layer);
}

/// <summary>
/// 書き込める盤面（BoardDeductionPlugin.Deduce に渡される）。<see cref="SetAnswer(int, int, CellState, string)"/> でマスを黒・白に確定し、
/// マスごとの推論タグを書き込める。書いた内容は呼出しが終わると盤面に反映され、一手として記録される。
/// 行・列（<see cref="ILine"/>）を通して書いてもよい。
/// </summary>
public interface IBoard : IReadOnlyBoard
{
    /// <summary>
    /// (x, y) のマスを state に確定する（<see cref="ILine.SetAnswer"/> と同じ規則）。対応するヒントはない。
    /// reason には、その結論の理由（人が読む説明。履歴に表示される）を書く。null か空文字列なら理由なし。
    /// </summary>
    void SetAnswer(int x, int y, CellState state, string? reason = null);

    /// <summary>
    /// (x, y) のマスを state に確定し、元にしたヒントを記録する。axis が <see cref="Axis.Row"/> なら y 行目、<see cref="Axis.Column"/>
    /// なら x 列目のヒントの番号（0 始まり）を clueIndex に書く。-1 なら対応するヒントはない。reason はその理由（省略可）。
    /// </summary>
    void SetAnswer(int x, int y, CellState state, Axis axis, int clueIndex, string? reason = null);

    /// <summary>cell のマスを state に確定する。対応するヒントはない。reason はその理由（省略可）。</summary>
    void SetAnswer(Cell cell, CellState state, string? reason = null);

    /// <summary>cell のマスを state に確定し、元にした axis 方向の行・列のヒントの番号を記録する。reason はその理由（省略可）。</summary>
    void SetAnswer(Cell cell, CellState state, Axis axis, int clueIndex, string? reason = null);

    /// <summary>y 行目。</summary>
    new ILine GetRow(int y);

    /// <summary>x 列目。</summary>
    new ILine GetColumn(int x);

    /// <summary>参照で指定した行・列。</summary>
    new ILine GetLine(LineRef line);

    /// <summary>全行（上から）。</summary>
    new IReadOnlyList<ILine> Rows { get; }

    /// <summary>全列（左から）。</summary>
    new IReadOnlyList<ILine> Columns { get; }

    /// <summary>全行のあとに全列を並べたもの。</summary>
    new IEnumerable<ILine> Lines { get; }

    /// <summary>(x, y) のマスのレイヤー layer に推論タグを書く。null（または空文字列）で消す。reason はその理由（省略可）。</summary>
    void SetTag(int x, int y, int layer, string? tag, string? reason = null);

    /// <summary>cell のマスのレイヤー layer に推論タグを書く。null（または空文字列）で消す。reason はその理由（省略可）。</summary>
    void SetTag(Cell cell, int layer, string? tag, string? reason = null);

    /// <summary>全マスから、レイヤー layer のタグを消す。</summary>
    void ClearTags(int layer);

    /// <summary>全マスから、全レイヤーのタグを消す。</summary>
    void ClearTags();
}

/// <summary>1 マスの 1 レイヤーへの推論タグの書込み。Tag が null なら消す。</summary>
public readonly record struct TagAssignment(Cell Cell, int Layer, string? Tag)
{
    /// <inheritdoc/>
    public override string ToString() => $"{Cell}[{Layer}] = {Tag ?? "null"}";
}

/// <summary>
/// 不変の盤面スナップショット。問題（ヒント）と各マスの状態、マスごとの推論タグ（<see cref="LayerCount"/> 枚のレイヤー）を持つ。
/// 変更系の操作は常に新しい <see cref="Board"/> を返し、元の盤面は変わらない。
/// </summary>
public sealed class Board : IReadOnlyBoard
{
    /// <summary>推論タグのレイヤー数。レイヤーは 0 ～ LayerCount-1。</summary>
    public const int LayerCount = 8;

    /// <summary>推論タグの最大文字数。</summary>
    public const int MaxTagLength = 32;

    private static readonly string?[]?[] NoTags = new string?[]?[LayerCount];

    private readonly CellState[] cells; // row-major: index = y * Width + x
    private readonly string?[]?[] tags; // per layer, row-major; a layer with no tags is null (shared between boards)
    private readonly Line[] rows;
    private readonly Line[] columns;

    private Board(Puzzle puzzle, CellState[] cells, string?[]?[] tags)
    {
        Puzzle = puzzle;
        this.cells = cells;
        this.tags = tags;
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
    public CellState GetAnswer(int x, int y) => this[x, y];

    /// <inheritdoc/>
    public CellState GetAnswer(Cell cell) => this[cell.X, cell.Y];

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
        return new Board(puzzle, cells, NoTags);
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
                    '#' => CellState.Black,
                    'x' => CellState.White,
                    '.' => CellState.Unknown,
                    var c => throw new FormatException($"({x}, {y}) の文字 '{c}' は使えません。# x . のいずれかです。"),
                };
        }
        return new Board(puzzle, cells, NoTags);
    }

    /// <summary>テキスト（改行区切り）から盤面を作る。<see cref="Parse(Puzzle, IEnumerable{string})"/> を参照。</summary>
    public static Board Parse(Puzzle puzzle, string text)
    {
        ArgumentNullException.ThrowIfNull(text);
        return Parse(puzzle, text.Replace("\r\n", "\n").Trim('\n').Split('\n'));
    }

    /// <inheritdoc/>
    public string? GetTag(int x, int y, int layer)
    {
        if ((uint)x >= (uint)Width) throw new ArgumentOutOfRangeException(nameof(x), x, $"X は 0 ～ {Width - 1} です。");
        if ((uint)y >= (uint)Height) throw new ArgumentOutOfRangeException(nameof(y), y, $"Y は 0 ～ {Height - 1} です。");
        CheckLayer(layer);
        return tags[layer]?[y * Width + x];
    }

    /// <inheritdoc/>
    public string? GetTag(Cell cell, int layer) => GetTag(cell.X, cell.Y, layer);

    /// <summary>タグが 1 つ以上あるか。</summary>
    public bool HasTags => Array.Exists(tags, layer => layer is not null);

    /// <summary>付いているタグ（レイヤー順、各レイヤーは上の行から）。</summary>
    public IEnumerable<TagAssignment> Tags
    {
        get
        {
            for (var layer = 0; layer < LayerCount; layer++)
            {
                if (tags[layer] is not { } values) continue;
                for (var i = 0; i < values.Length; i++)
                    if (values[i] is { } tag) yield return new TagAssignment(new Cell(i % Width, i / Width), layer, tag);
            }
        }
    }

    /// <summary>レイヤーが 0 ～ <see cref="LayerCount"/>-1 か確かめる。</summary>
    /// <exception cref="ArgumentOutOfRangeException">範囲外。</exception>
    public static void CheckLayer(int layer)
    {
        if ((uint)layer >= LayerCount) throw new ArgumentOutOfRangeException(nameof(layer), layer, $"レイヤーは 0 ～ {LayerCount - 1} です。");
    }

    /// <summary>
    /// 書き込むタグを正規化する。空文字列は null（消す）になる。<see cref="MaxTagLength"/> 文字を超えるか改行などの制御文字を含むと例外。
    /// </summary>
    /// <exception cref="ArgumentException">タグが長すぎるか、制御文字を含む。</exception>
    public static string? NormalizeTag(string? tag)
    {
        if (string.IsNullOrEmpty(tag)) return null;
        if (tag.Length > MaxTagLength) throw new ArgumentException($"タグは {MaxTagLength} 文字以内です（{tag.Length} 文字）。", nameof(tag));
        foreach (var c in tag)
            if (char.IsControl(c)) throw new ArgumentException("タグに改行などの制御文字は使えません。", nameof(tag));
        return tag;
    }

    /// <summary>
    /// タグを書き込んだ新しい盤面を返す（マスの状態は変わらない）。Tag が null または空文字列のものはそのタグを消す。
    /// 範囲外・不正なタグは例外になり、部分的に適用されることはない。
    /// </summary>
    public Board WithTags(IEnumerable<TagAssignment> assignments)
    {
        ArgumentNullException.ThrowIfNull(assignments);
        var next = (string?[]?[])tags.Clone();
        var copied = new bool[LayerCount];
        foreach (var (cell, layer, value) in assignments)
        {
            if (!Contains(cell)) throw new ArgumentOutOfRangeException(nameof(assignments), cell, $"{cell} は盤面の外です。");
            CheckLayer(layer);
            var tag = NormalizeTag(value);
            if (!copied[layer])
            {
                if (next[layer] is null && tag is null) continue;
                next[layer] = next[layer] is { } existing ? (string?[])existing.Clone() : new string?[cells.Length];
                copied[layer] = true;
            }
            next[layer]![cell.Y * Width + cell.X] = tag;
        }
        for (var layer = 0; layer < LayerCount; layer++)
            if (copied[layer] && Array.TrueForAll(next[layer]!, t => t is null)) next[layer] = null;
        return new Board(Puzzle, cells, next);
    }

    /// <summary>同じ問題（同一インスタンス）で、全マスの全レイヤーのタグが等しいか。</summary>
    public bool HasSameTags(Board other)
    {
        ArgumentNullException.ThrowIfNull(other);
        if (!ReferenceEquals(Puzzle, other.Puzzle)) return false;
        for (var layer = 0; layer < LayerCount; layer++)
        {
            var (a, b) = (tags[layer], other.tags[layer]);
            if (ReferenceEquals(a, b)) continue;
            if (a is null || b is null || !a.AsSpan().SequenceEqual(b)) return false;
        }
        return true;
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
            if (state is not (CellState.Black or CellState.White))
                throw new ArgumentException($"{cell} を {state} にはできません。黒か白だけを指定できます。", nameof(assignments));
            if (!Contains(cell))
                throw new ArgumentOutOfRangeException(nameof(assignments), cell, $"{cell} は盤面の外です。");
            ref var target = ref next[cell.Y * Width + cell.X];
            if (target != CellState.Unknown && target != state)
                throw new InvalidOperationException($"{cell} は既に {target} なので {state} にはできません。");
            target = state;
        }
        return new Board(Puzzle, next, tags);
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

    /// <summary>同じ問題（同一インスタンス）で、全マスの状態が等しいか（タグは比べない）。</summary>
    public bool HasSameCells(Board other)
    {
        ArgumentNullException.ThrowIfNull(other);
        return ReferenceEquals(Puzzle, other.Puzzle) && cells.AsSpan().SequenceEqual(other.cells);
    }

    private static char Symbol(CellState state) => state switch
    {
        CellState.Black => '#',
        CellState.White => 'x',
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

        public CellState GetAnswer(int position) => this[position];

        public Cell ToCell(int position) =>
            (uint)position < (uint)length
                ? id.CellAt(position)
                : throw new ArgumentOutOfRangeException(nameof(position), position, $"位置は 0 ～ {length - 1} です。");

        public string? GetTag(int position, int layer) => board.GetTag(ToCell(position), layer);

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
