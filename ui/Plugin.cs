using System.Collections.Generic;
using System.Threading;
using OekakiLogic.Api;

// 推論プラグインのひな形。このままでは何も推論しないので、実行すると STALLED（手詰まり）になる。
public sealed class MyAlgorithm : IAlgorithm
{
    public IEnumerable<Deduction> Infer(IReadOnlyBoard board, CancellationToken ct)
    {
        foreach (var line in board.Lines)
        {
            ct.ThrowIfCancellationRequested();
            // 自分の推論を書く。成立したときだけ yield return する。例:
            // yield return new Deduction([line.Assign(0, CellState.Empty)], Evidence.FromLine(line.Id, "理由"));
        }
        yield break;
    }
}
