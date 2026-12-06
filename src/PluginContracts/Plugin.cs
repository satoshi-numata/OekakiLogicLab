namespace OekakiLogic.Api;

/// <summary>Common base for authored plugins. The original API assembly stays binary-identical for rebuilding v1 records.</summary>
public abstract class Plugin
{
    /// <summary>
    /// 3: a Deduction is written as <see cref="BoardDeductionPlugin"/> or <see cref="LineDeductionPlugin"/>;
    /// <see cref="DeductionPlugin"/> can no longer be inherited directly (API v2 sources do not compile).
    /// 4: no plugin method takes a CancellationToken (<see cref="DeductionPlugin.Infer"/>, <see cref="LineDeductionPlugin.InferLine"/>,
    /// <see cref="CompletionPlugin.Check"/>, <see cref="StrategyPlugin.SelectNext"/>); a plugin that cannot go on throws an exception. Only this version is supported: builds of earlier versions do not
    /// load and must be rewritten and compiled again.
    /// </summary>
    public const int ApiVersion = 4;

    /// <summary>
    /// A short text on what this plugin does, shown in the studio and on the Solve page. The app calls it once after each
    /// successful compile (in the execution Worker). Override it to describe the plugin.
    /// </summary>
    public virtual string Describe() => "このプラグインの特徴";
}

/// <summary>The Deduction role. Plugins inherit <see cref="BoardDeductionPlugin"/> or <see cref="LineDeductionPlugin"/>.</summary>
public interface IDeductionPlugin
{
    IEnumerable<Deduction> Infer(IReadOnlyBoard board);
}

/// <summary>
/// The common base of the two Deduction units. Inherit <see cref="BoardDeductionPlugin"/> (reads the whole board) or
/// <see cref="LineDeductionPlugin"/> (reads one row or column at a time); this class cannot be inherited directly.
/// </summary>
public abstract class DeductionPlugin : Plugin, IDeductionPlugin
{
    private protected DeductionPlugin() { }

    /// <summary>
    /// Lists what the board allows to be deduced, in the order to try. When the plugin cannot go on (a broken assumption
    /// of its own), it throws, typically <see cref="InvalidOperationException"/>; the engine ends the run as PLUGIN_ERROR
    /// and records the exception. Stopping and time limits are the engine's: it stops between yielded deductions.
    /// </summary>
    public abstract IEnumerable<Deduction> Infer(IReadOnlyBoard board);
}

/// <summary>A Deduction that reads the whole board and may relate several rows and columns.</summary>
public abstract class BoardDeductionPlugin : DeductionPlugin
{
}

/// <summary>
/// A Deduction that reads one row or column at a time: <see cref="InferLine"/> sees only that line's clues and cells,
/// and may only assign cells of that line. The engine calls it for every row (top to bottom), then every column
/// (left to right); an assignment outside the line ends the run as INVALID_DEDUCTION (deduction.outside-line).
/// </summary>
public abstract class LineDeductionPlugin : DeductionPlugin
{
    /// <summary>Lists what this line allows to be deduced. Problems are reported by throwing, as for <see cref="DeductionPlugin.Infer"/>.</summary>
    public abstract IEnumerable<Deduction> InferLine(IReadOnlyLine line);

    /// <summary>Calls <see cref="InferLine"/> for each line in <see cref="IReadOnlyBoard.Lines"/> order (rows, then columns).</summary>
    public sealed override IEnumerable<Deduction> Infer(IReadOnlyBoard board)
    {
        foreach (var line in board.Lines)
            foreach (var deduction in InferLine(line) ?? [])
                yield return deduction;
    }
}

public enum CompletionStatus { Incomplete, Complete, Contradiction }

public interface ICompletionPlugin
{
    CompletionStatus Check(IReadOnlyBoard board);
}

public abstract class CompletionPlugin : Plugin, ICompletionPlugin
{
    /// <summary>Judges the board. Problems are reported by throwing, as for <see cref="DeductionPlugin.Infer"/>.</summary>
    public abstract CompletionStatus Check(IReadOnlyBoard board);
}

public interface IStrategyPlugin
{
    /// <summary>Select an ID from the untried deductions in configured order, or return null to stop on this board.</summary>
    string? SelectNext(IReadOnlyBoard board, IReadOnlyList<string> remaining);
}

public abstract class StrategyPlugin : Plugin, IStrategyPlugin
{
    /// <summary>Selects the next Deduction. Problems are reported by throwing, as for <see cref="DeductionPlugin.Infer"/>.</summary>
    public abstract string? SelectNext(IReadOnlyBoard board, IReadOnlyList<string> remaining);
}
