using System.Collections;
using OekakiLogic.Api;

namespace OekakiLogic.Engine;

/// <summary>
/// The board a Deduction writes into during one call. It overlays the writes on the immutable <see cref="Api.Board"/>
/// the call started from and records each one as an <see cref="Operation"/>; the engine turns them into a step when the
/// call returns. An invalid write is recorded as a violation and also thrown to the plugin, so catching it does not hide
/// it. Before each write the engine's checkpoint (stop request, time limits) runs; when it reports a stop, the write
/// throws and the stop is kept for the engine.
/// </summary>
internal sealed class WorkingBoard : IBoard
{
    private readonly Dictionary<int, CellState> cells = [];
    private readonly Dictionary<(int Index, int Layer), string?> tags = [];
    private readonly HashSet<int> alreadyKnownCells = [];
    private readonly List<CellAssignment> alreadyKnown = [];
    private readonly List<Operation> operations = [];
    private readonly Func<Termination?> checkpoint;
    private WorkingLine[]? rows;
    private WorkingLine[]? columns;
    private bool closed;

    public WorkingBoard(Board start, Func<Termination?> checkpoint)
    {
        Start = start;
        this.checkpoint = checkpoint;
    }

    /// <summary>The board before the call.</summary>
    public Board Start { get; }

    /// <summary>The writes, in order, without writes that changed nothing.</summary>
    public IReadOnlyList<Operation> Operations => operations;

    /// <summary>Writes of the value a cell already had before the call.</summary>
    public IReadOnlyList<CellAssignment> AlreadyKnown => alreadyKnown;

    /// <summary>The first invalid write (code, message, cell).</summary>
    public (string Code, string Message, Cell? Cell)? Violation { get; private set; }

    /// <summary>The stop the checkpoint reported during a write.</summary>
    public Termination? Interruption { get; private set; }

    /// <summary>Whether the call set any cell.</summary>
    public bool HasCellChanges => cells.Count > 0;

    /// <summary>Ends the call: later writes (through a reference the plugin kept) throw.</summary>
    public void Close() => closed = true;

    /// <summary>The board after the call.</summary>
    public Board Result() =>
        Start.With(operations.OfType<CellOperation>().Select(o => new CellAssignment(o.Cell, o.State)))
            .WithTags(operations.OfType<TagOperation>().Select(o => new TagAssignment(o.Cell, o.Layer, o.Tag)));

    public int Width => Start.Width;
    public int Height => Start.Height;

    public CellState this[int x, int y] => Read(new Cell(x, y));

    public CellState this[Cell cell] => Read(cell);

    public CellState GetAnswer(int x, int y) => Read(new Cell(x, y));

    public CellState GetAnswer(Cell cell) => Read(cell);

    public void SetAnswer(int x, int y, CellState state, string? reason = null) => Write(new Cell(x, y), state, null, reason);

    public void SetAnswer(int x, int y, CellState state, Axis axis, int clueIndex, string? reason = null) =>
        SetAnswer(new Cell(x, y), state, axis, clueIndex, reason);

    public void SetAnswer(Cell cell, CellState state, string? reason = null) => Write(cell, state, null, reason);

    public void SetAnswer(Cell cell, CellState state, Axis axis, int clueIndex, string? reason = null)
    {
        Begin();
        if (!Contains(cell)) throw Violate("write.bounds", $"{cell} は盤面（{Width} × {Height}）の外です。", cell, new ArgumentOutOfRangeException(nameof(cell), cell, $"{cell} は盤面の外です。"));
        LineRef line = axis switch
        {
            Axis.Row => LineRef.Row(cell.Y),
            Axis.Column => LineRef.Column(cell.X),
            _ => throw Violate("write.clue", $"{cell} のヒントの向き {axis} は未定義です。Axis.Row か Axis.Column を書いてください。", cell,
                new ArgumentOutOfRangeException(nameof(axis), axis, "未定義の Axis です。")),
        };
        Write(cell, state, Clue(line, clueIndex, cell), reason);
    }

    public bool Contains(Cell cell) => Start.Contains(cell);

    public string? GetTag(int x, int y, int layer) => GetTag(new Cell(x, y), layer);

    public string? GetTag(Cell cell, int layer)
    {
        var current = Start.GetTag(cell, layer); // checks the cell and the layer
        return tags.TryGetValue((Index(cell), layer), out var tag) ? tag : current;
    }

    public void SetTag(int x, int y, int layer, string? tag, string? reason = null) => SetTag(new Cell(x, y), layer, tag, reason);

