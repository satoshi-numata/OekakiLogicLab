using OekakiLogic.Api;

namespace OekakiLogic.Engine;

/// <summary>The system completion policy checks completed lines against their clues.</summary>
public sealed class BasicCompletion : CompletionPlugin
{
    /// <inheritdoc/>
    public override CompletionStatus Check(IReadOnlyBoard board, CancellationToken cancellationToken)
    {
        bool complete = true;
        foreach (var line in board.Lines)
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (!ClueCheck.IsComplete(line)) complete = false;
            else if (!ClueCheck.Matches(line)) return CompletionStatus.Contradiction;
        }
        return complete ? CompletionStatus.Complete : CompletionStatus.Incomplete;
    }
}

/// <summary>Try deductions in configured priority order, restarting after an accepted step.</summary>
public sealed class BasicStrategy : StrategyPlugin
{
    /// <inheritdoc/>
    public override string? SelectNext(IReadOnlyBoard board, IReadOnlyList<string> remaining, CancellationToken cancellationToken)
        => remaining.Count == 0 ? null : remaining[0];
}

/// <summary>Names used in version records, run traces and the compiler/execution boundary.</summary>
public static class PluginRoles
{
    /// <summary>A type must implement exactly one of the three roles.</summary>
    public static string? Of(Type type)
    {
        var deduction = typeof(IAlgorithm).IsAssignableFrom(type);
        var completion = typeof(ICompletionPlugin).IsAssignableFrom(type);
        var strategy = typeof(IStrategyPlugin).IsAssignableFrom(type);
        return (deduction, completion, strategy) switch {
            (true, false, false) => "deduction", (false, true, false) => "completion",
            (false, false, true) => "strategy", _ => null
        };
    }

    /// <summary>
    /// The unit of a Deduction: "line" for <see cref="LineDeductionPlugin"/>, "board" for <see cref="BoardDeductionPlugin"/>
    /// and for API v1 classes that implement <see cref="IAlgorithm"/> directly. Null for other roles, and for an API v2
    /// class built on <see cref="DeductionPlugin"/> itself, which API v3 no longer accepts.
    /// </summary>
    public static string? UnitOf(Type type) =>
        Of(type) != "deduction" ? null
        : typeof(LineDeductionPlugin).IsAssignableFrom(type) ? "line"
        : typeof(BoardDeductionPlugin).IsAssignableFrom(type) || !typeof(DeductionPlugin).IsAssignableFrom(type) ? "board"
        : null;
}
