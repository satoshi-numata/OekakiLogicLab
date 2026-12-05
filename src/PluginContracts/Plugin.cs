namespace OekakiLogic.Api;

/// <summary>Common base for authored plugins. The original API assembly stays binary-identical for rebuilding v1 records.</summary>
public abstract class Plugin
{
    public const int ApiVersion = 2;
}

public interface IDeductionPlugin : IAlgorithm { }

public abstract class DeductionPlugin : Plugin, IDeductionPlugin
{
    public abstract IEnumerable<Deduction> Infer(IReadOnlyBoard board, CancellationToken cancellationToken);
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
