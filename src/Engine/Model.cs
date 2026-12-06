using OekakiLogic.Api;

namespace OekakiLogic.Engine;

/// <summary>エンジンの版と実行方式。実行条件のハッシュや記録に含める。</summary>
public static class EngineInfo
{
    /// <summary>エンジンの版。意味が変わる変更で上げる。</summary>
    public const string Version = "0.6.0";

    /// <summary>標準の実行方式: 優先順位付き一手反復（設計書 8.1）＋確定した行・列のヒント照合。</summary>
    public const string Strategy = "priority-restart-v1";

    /// <summary>Strategy プラグインが次の推論を選ぶ実行方式。</summary>
    public const string PluginSelectedStrategy = "plugin-selected-v1";

    /// <summary>記録されたプラグインの一覧から、その実行の実行方式名を決める（Strategy の役割があれば plugin-selected）。</summary>
    public static string StrategyFor(IEnumerable<PluginRef> plugins) =>
        plugins.Any(p => p.Role == "strategy") ? PluginSelectedStrategy : Strategy;
}

/// <summary>実行の状態。<see cref="Running"/> 以外は終了状態。</summary>
public enum RunStatus
{
    /// <summary>まだ終了していない（次の一手を求められる）。</summary>
    Running,
    /// <summary>全マス確定かつ全ヒントと整合。一意性は別判定。</summary>
    Solved,
    /// <summary>有効な全プラグインを試して新規確定なし（失敗ではなく観測結果）。</summary>
    Stalled,
    /// <summary>ヒント形式・サイズ・初期マス・プラグイン設定などの入力異常。</summary>
    InvalidInput,
    /// <summary>範囲外への書込み、既知値との衝突、不正なタグなど、盤面への書込みの形式違反。</summary>
    InvalidDeduction,
    /// <summary>確定した行・列や完成盤面がヒントと一致しないなど、構造上検出できる矛盾。</summary>
    Contradiction,
    /// <summary>プラグインの例外。</summary>
    PluginError,
    /// <summary>実行時間の制限に到達。</summary>
    Timeout,
    /// <summary>手数などの制限に到達。</summary>
    LimitReached,
    /// <summary>人間の停止操作による中断。</summary>
    Cancelled,
}

/// <summary>実行に参加するプラグインと、その版の識別情報。</summary>
/// <param name="PluginId">プラグイン ID（例: <c>human.my-rule</c>）。実行内で一意。</param>
/// <param name="Version">プラグインのコードの識別子。ブラウザは成果物ハッシュの先頭 12 桁を入れる。</param>
/// <param name="Algorithm">プラグインのインスタンス。</param>
public sealed record PluginBinding(string PluginId, string Version, object Algorithm)
{
    /// <summary>コンパイル成果物のハッシュ（例: <c>sha256:…</c>）。ネイティブのテスト用プラグインでは省略可。</summary>
    public string? ArtifactHash { get; init; }

    /// <summary>記録用の識別情報（インスタンスを含まない）。</summary>
    public PluginRef ToRef() => new(PluginId, Version, ArtifactHash) { Role = PluginRoles.Of(Algorithm.GetType())! };
}

/// <summary>記録・再生用のプラグイン識別情報。</summary>
public sealed record PluginRef(string PluginId, string Version, string? ArtifactHash = null)
{
    /// <summary>Role of this pinned version. Older traces contain deductions only.</summary>
    public string Role { get; init; } = "deduction";
}

/// <summary>実行の制限。既定値はすべて「エンジン自身では打ち切らない」に近い安全側の値。</summary>
public sealed record EngineOptions
{
    /// <summary>既定の設定。</summary>
    public static EngineOptions Default { get; } = new();

    /// <summary>
    /// 受理する手数の上限。null なら無制限。マスの確定は単調なので最大でもマス数で止まるが、タグだけを書き換える手は
    /// 同じタグの状態に戻らない限り続くので、タグを使うプラグインでは上限を設けるとよい。
    /// </summary>
    public int? MaxSteps { get; init; }

    /// <summary>1 回の呼出しの時間制限。null なら無制限。協調的な停止のみで、無限ループの強制停止はホスト（Worker 終了）の役割。</summary>
    public TimeSpan? PerCallTimeLimit { get; init; }

    /// <summary>実行全体のプラグイン計算時間の上限。null なら無制限。Step 操作の間の待ち時間は含めない。</summary>
    public TimeSpan? RunTimeLimit { get; init; }
}

/// <summary>
/// 一手の中の 1 つの操作。プラグインが盤面に書き込んだ順に記録する（効果のない書込みは含めない）。
/// Reason はプラグインが書込みに添えた理由（なければ null）。
/// </summary>
public abstract record Operation(Cell Cell, string? Reason);

/// <summary>ヒントの参照: 行・列 Line の Index 番目（0 始まり）のヒント。</summary>
public readonly record struct ClueRef(LineRef Line, int Index);

/// <summary>未確定のマスを黒か白に確定した。Clue はプラグインが示した、結論の元にしたヒント（なければ null）。</summary>
public sealed record CellOperation(Cell Cell, CellState State, ClueRef? Clue = null, string? Reason = null) : Operation(Cell, Reason);

