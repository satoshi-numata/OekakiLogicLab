using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;

namespace OekakiLogic.Api;

/// <summary>
/// 問題の不変な制約（サイズ・行列ヒント・初期マス）。識別子や出典などのメタデータは保存形式側で持つ。
/// </summary>
/// <remarks>
/// 構造上の不備があっても生成はできる。不備は <see cref="Validate"/> で一覧でき、
/// <see cref="Board.Create(Puzzle)"/> は不備のある問題を受け付けない。
/// </remarks>
public sealed class Puzzle
{
    /// <summary>行数・列数の上限（設計書 4.1 の提案値）。</summary>
    public const int MaxDimension = 100;

    private IReadOnlyList<PuzzleIssue>? issues;

    /// <summary>問題を作る。引数のコレクションは複製され、後から変更しても影響しない。</summary>
    /// <param name="width">列数。</param>
    /// <param name="height">行数。</param>
    /// <param name="rowClues">各行のヒント（上から）。空の列挙は黒マスなし。</param>
    /// <param name="columnClues">各列のヒント（左から）。</param>
    /// <param name="initialCells">問題設定上の初期確定マス。省略時はなし。</param>
    public Puzzle(
        int width,
        int height,
        IEnumerable<IEnumerable<int>> rowClues,
        IEnumerable<IEnumerable<int>> columnClues,
        IEnumerable<CellAssignment>? initialCells = null)
    {
        ArgumentNullException.ThrowIfNull(rowClues);
        ArgumentNullException.ThrowIfNull(columnClues);
        Width = width;
        Height = height;
        RowClues = Freeze(rowClues, nameof(rowClues));
        ColumnClues = Freeze(columnClues, nameof(columnClues));
        InitialCells = Array.AsReadOnly<CellAssignment>(initialCells is null ? [] : [.. initialCells]);
    }

    /// <summary>列数。</summary>
    public int Width { get; }

    /// <summary>行数。</summary>
    public int Height { get; }

    /// <summary>各行のヒント（上から）。</summary>
    public IReadOnlyList<IReadOnlyList<int>> RowClues { get; }

    /// <summary>各列のヒント（左から）。</summary>
    public IReadOnlyList<IReadOnlyList<int>> ColumnClues { get; }

    /// <summary>初期確定マス。</summary>
    public IReadOnlyList<CellAssignment> InitialCells { get; }

    /// <summary>構造上の不備がないか。</summary>
    public bool IsValid => Validate().Count == 0;

    /// <summary>指定した行・列のヒント。</summary>
    public IReadOnlyList<int> GetClues(LineRef line) => line.Axis switch
    {
        Axis.Row => RowClues[line.Index],
        Axis.Column => ColumnClues[line.Index],
        _ => throw new ArgumentOutOfRangeException(nameof(line), line, "未定義の Axis です。"),
    };

    /// <summary>
    /// 構造上の不備を列挙する。解の存在は判定しない（行・列ヒントの黒マス総数の一致だけは確認する）。
    /// </summary>
    public IReadOnlyList<PuzzleIssue> Validate() => issues ??= Array.AsReadOnly(FindIssues().ToArray());

    /// <summary>不備があれば <see cref="PuzzleException"/> を投げる。</summary>
    public void EnsureValid()
    {
        var found = Validate();
        if (found.Count > 0) throw new PuzzleException(found);
    }