    public void SetTag(Cell cell, int layer, string? tag, string? reason = null)
    {
        Begin();
        if (!Contains(cell)) throw Violate("write.bounds", $"{cell} は盤面（{Width} × {Height}）の外なのでタグを書けません。", cell, new ArgumentOutOfRangeException(nameof(cell), cell, $"{cell} は盤面の外です。"));
        if ((uint)layer >= Board.LayerCount) throw Violate("tag.layer", $"レイヤー {layer} はありません。0 ～ {Board.LayerCount - 1} です。", cell, new ArgumentOutOfRangeException(nameof(layer), layer, $"レイヤーは 0 ～ {Board.LayerCount - 1} です。"));
        string? normalized;
        try { normalized = Board.NormalizeTag(tag); }
        catch (ArgumentException ex) { throw Violate("tag.invalid", $"{cell} のレイヤー {layer} に書いたタグが不正です: {ex.Message}", cell, ex); }
        if (GetTag(cell, layer) == normalized) return;
        tags[(Index(cell), layer)] = normalized;
        operations.Add(new TagOperation(cell, layer, normalized, Reason(reason)));
    }

    public void ClearTags(int layer)
    {
        Begin();
        if ((uint)layer >= Board.LayerCount) throw Violate("tag.layer", $"レイヤー {layer} はありません。0 ～ {Board.LayerCount - 1} です。", null, new ArgumentOutOfRangeException(nameof(layer), layer, $"レイヤーは 0 ～ {Board.LayerCount - 1} です。"));
        for (var y = 0; y < Height; y++)
            for (var x = 0; x < Width; x++)
                SetTag(new Cell(x, y), layer, null);
    }

    public void ClearTags()
    {
        for (var layer = 0; layer < Board.LayerCount; layer++) ClearTags(layer);
    }

    public ILine GetRow(int y) =>
        (uint)y < (uint)Height ? Rows[y] : throw new ArgumentOutOfRangeException(nameof(y), y, $"Y は 0 ～ {Height - 1} です。");

    public ILine GetColumn(int x) =>
        (uint)x < (uint)Width ? Columns[x] : throw new ArgumentOutOfRangeException(nameof(x), x, $"X は 0 ～ {Width - 1} です。");

    public ILine GetLine(LineRef line) => line.Axis switch
    {
        Axis.Row => GetRow(line.Index),
        Axis.Column => GetColumn(line.Index),
        _ => throw new ArgumentOutOfRangeException(nameof(line), line, "未定義の Axis です。"),
    };

    public IReadOnlyList<ILine> Rows => rows ??= Start.Rows.Select(r => new WorkingLine(this, r)).ToArray();

    public IReadOnlyList<ILine> Columns => columns ??= Start.Columns.Select(c => new WorkingLine(this, c)).ToArray();

    public IEnumerable<ILine> Lines => Rows.Concat(Columns);

    IReadOnlyLine IReadOnlyBoard.GetRow(int y) => GetRow(y);
    IReadOnlyLine IReadOnlyBoard.GetColumn(int x) => GetColumn(x);
    IReadOnlyLine IReadOnlyBoard.GetLine(LineRef line) => GetLine(line);
    IReadOnlyList<IReadOnlyLine> IReadOnlyBoard.Rows => Rows;
    IReadOnlyList<IReadOnlyLine> IReadOnlyBoard.Columns => Columns;
    IEnumerable<IReadOnlyLine> IReadOnlyBoard.Lines => Lines;

    public override string ToString() => Result().ToString();

    private int Index(Cell cell) => cell.Y * Width + cell.X;

    private CellState Read(Cell cell)
    {
        var current = Start[cell]; // checks the cell
        return cells.TryGetValue(Index(cell), out var state) ? state : current;
    }

    /// <summary>The clue a write names: null for -1, otherwise an index into the clues of the line.</summary>
    private ClueRef? Clue(LineRef line, int clueIndex, Cell? cell)
    {
        if (clueIndex == -1) return null;
        var count = Start.GetLine(line).Clues.Count;
        if ((uint)clueIndex >= (uint)count)
        {
            Begin();
            throw Violate("write.clue",
                count == 0 ? $"{Describe(line)}にはヒントがないので、ヒントの番号 {clueIndex} は書けません（-1 にしてください）。"
                    : $"{Describe(line)}のヒントの番号 {clueIndex} はありません（0 ～ {count - 1}、対応するヒントがなければ -1）。",
                cell, new ArgumentOutOfRangeException(nameof(clueIndex), clueIndex, $"ヒントの番号は -1 か 0 ～ {count - 1} です。"));
        }
        return new ClueRef(line, clueIndex);
    }

    /// <summary>A reason as recorded: null for none (null or empty).</summary>
    private static string? Reason(string? reason) => string.IsNullOrEmpty(reason) ? null : reason;