/// <summary>マスのレイヤーにタグを書いた（Tag が null なら消した）。</summary>
public sealed record TagOperation(Cell Cell, int Layer, string? Tag, string? Reason = null) : Operation(Cell, Reason);

/// <summary>
/// 受理された一手。プラグインの 1 回の呼出し（ライン単位なら 1 本の DeduceLine）が盤面に書いたもので、
/// 盤面への反映は呼出しが終わってから原子的に行う。
/// </summary>
/// <param name="Number">手番（1 始まり）。適用後のリビジョンと等しい。</param>
/// <param name="Plugin">盤面に書いたプラグイン。</param>
/// <param name="Operations">マスごとの操作（書き込んだ順）。マスの確定かタグの変化を 1 つ以上含む。</param>
/// <param name="AlreadyKnown">呼出し前から同じ値だったマスへの書込み（進捗には数えない）。</param>
public sealed record Step(
    int Number,
    PluginRef Plugin,
    IReadOnlyList<Operation> Operations,
    IReadOnlyList<CellAssignment> AlreadyKnown)
{
    /// <summary>ライン単位のプラグインなら、呼ばれた行・列。ボード単位なら null。</summary>
    public LineRef? Line { get; init; }

    /// <summary>適用前のリビジョン。</summary>
    public int BeforeRevision => Number - 1;

    /// <summary>適用後のリビジョン。</summary>
    public int AfterRevision => Number;

    /// <summary>新たに確定したマス（書き込んだ順）。</summary>
    public IReadOnlyList<CellAssignment> Changes =>
        Operations.OfType<CellOperation>().Select(o => new CellAssignment(o.Cell, o.State)).ToArray();

    /// <summary>タグの書込み（書き込んだ順。同じマス・レイヤーへの後の書込みが優先）。</summary>
    public IReadOnlyList<TagAssignment> TagChanges =>
        Operations.OfType<TagOperation>().Select(o => new TagAssignment(o.Cell, o.Layer, o.Tag)).ToArray();

    /// <summary>この手の理由: 書込みに添えた理由を、重複を除いて書き込んだ順に改行でつないだもの。</summary>
    public string Explanation => string.Join("\n", Operations.Select(o => o.Reason).OfType<string>().Distinct());

    /// <summary>
    /// 前の手のあとからこの手までに、プラグインが <see cref="Plugin"/> の Log で書いたもの（書いた順）。盤面を変えなかった
    /// 呼出し・完成判定・戦略のものも含む。盤面の再生には使わない。
    /// </summary>
    public IReadOnlyList<LogEntry> Logs { get; init; } = [];
}

/// <summary>プラグインが Log で書いた 1 件。</summary>
/// <param name="PluginId">書いたプラグイン。</param>
/// <param name="Message">メッセージ。</param>
public sealed record LogEntry(string PluginId, string Message)
{
    /// <summary>ライン単位のプラグインなら、呼ばれていた行・列。それ以外は null。</summary>
    public LineRef? Line { get; init; }
}

/// <summary>実行が終了した理由。</summary>
/// <param name="Status">終了状態。</param>
/// <param name="Code">機械判定用のコード（例: <c>deduction.conflict</c>）。</param>
/// <param name="Message">人間向けの説明。</param>
public sealed record Termination(RunStatus Status, string Code, string Message)
{
    /// <summary>原因となったプラグイン（あれば）。</summary>
    public string? PluginId { get; init; }

    /// <summary>プラグイン例外の型名。</summary>
    public string? ExceptionType { get; init; }

    /// <summary>問題の不備（入力異常のとき）。</summary>
    public IReadOnlyList<PuzzleIssue> PuzzleIssues { get; init; } = [];

    /// <summary>ヒントと一致しなかった行・列（矛盾のとき）、またはライン単位のプラグインが呼ばれていた行・列（異常のとき）。</summary>
    public IReadOnlyList<LineRef> Lines { get; init; } = [];

    /// <summary>関係するマス（書込みの形式違反のとき）。</summary>
    public Cell? Cell { get; init; }
}

/// <summary><see cref="ReasoningSession.Step"/> の結果。</summary>
/// <param name="Status">呼出し後の状態。</param>
/// <param name="Step">受理した一手（なければ null）。一手を受理した直後に終了状態になることもある。</param>
/// <param name="Termination">終了した場合の理由。</param>
public sealed record StepOutcome(RunStatus Status, Step? Step, Termination? Termination);

/// <summary>プラグインごとの呼出し統計。</summary>
public sealed class PluginStatistics(string pluginId)
{
    /// <summary>プラグイン ID。</summary>
    public string PluginId { get; } = pluginId;

    /// <summary>手番を回した回数（ライン単位なら、行・列を順に呼ぶひと巡りが 1 回）。</summary>
    public int Calls { get; internal set; }

    /// <summary>受理された手数。</summary>
    public int AcceptedSteps { get; internal set; }

    /// <summary>新たに確定したマスの数。</summary>
    public int NewCells { get; internal set; }

    /// <summary>そのうち黒の数。</summary>
    public int NewBlack { get; internal set; }

    /// <summary>タグの書込み（消去を含む）の数。</summary>
    public int TagWrites { get; internal set; }

    /// <summary>プラグインの計算に使った時間。</summary>
    public TimeSpan Elapsed { get; internal set; }
}