    private List<PuzzleIssue> FindIssues()
    {
        var found = new List<PuzzleIssue>();
        if (Width is < 1 or > MaxDimension)
            found.Add(new("size.width", $"列数 {Width} は 1 ～ {MaxDimension} の範囲外です。"));
        if (Height is < 1 or > MaxDimension)
            found.Add(new("size.height", $"行数 {Height} は 1 ～ {MaxDimension} の範囲外です。"));
        if (RowClues.Count != Height)
            found.Add(new("clues.row-count", $"行ヒントが {RowClues.Count} 本あります。行数 {Height} と一致させてください。"));
        if (ColumnClues.Count != Width)
            found.Add(new("clues.column-count", $"列ヒントが {ColumnClues.Count} 本あります。列数 {Width} と一致させてください。"));

        long rowTotal = CheckLines(found, Axis.Row, RowClues, Width);
        long columnTotal = CheckLines(found, Axis.Column, ColumnClues, Height);
        if (found.Count == 0 && rowTotal != columnTotal)
            found.Add(new("clues.total", $"行ヒントの黒マス合計 {rowTotal} と列ヒントの合計 {columnTotal} が一致しません。"));

        var seen = new HashSet<Cell>();
        foreach (var (cell, state) in InitialCells)
        {
            if (state is not (CellState.Filled or CellState.Empty))
                found.Add(new("initial.state", $"初期マス {cell} の状態 {state} は使えません。黒か白を指定してください。") { Cell = cell });
            if ((uint)cell.X >= (uint)Math.Max(Width, 0) || (uint)cell.Y >= (uint)Math.Max(Height, 0))
                found.Add(new("initial.bounds", $"初期マス {cell} は盤面の外です。") { Cell = cell });
            else if (!seen.Add(cell))
                found.Add(new("initial.duplicate", $"初期マス {cell} が重複しています。") { Cell = cell });
        }
        return found;
    }

    private static long CheckLines(List<PuzzleIssue> found, Axis axis, IReadOnlyList<IReadOnlyList<int>> lines, int length)
    {
        long total = 0;
        for (var i = 0; i < lines.Count; i++)
        {
            var line = new LineRef(axis, i);
            long used = 0;
            var ok = true;
            foreach (var clue in lines[i])
            {
                if (clue < 1)
                {
                    found.Add(new("clue.value", $"{Label(line)}のヒント {clue} は 1 以上の整数にしてください（空ヒントは空の並び）。") { Line = line });
                    ok = false;
                }
                used += clue;
                total += clue;
            }
            used += Math.Max(lines[i].Count - 1, 0);
            if (ok && length >= 1 && used > length)
                found.Add(new("clue.length", $"{Label(line)}のヒントには最低 {used} マス必要ですが、長さは {length} です。") { Line = line });
        }
        return total;
    }

    private static string Label(LineRef line) => line.Axis == Axis.Row ? $"{line.Index + 1} 行目" : $"{line.Index + 1} 列目";

    private static ReadOnlyCollection<IReadOnlyList<int>> Freeze(IEnumerable<IEnumerable<int>> source, string name)
    {
        var result = new List<IReadOnlyList<int>>();
        foreach (var clues in source)
        {
            if (clues is null) throw new ArgumentException("ヒントの並びに null を含められません。", name);
            result.Add(Array.AsReadOnly<int>([.. clues]));
        }
        return result.AsReadOnly();
    }
}

/// <summary>問題の構造上の不備。</summary>
/// <param name="Code">機械判定用のコード（例: <c>clue.length</c>）。</param>
/// <param name="Message">人間向けの説明。</param>
public sealed record PuzzleIssue(string Code, string Message)
{
    /// <summary>関係する行・列（あれば）。</summary>
    public LineRef? Line { get; init; }

    /// <summary>関係するマス（あれば）。</summary>
    public Cell? Cell { get; init; }
}

/// <summary>構造上の不備がある問題を盤面にしようとした。</summary>
public sealed class PuzzleException : Exception
{
    /// <summary>不備の一覧から作る。</summary>
    public PuzzleException(IReadOnlyList<PuzzleIssue> issues)
        : base("問題に構造上の不備があります: " + string.Join(" / ", Messages(issues)))
    {
        Issues = issues;
    }

    /// <summary>不備の一覧。</summary>
    public IReadOnlyList<PuzzleIssue> Issues { get; }

    private static IEnumerable<string> Messages(IReadOnlyList<PuzzleIssue> issues)
    {
        foreach (var issue in issues) yield return issue.Message;
    }
}
