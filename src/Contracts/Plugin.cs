using System.Collections.Generic;
using System.Threading;

namespace OekakiLogic.Api;

/// <summary>
/// 推論ルール（プラグイン）。盤面を読み、論理的に導ける確定を <see cref="Deduction"/> として列挙する。
/// </summary>
/// <remarks>
/// <list type="bullet">
/// <item>入力盤面は読み取り専用で、変更できない。結果は戻り値でのみ伝える。</item>
/// <item>時刻・乱数・ネットワーク・ファイル・他プラグインの状態に依存しない。同じ盤面には同じ列挙を返す。</item>
/// <item>エンジンは最初の「新しいマスを含む一手」だけを受理して列挙を打ち切り、盤面更新後に改めて呼び直す。
/// そのため、一度の呼出しで連鎖的に推論を進める必要はない。</item>
/// <item>長い処理では CancellationToken を確認する。</item>
/// </list>
/// </remarks>
public interface IAlgorithm
{
    /// <summary>盤面から導ける推論を、試したい順に列挙する。何も導けなければ空の列挙を返す。</summary>
    /// <param name="board">現在の盤面（読み取り専用）。</param>
    /// <param name="cancellationToken">停止要求。</param>
    IEnumerable<Deduction> Infer(IReadOnlyBoard board, CancellationToken cancellationToken);
}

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
