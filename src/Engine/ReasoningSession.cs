using OekakiLogic.Api;

namespace OekakiLogic.Engine;

/// <summary>
/// 1 回の実行（Run）。標準方式 <c>priority-restart-v1</c> で推論を進める。
/// </summary>
/// <remarks>
/// <para>
/// 1 手ごとに、有効なプラグインを指定順に呼ぶ。最初に「新しいマスを含む形式上正しい一手」を返したプラグインの
/// その一手だけを受理し、列挙を破棄して盤面へ原子的に反映する。次の手は再び先頭のプラグインから調べる。
/// 全プラグインが新しいマスを返さなければ <see cref="RunStatus.Stalled"/>。
/// </para>
/// <para>
/// エンジンはヒントと既知の盤面以外からマスを確定しない。プラグインが 0 個なら盤面は決して変わらない。
/// 反映後は、新たに全マス確定した行・列だけをヒントと照合し、不一致なら <see cref="RunStatus.Contradiction"/>。
/// </para>
/// <para>このクラスはスレッドセーフではない。1 つの実行は 1 つのスレッド（Worker）から操作する。</para>
/// </remarks>
public sealed class ReasoningSession
{
    private readonly List<Step> steps = [];
    private readonly PluginStatistics[] statistics;
    private readonly TimeProvider time;
    private long computeTicks;

    /// <summary>問題の初期盤面から実行を始める。問題に不備があれば <see cref="RunStatus.InvalidInput"/> で始まる。</summary>
    public ReasoningSession(Puzzle puzzle, IEnumerable<PluginBinding> plugins, EngineOptions? options = null, TimeProvider? timeProvider = null)
        : this(puzzle, null, plugins, options, timeProvider) { }

    /// <summary>
    /// 指定した盤面から実行を始める（履歴からの分岐、手動で編集した盤面など）。
    /// 元の実行には影響しない。
    /// </summary>
    public ReasoningSession(Board start, IEnumerable<PluginBinding> plugins, EngineOptions? options = null, TimeProvider? timeProvider = null)
        : this(start?.Puzzle ?? throw new ArgumentNullException(nameof(start)), start, plugins, options, timeProvider) { }

    private ReasoningSession(Puzzle puzzle, Board? start, IEnumerable<PluginBinding> plugins, EngineOptions? options, TimeProvider? timeProvider)
    {
        ArgumentNullException.ThrowIfNull(puzzle);
        ArgumentNullException.ThrowIfNull(plugins);
        Puzzle = puzzle;
        Options = options ?? EngineOptions.Default;
        time = timeProvider ?? TimeProvider.System;
        Plugins = Array.AsReadOnly(plugins.ToArray());
        statistics = Plugins.Select(p => new PluginStatistics(p?.PluginId ?? "")).ToArray();
        Statistics = Array.AsReadOnly(statistics);
        Steps = steps.AsReadOnly();

        var issues = puzzle.Validate();
        if (issues.Count > 0)
        {
            Finish(new Termination(RunStatus.InvalidInput, "puzzle.invalid", "問題に構造上の不備があります。") { PuzzleIssues = issues });
            return;
        }
        if (CheckBindings() is { } invalidBinding)
        {
            Finish(invalidBinding);
            return;
        }
        if (CheckOptions() is { } invalidOptions)
        {
            Finish(invalidOptions);
            return;
        }
        InitialBoard = Board = start ?? Board.Create(puzzle);
        CheckBoard(InitialBoard.Lines.Select(l => l.Id));
    }

    /// <summary>問題。</summary>
    public Puzzle Puzzle { get; }

    /// <summary>有効なプラグイン（優先順）。</summary>
    public IReadOnlyList<PluginBinding> Plugins { get; }

    /// <summary>実行の制限。</summary>
    public EngineOptions Options { get; }

    /// <summary>開始時の盤面。入力異常（<see cref="RunStatus.InvalidInput"/>）のときだけ null。</summary>
    public Board? InitialBoard { get; }

    /// <summary>現在の盤面。入力異常のときだけ null。</summary>
    public Board? Board { get; private set; }

