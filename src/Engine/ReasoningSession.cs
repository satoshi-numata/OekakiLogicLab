using OekakiLogic.Api;

namespace OekakiLogic.Engine;

/// <summary>
/// 1 回の実行（Run）。標準方式 <c>priority-restart-v1</c> で推論を進める。
/// </summary>
/// <remarks>
/// <para>
/// 1 手ごとに、有効なプラグインを指定順に呼ぶ。プラグインは書込み用の盤面（ライン単位なら 1 本の行・列）に
/// マスの確定やタグを書く。盤面を変えた最初の呼出し（ライン単位なら 1 本の DeduceLine）を一手として受理し、
/// 書いた内容を盤面へ原子的に反映する。次の手は再び先頭のプラグイン（先頭の行）から調べる。
/// 盤面を変えるのは、マスの確定か、最後にマスが確定してから一度も現れていないタグの状態への変化だけ。
/// 全プラグインが盤面を変えなければ <see cref="RunStatus.Stalled"/>。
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
    private readonly Dictionary<string, int> deductionIndices = new(StringComparer.Ordinal);
    // Tag states seen since the last cell change. A call that only brings the tags back to one of them is no progress,
    // so plugins that toggle tags cannot loop forever.
    private readonly HashSet<string> tagStates = new(StringComparer.Ordinal);
    private long computeTicks;
    private bool checkStartOnFirstStep;
    private readonly IReadOnlyList<PluginBinding> bindings;
    private PluginBinding completion = new("BasicCompletion", "1", new BasicCompletion());
    private PluginBinding strategy = new("BasicStrategy", "1", new BasicStrategy());
    // A line puzzle (LineRun): only this line is shown to the line-unit plugin, and only it is checked against its clues.
    private readonly LineRef? only;
    // What plugins logged since the last step: it goes with the next step, or stays in the trace if none follows.
    private LogBuffer logs = new();

    /// <summary>問題の初期盤面から実行を始める。問題に不備があれば <see cref="RunStatus.InvalidInput"/> で始まる。</summary>
    public ReasoningSession(Puzzle puzzle, IEnumerable<PluginBinding> plugins, EngineOptions? options = null, TimeProvider? timeProvider = null)
        : this(puzzle, null, plugins, options, timeProvider) { }

    /// <summary>
    /// 指定した盤面から実行を始める（履歴からの分岐、手動で編集した盤面など）。
    /// 元の実行には影響しない。
    /// </summary>
    public ReasoningSession(Board start, IEnumerable<PluginBinding> plugins, EngineOptions? options = null, TimeProvider? timeProvider = null)
        : this(start?.Puzzle ?? throw new ArgumentNullException(nameof(start)), start, plugins, options, timeProvider) { }

    /// <summary>A run on one line of <paramref name="start"/> (a line puzzle's board): see <see cref="LineRun.Start"/>.</summary>
    internal static ReasoningSession ForLine(Board start, PluginBinding plugin, EngineOptions? options, TimeProvider? timeProvider) =>
        new(start.Puzzle, start, [plugin], options, timeProvider, LineRef.Row(0));

    private ReasoningSession(Puzzle puzzle, Board? start, IEnumerable<PluginBinding> plugins, EngineOptions? options, TimeProvider? timeProvider, LineRef? only = null)
    {
        this.only = only;
        ArgumentNullException.ThrowIfNull(puzzle);
        ArgumentNullException.ThrowIfNull(plugins);
        Puzzle = puzzle;
        Options = options ?? EngineOptions.Default;
        time = timeProvider ?? TimeProvider.System;
        bindings = Array.AsReadOnly(plugins.ToArray());
        Plugins = Array.AsReadOnly(bindings.Where(p => p?.Algorithm is IDeductionPlugin).ToArray());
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
        tagStates.Add(TagState(Board));
        // Hand the host the initial trace before entering authored completion code.
        // A hard Worker timeout on this first check can then be recorded against the run.
        checkStartOnFirstStep = completion.Algorithm is not BasicCompletion;
        if (!checkStartOnFirstStep) CheckBoard(default);
    }

    /// <summary>問題。</summary>
    public Puzzle Puzzle { get; }

    /// <summary>有効な Deduction（設定順）。</summary>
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

    /// <summary>最後の手のあとに書かれたログ（次の手を受理すると、その手の <see cref="OekakiLogic.Engine.Step.Logs"/> に移る）。</summary>
    public IReadOnlyList<LogEntry> PendingLogs => logs.Entries;

    /// <summary>一手だけ進める。終了済みなら何もせず現在の状態を返す。</summary>
    public StepOutcome Step(CancellationToken cancellationToken = default)
    {
        if (Status != RunStatus.Running) return new(Status, null, Termination);
        if (checkStartOnFirstStep)
        {
            checkStartOnFirstStep = false;
            CheckBoard(cancellationToken);
            if (Status != RunStatus.Running) return new(Status, null, Termination);
        }
        var board = Board!;
        if (Options.MaxSteps is { } maxSteps && steps.Count >= maxSteps)
            return Stop(new Termination(RunStatus.LimitReached, "limit.steps", $"手数の上限 {maxSteps} に達しました。"));

        var remaining = Plugins.Select(p => p.PluginId).ToList();
        while (remaining.Count > 0)
        {
            if (cancellationToken.IsCancellationRequested)
                return Stop(new Termination(RunStatus.Cancelled, "cancelled", "停止操作により中断しました。"));
            if (RunTimeExceeded(0))
                return Stop(RunTimeout());

            if (!InvokePolicy(strategy, () => ((IStrategyPlugin)strategy.Algorithm).SelectNext(
                board, remaining.AsReadOnly()), cancellationToken, out var selected))
                return new(Status, null, Termination);
            if (selected is null) return Stop(new(RunStatus.Stalled, "stalled.strategy", "戦略がこの盤面での推論を終了しました。") { PluginId = strategy.PluginId });
            if (!remaining.Remove(selected)) return Stop(new(RunStatus.PluginError, "strategy.selection",
                "戦略が未試行の一覧にない推論を指定しました。") { PluginId = strategy.PluginId });
            int i = deductionIndices[selected];
            var plugin = Plugins[i];
            var stats = statistics[i];
            var attempt = Evaluate(plugin, stats, board, logs, cancellationToken, countForRun: true);
            if (attempt.Failure is { } failure) return Stop(failure);
            if (attempt.Result is not { } result) continue;

            var step = result.ToStep(steps.Count + 1, plugin.ToRef()) with { Logs = logs.Entries };
            logs = new();
            Board = result.Board;
            steps.Add(step);
            var changes = step.Changes;
            stats.AcceptedSteps++;
            stats.NewCells += changes.Count;
            stats.NewBlack += changes.Count(a => a.State == CellState.Black);
            stats.TagWrites += step.Operations.Count(o => o is TagOperation);
            if (changes.Count > 0) tagStates.Clear();
            tagStates.Add(TagState(Board));

            CheckBoard(cancellationToken);
            return new(Status, step, Termination);
        }
        return Stop(new Termination(RunStatus.Stalled, "stalled", "有効なプラグインをすべて試しましたが、盤面は変わりませんでした（新しく確定するマスも、新しいタグの状態もありません）。"));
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
        if (plugin.Algorithm is not IDeductionPlugin) throw new ArgumentException("試行の対象は Deduction です。", nameof(plugin));
        var trial = new LogBuffer();
        var attempt = Evaluate(plugin, new PluginStatistics(plugin.PluginId), Board, trial, cancellationToken, countForRun: false);
        return new TrialResult(plugin.ToRef(), attempt.Result?.ToStep(steps.Count + 1, plugin.ToRef()), attempt.Failure) { Logs = trial.Entries };
    }

    /// <summary>実行の記録（再生用）。終了前でも作れる。</summary>
    public RunTrace ToTrace() => new(
        Puzzle,
        InitialBoard,
        bindings.Where(p => p?.Algorithm != null).Select(p => p.ToRef()).ToArray(),
        Options,
        Status,
        Termination,
        steps.ToArray()) { Strategy = strategy.Algorithm is BasicStrategy ? EngineInfo.Strategy : EngineInfo.PluginSelectedStrategy, Logs = logs.Entries };

    private Attempt Evaluate(PluginBinding plugin, PluginStatistics stats, Board board, LogBuffer logBuffer, CancellationToken cancellationToken, bool countForRun)
    {
        var started = time.GetTimestamp();
        // A Deduction gets no token: the stop request and the time limits are checked whenever it writes to the board,
        // between lines and after the call; a call that never returns is ended by the page terminating the Worker.
        var call = new Call(plugin, board, cancellationToken, started, countForRun, logBuffer);
        stats.Calls++;
        var result = plugin.Algorithm is LineDeductionPlugin lines ? ByLine(lines, call) : Invoke(call, null, work => ((IDeductionPlugin)plugin.Algorithm).Deduce(work));
        var elapsed = time.GetTimestamp() - started;
        stats.Elapsed += time.GetElapsedTime(0, elapsed);
        if (countForRun) computeTicks += elapsed;
        return result;
    }

    /// <summary>Calls a line-unit plugin for each row (top to bottom), then each column (left to right), until one changes the board.</summary>
    private Attempt ByLine(LineDeductionPlugin plugin, Call call)
    {
        IEnumerable<IReadOnlyLine> lines = only is { } one ? [call.Board.GetLine(one)] : call.Board.Lines;
        foreach (var line in lines)
        {
            if (Interruption(call) is { } stop) return new(null, stop);
            var attempt = Invoke(call, line.Id, work => plugin.DeduceLine(work.GetLine(line.Id)));
            if (attempt.Failure is not null || attempt.Result is not null) return attempt;
        }
        return new(null, null);
    }

    /// <summary>
    /// Runs one call on a fresh working board. An invalid write ends the run as INVALID_DEDUCTION even if the plugin
    /// caught the exception; anything else it throws is PLUGIN_ERROR. In both cases what it wrote is discarded.
    /// </summary>
    private Attempt Invoke(Call call, LineRef? line, Action<WorkingBoard> body)
    {
        var plugin = call.Plugin;
        var work = new WorkingBoard(call.Board, () => Interruption(call));
        Exception? thrown = null;
        var logging = Capture(plugin, line, call.Logs);
        try
        {
            body(work);
        }
        catch (Exception ex)
        {
            thrown = ex;
        }
        finally
        {
            Release(logging);
        }
        work.Close();
        IReadOnlyList<LineRef> lines = line is { } l ? [l] : [];
        if (work.Violation is { } violation)
            return new(null, Fail(RunStatus.InvalidDeduction, violation.Code,
                Named((line is { } at ? $"{WorkingBoard.Describe(at)}の DeduceLine: " : "") + violation.Message), plugin) with { Cell = violation.Cell, Lines = lines });
        if (work.Interruption is { } interrupted) return new(null, interrupted);
        if (thrown is not null) return new(null, PluginError("plugin.exception", thrown, plugin) with { Lines = lines });
        if (Interruption(call) is { } stop) return new(null, stop);

        var after = work.Result();
        if (!work.HasCellChanges && tagStates.Contains(TagState(after))) return new(null, null); // nothing new
        return new(new CallResult(work.Operations.ToArray(), work.AlreadyKnown.ToArray(), line, after), null);
    }

    /// <summary>The stop request and the time limits, checked during and between calls.</summary>
    private Termination? Interruption(Call call)
    {
        if (call.UserToken.IsCancellationRequested)
            return Fail(RunStatus.Cancelled, "cancelled", "停止操作により中断しました。", call.Plugin);
        var elapsed = time.GetTimestamp() - call.Started;
        if (Options.PerCallTimeLimit is { } perCall && time.GetElapsedTime(0, elapsed) > perCall)
            return Fail(RunStatus.Timeout, "timeout.call", $"1 回の呼出しの時間制限 {perCall.TotalMilliseconds:0} ms を超えました。", call.Plugin);
        if (call.CountForRun && RunTimeExceeded(elapsed))
            return RunTimeout() with { PluginId = call.Plugin.PluginId };
        return null;
    }

    /// <summary>A key for the tags on a board (tags cannot contain control characters, so these separators are safe).</summary>
    private static string TagState(Board board) =>
        string.Join("\u0001", board.Tags.Select(t => $"{t.Cell.X}\u0002{t.Cell.Y}\u0002{t.Layer}\u0002{t.Tag}"));

    private static Termination PluginError(string code, Exception ex, PluginBinding plugin)
    {
        var root = ex.GetBaseException();
        return Fail(RunStatus.PluginError, code, root.Message, plugin) with { ExceptionType = root.GetType().FullName };
    }

    private Termination? CheckBindings()
    {
        var ids = new HashSet<string>(StringComparer.Ordinal);
        var roles = new HashSet<string>();
        foreach (var plugin in bindings)
        {
            if (plugin is null)
                return new(RunStatus.InvalidInput, "plugin.null", "プラグインの一覧に null が含まれています。");
            if (string.IsNullOrWhiteSpace(plugin.PluginId) || string.IsNullOrWhiteSpace(plugin.Version))
                return new(RunStatus.InvalidInput, "plugin.id", "プラグイン ID と版を指定してください。");
            if (plugin.Algorithm is null)
                return new(RunStatus.InvalidInput, "plugin.instance", $"{plugin.PluginId} のインスタンスがありません。") { PluginId = plugin.PluginId };
            if (!ids.Add(plugin.PluginId))
                return new(RunStatus.InvalidInput, "plugin.duplicate", $"{plugin.PluginId} が複数回指定されています。") { PluginId = plugin.PluginId };
            var role = PluginRoles.Of(plugin.Algorithm.GetType());
            if (role == null || (role != "deduction" && !roles.Add(role)))
                return new(RunStatus.InvalidInput, "plugin.role", "完成判定と戦略は各1件、各プラグインの役割は1種類です。") { PluginId = plugin.PluginId };
            if (role == "completion") completion = plugin;
            else if (role == "strategy") strategy = plugin;
            else deductionIndices.Add(plugin.PluginId, deductionIndices.Count);
        }
        return null;
    }

    private Termination? CheckOptions()
    {
        if (Options.MaxSteps is < 0)
            return new(RunStatus.InvalidInput, "options.max-steps", "手数の上限は 0 以上にしてください。");
        if (Options.PerCallTimeLimit is { } call && call <= TimeSpan.Zero || Options.RunTimeLimit is { } run && run <= TimeSpan.Zero)
            return new(RunStatus.InvalidInput, "options.time-limit", "時間制限は正の値にしてください。");
        return null;
    }

    /// <summary>Messages name the line of a line puzzle "ライン" rather than the row that carries it.</summary>
    private string Named(string message) => only is { } line ? message.Replace(WorkingBoard.Describe(line), "ライン") : message;

    /// <summary>A line puzzle ends when its line is known: SOLVED if it matches its clues, otherwise CONTRADICTION.</summary>
    private void CheckLine(LineRef id)
    {
        var line = Board!.GetLine(id);
        if (!ClueCheck.IsComplete(line)) return;
        if (ClueCheck.Matches(line)) Finish(new(RunStatus.Solved, "solved", "ラインのすべてのマスが確定し、ヒントと一致しました。"));
        else Finish(new Termination(RunStatus.Contradiction, "contradiction.line", "確定したラインがヒントと一致しません。") { Lines = [id] });
    }

    private void CheckBoard(CancellationToken cancellationToken)
    {
        if (only is { } line)
        {
            CheckLine(line);
            return;
        }
        var board = Board!;
        if (!InvokePolicy(completion, () => ((ICompletionPlugin)completion.Algorithm).Check(board),
            cancellationToken, out var verdict)) return;
        if (verdict == CompletionStatus.Incomplete) return;
        if (verdict == CompletionStatus.Contradiction)
        {
            var violations = ClueCheck.FindViolations(board);
            var message = violations.Count > 0 ? $"確定した {string.Join("、", violations.Select(Describe))} がヒントと一致しません。"
                : "完成判定プラグインが矛盾を報告しました。";
            Finish(new Termination(RunStatus.Contradiction, violations.Count > 0 ? "contradiction.line" : "contradiction.completion", message)
                { Lines = violations, PluginId = completion.Algorithm is BasicCompletion ? null : completion.PluginId });
        }
        else if (verdict == CompletionStatus.Complete && board.IsComplete && ClueCheck.FindViolations(board).Count == 0)
            Finish(new(RunStatus.Solved, "solved", "全マスが確定し、すべてのヒントと一致しました。"));
        else
            Finish(new(RunStatus.PluginError, "completion.invalid", "完成判定の結果が無効、または完成宣言が盤面と一致しません。") { PluginId = completion.PluginId });
    }

    /// <summary>
    /// Calls a completion or strategy plugin. It gets no token: the stop request and the time limits are checked when it
    /// returns, and a call that never returns is ended by the page terminating the Worker. Whatever it throws is PLUGIN_ERROR.
    /// </summary>
    private bool InvokePolicy<T>(PluginBinding binding, Func<T> call, CancellationToken user, out T value)
    {
        value = default!;
        if (user.IsCancellationRequested)
        {
            // The policy was never entered, so the stop is not attributed to it.
            Finish(new Termination(RunStatus.Cancelled, "cancelled", "停止操作により中断しました。"));
            return false;
        }
        var started = time.GetTimestamp();
        var logging = Capture(binding, null, logs);
        try { value = call(); }
        catch (Exception ex) { Finish(PluginError("plugin.exception", ex, binding)); }
        finally
        {
            Release(logging);
            computeTicks += time.GetTimestamp() - started;
        }
        if (Status != RunStatus.Running) return false;
        if (user.IsCancellationRequested) Finish(Fail(RunStatus.Cancelled, "cancelled", "停止操作により中断しました。", binding));
        else if (Options.PerCallTimeLimit is {} budget && time.GetElapsedTime(started) > budget)
            Finish(Fail(RunStatus.Timeout, "timeout.call", "プラグイン呼出しの時間制限を超えました。", binding));
        else if (RunTimeExceeded(0)) Finish(RunTimeout());
        return Status == RunStatus.Running;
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

    private static string Describe(LineRef line) => WorkingBoard.Describe(line);

    /// <summary>Points the plugin's <see cref="Plugin.Log"/> at <paramref name="buffer"/> for one call (built-in plugins have none).</summary>
    private static Plugin? Capture(PluginBinding binding, LineRef? line, LogBuffer buffer)
    {
        if (binding.Algorithm is not Plugin plugin) return null;
        var id = binding.PluginId;
        plugin.LogSink = message => buffer.Add(id, line, message);
        return plugin;
    }

    private static void Release(Plugin? plugin)
    {
        if (plugin is not null) plugin.LogSink = null;
    }

    /// <summary>Logs of one stretch (since the last step, or one trial), with limits on their number and length.</summary>
    private sealed class LogBuffer
    {
        public const int MaxEntries = 1000;
        public const int MaxLength = 2000;
        private readonly List<LogEntry> entries = [];
        private bool full;

        public IReadOnlyList<LogEntry> Entries => entries.ToArray();

        public void Add(string pluginId, LineRef? line, string message)
        {
            if (full) return;
            if (entries.Count >= MaxEntries)
            {
                full = true;
                entries.Add(new LogEntry(pluginId, $"（ログが {MaxEntries} 件に達したため、この手の以降のログは省きました）") { Line = line });
                return;
            }
            if (message.Length > MaxLength) message = message[..MaxLength] + "…（省略）";
            entries.Add(new LogEntry(pluginId, message) { Line = line });
        }
    }

    private sealed record Attempt(CallResult? Result, Termination? Failure);

    /// <summary>A call that changed the board: what it wrote and the board after it.</summary>
    private sealed record CallResult(IReadOnlyList<Operation> Operations, IReadOnlyList<CellAssignment> AlreadyKnown, LineRef? Line, Board Board)
    {
        public Step ToStep(int number, PluginRef plugin) => new(number, plugin, Operations, AlreadyKnown) { Line = Line };
    }

    private sealed class Call(PluginBinding plugin, Board board, CancellationToken userToken, long started, bool countForRun, LogBuffer logs)
    {
        public LogBuffer Logs { get; } = logs;
        public PluginBinding Plugin { get; } = plugin;
        public Board Board { get; } = board;
        public CancellationToken UserToken { get; } = userToken;
        public long Started { get; } = started;
        public bool CountForRun { get; } = countForRun;
    }
}

/// <summary><see cref="ReasoningSession.Try"/> の結果。盤面には反映されていない。</summary>
/// <param name="Plugin">試したプラグイン。</param>
/// <param name="Step">受理されるはずだった一手（なければ null）。</param>
/// <param name="Failure">異常（なければ null）。</param>
public sealed record TrialResult(PluginRef Plugin, Step? Step, Termination? Failure)
{
    /// <summary>試した呼出しが Log で書いたもの（盤面を変えなくても、異常で終わっても残る）。</summary>
    public IReadOnlyList<LogEntry> Logs { get; init; } = [];
}