    private void Write(Cell cell, CellState state, ClueRef? clue, string? reason)
    {
        Begin();
        if (!Contains(cell)) throw Violate("write.bounds", $"{cell} は盤面（{Width} × {Height}）の外です。", cell, new ArgumentOutOfRangeException(nameof(cell), cell, $"{cell} は盤面の外です。"));
        if (state is not (CellState.Black or CellState.White))
            throw Violate("write.state", $"{cell} を {state} にはできません。黒（Black）か白（White）だけを書けます。", cell, new InvalidOperationException($"{cell} を {state} にはできません。"));
        var current = Read(cell);
        if (current == state)
        {
            // Same value: a cell known before the call is recorded once as already known; one set by this call is ignored.
            if (Start[cell] == state && alreadyKnownCells.Add(Index(cell))) alreadyKnown.Add(new CellAssignment(cell, state));
            return;
        }
        if (current != CellState.Unknown)
            throw Violate("write.conflict", $"{cell} は既に {current} なので {state} にはできません。", cell, new InvalidOperationException($"{cell} は既に {current} です。"));
        cells[Index(cell)] = state;
        operations.Add(new CellOperation(cell, state, clue, Reason(reason)));
    }

    private void Begin()
    {
        if (closed) throw new InvalidOperationException("呼出しが終わった盤面には書き込めません。盤面や行・列を呼出しの外に保存しないでください。");
        if (Interruption is null && Violation is null && checkpoint() is { } stop) Interruption = stop;
        if (Interruption is not null) throw new OperationCanceledException(Interruption.Message);
        if (Violation is { } violation) throw new InvalidOperationException("この呼出しは不正な書込みで終了しています: " + violation.Message);
    }

    private Exception Violate(string code, string message, Cell? cell, Exception exception)
    {
        Violation ??= (code, message, cell);
        return exception;
    }

    /// <summary>A row or column of a <see cref="WorkingBoard"/>: reads and writes go to the board.</summary>
    internal sealed class WorkingLine(WorkingBoard board, IReadOnlyLine line) : ILine
    {
        public LineRef Id => line.Id;
        public Axis Axis => line.Axis;
        public int Index => line.Index;
        public int Length => line.Length;
        public int Count => line.Length;
        public IReadOnlyList<int> Clues => line.Clues;

        public CellState this[int position] => board[line.ToCell(position)];

        public CellState GetAnswer(int position) => this[position];

        public void SetAnswer(int position, CellState state, int clueIndex = -1, string? reason = null)
        {
            if ((uint)position >= (uint)Length)
            {
                board.Begin();
                throw board.Violate("write.bounds", $"{Describe(Id)}の位置 {position} はありません（0 ～ {Length - 1}）。", null,
                    new ArgumentOutOfRangeException(nameof(position), position, $"位置は 0 ～ {Length - 1} です。"));
            }
            var cell = line.ToCell(position);
            board.Write(cell, state, board.Clue(Id, clueIndex, cell), reason);
        }

        public Cell ToCell(int position) => line.ToCell(position);

        public string? GetTag(int position, int layer) => board.GetTag(line.ToCell(position), layer);

        public void SetTag(int position, int layer, string? tag, string? reason = null)
        {
            if ((uint)position >= (uint)Length)
            {
                board.Begin();
                throw board.Violate("write.bounds", $"{Describe(Id)}の位置 {position} はありません（0 ～ {Length - 1}）。", null,
                    new ArgumentOutOfRangeException(nameof(position), position, $"位置は 0 ～ {Length - 1} です。"));
            }
            board.SetTag(line.ToCell(position), layer, tag, reason);
        }

        public void ClearTags(int layer)
        {
            board.Begin();
            if ((uint)layer >= Board.LayerCount) throw board.Violate("tag.layer", $"レイヤー {layer} はありません。0 ～ {Board.LayerCount - 1} です。", null, new ArgumentOutOfRangeException(nameof(layer), layer, $"レイヤーは 0 ～ {Board.LayerCount - 1} です。"));
            for (var i = 0; i < Length; i++) board.SetTag(line.ToCell(i), layer, null);
        }

        public void ClearTags()
        {
            for (var layer = 0; layer < Board.LayerCount; layer++) ClearTags(layer);
        }

        public IEnumerator<CellState> GetEnumerator()
        {
            for (var i = 0; i < Length; i++) yield return this[i];
        }

        IEnumerator IEnumerable.GetEnumerator() => GetEnumerator();

        public override string ToString()
        {
            var symbols = string.Concat(this.Select(s => s switch { CellState.Black => '#', CellState.White => 'x', _ => '.' }));
            return $"{Id} [{string.Join(" ", Clues)}] {symbols}";
        }
    }

    internal static string Describe(LineRef line) => line.Axis == Axis.Row ? $"{line.Index + 1} 行目" : $"{line.Index + 1} 列目";
}