    /// <summary>現在の状態。</summary>
    public RunStatus Status { get; private set; } = RunStatus.Running;

    /// <summary>終了理由（終了していなければ null）。</summary>
    public Termination? Termination { get; private set; }

    /// <summary>受理した手（順序付き）。</summary>
    public IReadOnlyList<Step> Steps { get; }

    /// <summary>現在のリビジョン（受理した手数）。</summary>
    public int Revision => steps.Count;

    /// <summary>プラグインごとの統計（<see cref="Plugins"/> と同じ順）。</summary>
    public IReadOnlyList<PluginStatistics> Statistics { get; }

    /// <summary>プラグインの計算に使った合計時間。</summary>
    public TimeSpan ComputeTime => time.GetElapsedTime(0, computeTicks);

    /// <summary>一手だけ進める。終了済みなら何もせず現在の状態を返す。</summary>
    public StepOutcome Step(CancellationToken cancellationToken = default)
    {
        if (Status != RunStatus.Running) return new(Status, null, Termination);
        var board = Board!;
        if (Options.MaxSteps is { } maxSteps && steps.Count >= maxSteps)
            return Stop(new Termination(RunStatus.LimitReached, "limit.steps", $"手数の上限 {maxSteps} に達しました。"));

        for (var i = 0; i < Plugins.Count; i++)
        {
            if (cancellationToken.IsCancellationRequested)
                return Stop(new Termination(RunStatus.Cancelled, "cancelled", "停止操作により中断しました。"));
            if (RunTimeExceeded(0))
                return Stop(RunTimeout());

            var plugin = Plugins[i];
            var stats = statistics[i];
            var attempt = Evaluate(plugin, stats, board, cancellationToken, countForRun: true);
            if (attempt.Failure is { } failure) return Stop(failure);
            if (attempt.Check is not { IsProgress: true } check) continue;

            var step = new Step(steps.Count + 1, plugin.ToRef(), check.Changes, check.AlreadyKnown, check.Evidence!);
            Board = board.With(check.Changes);
            steps.Add(step);
            stats.AcceptedSteps++;
            stats.NewCells += check.Changes.Count;
            stats.NewFilled += check.Changes.Count(a => a.State == CellState.Filled);

            var touched = check.Changes
                .SelectMany(a => new[] { LineRef.Row(a.Cell.Y), LineRef.Column(a.Cell.X) })
                .Distinct()
                .OrderBy(l => l.Axis).ThenBy(l => l.Index);
            CheckBoard(touched);
            return new(Status, step, Termination);
        }
        return Stop(new Termination(RunStatus.Stalled, "stalled", "有効なプラグインをすべて試しましたが、新しく確定するマスはありませんでした。"));
    }

    /// <summary>終了状態になるまで進める。</summary>
    public RunStatus Run(CancellationToken cancellationToken = default)
    {
        while (Status == RunStatus.Running) Step(cancellationToken);
        return Status;
    }

    /// <summary>
    /// 指定したプラグインだけを現在の盤面で試す（Try selected）。盤面・履歴・状態は変えない。
    /// 実行に含まれていないプラグインも試せる。終了後の盤面でも試せる。
    /// </summary>
    public TrialResult Try(PluginBinding plugin, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(plugin);
        if (Board is null) throw new InvalidOperationException("入力異常の実行ではプラグインを試せません。");
        var attempt = Evaluate(plugin, new PluginStatistics(plugin.PluginId), Board, cancellationToken, countForRun: false);
        return new TrialResult(plugin.ToRef(), attempt.Check is { IsProgress: true } ? attempt.Check : null, attempt.Failure);
    }

    /// <summary>実行の記録（再生用）。終了前でも作れる。</summary>
    public RunTrace ToTrace() => new(
        Puzzle,
        InitialBoard,
        Plugins.Select(p => p.ToRef()).ToArray(),
        Options,
        Status,
        Termination,
        steps.ToArray());

