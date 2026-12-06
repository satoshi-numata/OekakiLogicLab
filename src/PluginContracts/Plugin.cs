namespace OekakiLogic.Api;

/// <summary>Common base for authored plugins.</summary>
public abstract class Plugin
{
    /// <summary>
    /// 10: <see cref="Log"/> records a message for the person (shown with the step, never read by the engine).
    /// 9: the Deduction methods are named <see cref="DeductionPlugin.Deduce"/> and <see cref="LineDeductionPlugin.DeduceLine"/>
    /// (Infer and InferLine before). 8: the reason of a write is the last argument of SetAnswer and SetTag.
    /// 5: a Deduction writes into the board it is given instead of returning deductions:
    /// <see cref="DeductionPlugin.Deduce"/> takes an <see cref="IBoard"/> and <see cref="LineDeductionPlugin.DeduceLine"/> an
    /// <see cref="ILine"/>, both return nothing. Cells are set through the indexers, and each cell has
    /// <see cref="Board.LayerCount"/> layers of string tags that stay on the board across calls. Each call that changes the
    /// board is one step. No plugin method takes a CancellationToken; a plugin that cannot go on throws an exception.
    /// Only this version is supported: builds of earlier versions do not load and must be rewritten and compiled again.
    /// </summary>
    public const int ApiVersion = 10;

    /// <summary>
    /// A short text on what this plugin does, shown in the studio and on the Solve page. The app calls it once after each
    /// successful compile (in the execution Worker). Override it to describe the plugin.
    /// </summary>
    public virtual string Describe() => "このプラグインの特徴";

    /// <summary>
    /// 実行中のメッセージを記録する（デバッグ用のログ）。Deduce・DeduceLine・Check・SelectNext の呼出し中に書いたものが、
    /// その手のログとして履歴とスタジオの実行結果に表示される。盤面を変えた呼出しでなくても、例外で終わった呼出しでも残る。
    /// マスやタグには何も影響せず、エンジンはログを読まない。呼出しの外（コンストラクター・Describe など）で書いたものは捨てる。
    /// 1 件は 2000 文字まで（超えた分は省く）、一手あたり 1000 件まで。
    /// </summary>
    protected void Log(string message) => LogSink?.Invoke(message ?? "");

    /// <summary>Where <see cref="Log"/> writes during a call (set by the engine; null outside calls).</summary>
    internal Action<string>? LogSink { get; set; }
}

/// <summary>The Deduction role. Plugins inherit <see cref="BoardDeductionPlugin"/> or <see cref="LineDeductionPlugin"/>.</summary>
public interface IDeductionPlugin
{
    void Deduce(IBoard board);
}

/// <summary>
/// The common base of the two Deduction units. Inherit <see cref="BoardDeductionPlugin"/> (reads the whole board) or
/// <see cref="LineDeductionPlugin"/> (reads one row or column at a time); this class cannot be inherited directly.
/// </summary>
public abstract class DeductionPlugin : Plugin, IDeductionPlugin
{
    private protected DeductionPlugin() { }

    /// <summary>
    /// Deduces on the board: sets cells to black or white and writes tags. What it wrote becomes one step when it returns
    /// (a call that changes nothing is not a step). When the plugin cannot go on (a broken assumption of its own), it
    /// throws, typically <see cref="InvalidOperationException"/>; the engine ends the run as PLUGIN_ERROR, records the
    /// exception and discards what the call wrote.
    /// </summary>
    public abstract void Deduce(IBoard board);
}

/// <summary>A Deduction that reads the whole board and may relate several rows and columns.</summary>
public abstract class BoardDeductionPlugin : DeductionPlugin
{
}

/// <summary>
/// A Deduction that reads one row or column at a time: <see cref="DeduceLine"/> sees only that line's clues, cells and
/// tags, and may only write to that line. The engine calls it for every row (top to bottom), then every column
/// (left to right); each call that changes the line is one step.
/// </summary>
public abstract class LineDeductionPlugin : DeductionPlugin
{
    /// <summary>Deduces on one line. Problems are reported by throwing, as for <see cref="DeductionPlugin.Deduce"/>.</summary>
    public abstract void DeduceLine(ILine line);

    /// <summary>Calls <see cref="DeduceLine"/> for each line in <see cref="IBoard.Lines"/> order (rows, then columns).</summary>
    public sealed override void Deduce(IBoard board)
    {
        foreach (var line in board.Lines) DeduceLine(line);
    }
}

public enum CompletionStatus { Incomplete, Complete, Contradiction }

public interface ICompletionPlugin
{
    CompletionStatus Check(IReadOnlyBoard board);
}

public abstract class CompletionPlugin : Plugin, ICompletionPlugin
{
    /// <summary>Judges the board. Problems are reported by throwing, as for <see cref="DeductionPlugin.Deduce"/>.</summary>
    public abstract CompletionStatus Check(IReadOnlyBoard board);
}

public interface IStrategyPlugin
{
    /// <summary>Select an ID from the untried deductions in configured order, or return null to stop on this board.</summary>
    string? SelectNext(IReadOnlyBoard board, IReadOnlyList<string> remaining);
}

public abstract class StrategyPlugin : Plugin, IStrategyPlugin
{
    /// <summary>Selects the next Deduction. Problems are reported by throwing, as for <see cref="DeductionPlugin.Deduce"/>.</summary>
    public abstract string? SelectNext(IReadOnlyBoard board, IReadOnlyList<string> remaining);
}
