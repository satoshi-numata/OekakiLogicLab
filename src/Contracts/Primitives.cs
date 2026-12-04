using System;

namespace OekakiLogic.Api;

/// <summary>公開 API の版。破壊的変更のたびに増やし、プラグインの manifest に記録する。</summary>
public static class PluginApi
{
    /// <summary>この Contracts が提供する API の版。</summary>
    public const int Version = 1;
}

/// <summary>マスの状態。推論中の正常な遷移は <see cref="Unknown"/> から <see cref="Filled"/> または <see cref="Empty"/> への一方向だけ。</summary>
public enum CellState : byte
{
    /// <summary>未確定。</summary>
    Unknown = 0,
    /// <summary>黒（塗る）。</summary>
    Filled = 1,
    /// <summary>白（塗らない、× で表示）。</summary>
    Empty = 2,
}

/// <summary>行か列か。</summary>
public enum Axis : byte
{
    /// <summary>行（横一列）。Index は Y。</summary>
    Row = 0,
    /// <summary>列（縦一列）。Index は X。</summary>
    Column = 1,
}

/// <summary>マスの座標。0 始まりで、X は列番号（左から）、Y は行番号（上から）。</summary>
public readonly record struct Cell(int X, int Y)
{
    /// <inheritdoc/>
    public override string ToString() => $"({X}, {Y})";
}

/// <summary>行または列の参照。行なら Index は Y、列なら Index は X。</summary>
public readonly record struct LineRef(Axis Axis, int Index)
{
    /// <summary>Y 行目（0 始まり）を指す。</summary>
    public static LineRef Row(int y) => new(Axis.Row, y);

    /// <summary>X 列目（0 始まり）を指す。</summary>
    public static LineRef Column(int x) => new(Axis.Column, x);

    /// <summary>この行・列の position 番目（0 始まり、左から右・上から下）のマス。</summary>
    public Cell CellAt(int position) => Axis switch
    {
        Axis.Row => new Cell(position, Index),
        Axis.Column => new Cell(Index, position),
        _ => throw new InvalidOperationException($"未定義の Axis: {Axis}"),
    };

    /// <inheritdoc/>
    public override string ToString() => Axis == Axis.Row ? $"row {Index}" : $"column {Index}";
}

/// <summary>1 マスへの確定。State は <see cref="CellState.Filled"/> か <see cref="CellState.Empty"/>。</summary>
public readonly record struct CellAssignment(Cell Cell, CellState State)
{
    /// <summary>座標を直接指定して作る。</summary>
    public CellAssignment(int x, int y, CellState state) : this(new Cell(x, y), state) { }

    /// <inheritdoc/>
    public override string ToString() => $"{Cell} = {State}";
}