    private Attempt Evaluate(PluginBinding plugin, PluginStatistics stats, Board board, CancellationToken cancellationToken, bool countForRun)
    {
        var started = time.GetTimestamp();
        using var callTimeout = Options.PerCallTimeLimit is { } limit ? new CancellationTokenSource(limit, time) : null;
        using var linked = callTimeout is null ? null : CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, callTimeout.Token);
        var call = new Call(plugin, stats, board, linked?.Token ?? cancellationToken, cancellationToken, started, countForRun);
        Attempt result;
        stats.Calls++;
        try
        {
            result = Enumerate(call);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            result = new(null, Fail(RunStatus.Cancelled, "cancelled", "停止操作により中断しました。", plugin));
        }
        catch (OperationCanceledException) when (callTimeout?.IsCancellationRequested == true)
        {
            result = new(null, Fail(RunStatus.Timeout, "timeout.call", "1 回の呼出しの時間制限を超えたため、プラグインが停止しました。", plugin));
        }
        catch (Exception ex)
        {
            result = new(null, PluginError("plugin.exception", ex, plugin, call.Index));
        }

        // Disposing runs the plugin's finally blocks, so it is part of the call and may fail as well.
        try
        {
            call.Enumerator?.Dispose();
        }
        catch (Exception ex) when (result.Failure is null)
        {
            result = new(null, PluginError("plugin.dispose", ex, plugin, call.Index));
        }
        catch (Exception)
        {
            // Keep the first failure.
        }

