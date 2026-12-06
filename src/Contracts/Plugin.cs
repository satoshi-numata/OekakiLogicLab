using System.Collections.Generic;

namespace OekakiLogic.Api;

/// <summary>
/// 推論一手。同一の根拠に基づく 1 個以上の確定のまとまり。
/// </summary>
/// <param name="Assignments">確定するマス。1 件以上。同じマスを重複させない。既に同じ値のマスを含めてもよい（進捗には数えない）。</param>
/// <param name="Evidence">根拠。</param>
public sealed record Deduction(IReadOnlyList<CellAssignment> Assignments, Evidence Evidence);

/// <summary>推論の根拠。画面表示と記録に使う。論理的な正しさの証明ではない。</summary>
/// <param name="Cells">根拠として参照したマス（強調表示用）。なければ空。</param>
/// <param name="Lines">根拠として参照した行・列。なければ空。</param>
/// <param name="Explanation">人間向けの説明。</param>
public sealed record Evidence(IReadOnlyList<Cell> Cells, IReadOnlyList<LineRef> Lines, string Explanation)
{
    /// <summary>1 本の行・列だけを根拠とする場合の簡略形。</summary>
    public static Evidence FromLine(LineRef line, string explanation) => new([], [line], explanation);
}
