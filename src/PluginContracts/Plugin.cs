namespace OekakiLogic.Api;

/// <summary>Common base for authored plugins. The original API assembly stays binary-identical for rebuilding v1 records.</summary>
public abstract class Plugin
{
    /// <summary>
    /// 3: a Deduction is written as <see cref="BoardDeductionPlugin"/> or <see cref="LineDeductionPlugin"/>;
    /// <see cref="DeductionPlugin"/> can no longer be inherited directly (API v2 sources do not compile).
    /// </summary>
    public const int ApiVersion = 3;

    /// <summary>
    /// A short text on what this plugin does, shown in the studio and on the Solve page. The app calls it once after each
    /// successful compile (in the execution Worker). Override it to describe the plugin.
    /// </summary>
    public virtual string Describe() => "このプラグインの特徴";
}

public interface IDeductionPlugin : IAlgorithm { }

/// <summary>
/// The common base of the two Deduction units. Inherit <see cref="BoardDeductionPlugin"/> (reads the whole board) or
/// <see cref="LineDeductionPlugin"/> (reads one row or column at a time); this class cannot be inherited directly.
/// </summary>
public abstract class DeductionPlugin : Plugin, IDeductionPlugin
{
    private protected DeductionPlugin() { }

    public abstract IEnumerable<Deduction> Infer(IReadOnlyBoard board, CancellationToken cancellationToken);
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
    public abstract IEnumerable<Deduction> InferLine(IReadOnlyLine line, CancellationToken cancellationToken);

    /// <summary>Calls <see cref="InferLine"/> for each line in <see cref="IReadOnlyBoard.Lines"/> order (rows, then columns).</summary>
    public sealed override IEnumerable<Deduction> Infer(IReadOnlyBoard board, CancellationToken cancellationToken)
    {
        foreach (var line in board.Lines)
            foreach (var deduction in InferLine(line, cancellationToken) ?? [])
                yield return deduction;
    }
}

public enum CompletionStatus { Incomplete, Complete, Contradiction }

public interface ICompletionPlugin
{
    CompletionStatus Check(IReadOnlyBoard board, CancellationToken cancellationToken);
}

public abstract class CompletionPlugin : Plugin, ICompletionPlugin
{
    public abstract CompletionStatus Check(IReadOnlyBoard board, CancellationToken cancellationToken);
}

public interface IStrategyPlugin
{
    /// <summary>Select an ID from the untried deductions in configured order, or return null to stop on this board.</summary>
    string? SelectNext(IReadOnlyBoard board, IReadOnlyList<string> remaining, CancellationToken cancellationToken);
}

public abstract class StrategyPlugin : Plugin, IStrategyPlugin
{
    public abstract string? SelectNext(IReadOnlyBoard board, IReadOnlyList<string> remaining, CancellationToken cancellationToken);
}