        var elapsed = time.GetTimestamp() - started;
        stats.Elapsed += time.GetElapsedTime(0, elapsed);
        if (countForRun) computeTicks += elapsed;
        return result;
    }

    private Attempt Enumerate(Call call)
    {
        var plugin = call.Plugin;
        var sequence = plugin.Algorithm.Infer(call.Board, call.Token);
        if (sequence is null)
            return new(null, Fail(RunStatus.InvalidDeduction, "plugin.null-sequence", "Infer が null を返しました。何もなければ空の列挙を返してください。", plugin));
        call.Enumerator = sequence.GetEnumerator();
        while (true)
        {
            if (call.UserToken.IsCancellationRequested)
                return new(null, Fail(RunStatus.Cancelled, "cancelled", "停止操作により中断しました。", plugin));
            if (!call.Enumerator.MoveNext())
                return new(new DeductionCheck(), null);
            call.Index++;
            var elapsed = time.GetTimestamp() - call.Started;
            if (Options.PerCallTimeLimit is { } perCall && time.GetElapsedTime(0, elapsed) > perCall)
                return new(null, Fail(RunStatus.Timeout, "timeout.call", $"1 回の呼出しの時間制限 {perCall.TotalMilliseconds:0} ms を超えました。", plugin));
            if (call.CountForRun && RunTimeExceeded(elapsed))
                return new(null, RunTimeout() with { PluginId = plugin.PluginId });
            if (call.Index >= Options.MaxDeductionsPerCall)
                return new(null, Fail(RunStatus.LimitReached, "limit.deductions-per-call",
                    $"1 回の呼出しで調べる推論の上限 {Options.MaxDeductionsPerCall} 件に達しました。", plugin));
            call.Statistics.ExaminedDeductions++;

            var check = DeductionChecker.Check(call.Board, call.Enumerator.Current);
            if (check.Error is { } error)
                return new(null, Fail(RunStatus.InvalidDeduction, error.Code, error.Message, plugin) with { DeductionIndex = call.Index, Cell = error.Cell });
            if (check.IsProgress) return new(check, null);
        }
    }

    private static Termination PluginError(string code, Exception ex, PluginBinding plugin, int index)
    {
        var root = ex.GetBaseException();
        return Fail(RunStatus.PluginError, code, root.Message, plugin) with
        {
            ExceptionType = root.GetType().FullName,
            DeductionIndex = index >= 0 ? index : null,
        };
    }

    private Termination? CheckBindings()
    {
        var ids = new HashSet<string>(StringComparer.Ordinal);
        foreach (var plugin in Plugins)
        {
            if (plugin is null)
                return new(RunStatus.InvalidInput, "plugin.null", "プラグインの一覧に null が含まれています。");
            if (string.IsNullOrWhiteSpace(plugin.PluginId) || string.IsNullOrWhiteSpace(plugin.Version))
                return new(RunStatus.InvalidInput, "plugin.id", "プラグイン ID と版を指定してください。");
            if (plugin.Algorithm is null)
                return new(RunStatus.InvalidInput, "plugin.instance", $"{plugin.PluginId} のインスタンスがありません。") { PluginId = plugin.PluginId };
            if (!ids.Add(plugin.PluginId))
                return new(RunStatus.InvalidInput, "plugin.duplicate", $"{plugin.PluginId} が複数回指定されています。") { PluginId = plugin.PluginId };
        }
        return null;
    }

    private Termination? CheckOptions()
    {
        if (Options.MaxSteps is < 0)
            return new(RunStatus.InvalidInput, "options.max-steps", "手数の上限は 0 以上にしてください。");
        if (Options.MaxDeductionsPerCall < 1)
            return new(RunStatus.InvalidInput, "options.max-deductions", "1 回の呼出しで調べる推論の上限は 1 以上にしてください。");
        if (Options.PerCallTimeLimit is { } call && call <= TimeSpan.Zero || Options.RunTimeLimit is { } run && run <= TimeSpan.Zero)
            return new(RunStatus.InvalidInput, "options.time-limit", "時間制限は正の値にしてください。");
        return null;
    }

    private void CheckBoard(IEnumerable<LineRef> lines)
    {
        var violations = ClueCheck.FindViolations(Board!, lines);
        if (violations.Count > 0)
        {
            Finish(new Termination(RunStatus.Contradiction, "contradiction.line",
                $"確定した {string.Join("、", violations.Select(Describe))} がヒントと一致しません。") { Lines = violations });
        }
        else if (Board!.IsComplete)
        {
            // Every line is complete here; re-check all of them so SOLVED never depends on incremental bookkeeping.
            var all = ClueCheck.FindViolations(Board);
            Finish(all.Count == 0
                ? new Termination(RunStatus.Solved, "solved", "全マスが確定し、すべてのヒントと一致しました。")
                : new Termination(RunStatus.Contradiction, "contradiction.line", "完成した盤面がヒントと一致しません。") { Lines = all });
        }
    }

    private bool RunTimeExceeded(long pending) =>
        Options.RunTimeLimit is { } limit && time.GetElapsedTime(0, computeTicks + pending) > limit;

    private Termination RunTimeout() =>
        new(RunStatus.Timeout, "timeout.run", $"実行全体の時間制限 {Options.RunTimeLimit!.Value.TotalMilliseconds:0} ms に達しました。");

    private static Termination Fail(RunStatus status, string code, string message, PluginBinding plugin) =>
        new(status, code, message) { PluginId = plugin.PluginId };

    private StepOutcome Stop(Termination termination)
    {
        Finish(termination);
        return new(Status, null, Termination);
    }

    private void Finish(Termination termination)
    {
        Status = termination.Status;
        Termination = termination;
    }

    private static string Describe(LineRef line) => line.Axis == Axis.Row ? $"{line.Index + 1} 行目" : $"{line.Index + 1} 列目";

    private sealed record Attempt(DeductionCheck? Check, Termination? Failure);

    private sealed class Call(
        PluginBinding plugin, PluginStatistics statistics, Board board,
        CancellationToken token, CancellationToken userToken, long started, bool countForRun)
    {
        public PluginBinding Plugin { get; } = plugin;
        public PluginStatistics Statistics { get; } = statistics;
        public Board Board { get; } = board;
        public CancellationToken Token { get; } = token;
        public CancellationToken UserToken { get; } = userToken;
        public long Started { get; } = started;
        public bool CountForRun { get; } = countForRun;
        public IEnumerator<Deduction>? Enumerator { get; set; }
        public int Index { get; set; } = -1;
    }
}

/// <summary><see cref="ReasoningSession.Try"/> の結果。盤面には反映されていない。</summary>
/// <param name="Plugin">試したプラグイン。</param>
/// <param name="Deduction">受理されるはずだった一手（なければ null）。</param>
/// <param name="Failure">異常（なければ null）。</param>
public sealed record TrialResult(PluginRef Plugin, DeductionCheck? Deduction, Termination? Failure);
