using System.Xml.Linq;
using OekakiLogic.Api;
using OekakiLogic.Engine;
using OekakiLogic.Validator;

public class OracleTests
{
    private static readonly SearchLimits Ample = new(10_000, 2_000_000);
    private static Board Two() => Board.Create(new Puzzle(2, 2, [[1], [1]], [[1], [1]]));
    private static CellAssignment Black(int x, int y) => new(x, y, CellState.Filled);

    [Fact]
    public void A03_four_recorded_black_cells_of_the_length_seven_run_are_proven()
    {
        var columns = Enumerable.Range(0, 10).Select(x => x < 7 ? new[] { 1 } : Array.Empty<int>()).ToArray();
        var board = Board.Create(new Puzzle(10, 1, [[7]], columns));
        var report = Oracle.Check(board, [Black(3, 0), Black(4, 0), Black(5, 0), Black(6, 0)], Ample);
        Assert.Equal("UNIQUE", report.Multiplicity);
        Assert.Equal("PROVEN", report.Status);
        Assert.Equal(new[] { 3, 4, 5, 6 }, report.Cells.Select(c => c.X));
        Assert.All(report.Cells, c => Assert.Equal("PROVEN", c.Status));
    }

    [Fact]
    public void Multiple_solutions_can_still_force_a_specific_cell()
    {
        var board = Board.Create(new Puzzle(3, 2, [[1], [1]], [[1], [1], []]));
        var report = Oracle.Check(board, [new(2, 1, CellState.Empty), Black(0, 0)], Ample);
        Assert.Equal("MULTIPLE", report.Multiplicity);
        Assert.Equal(new[] { "PROVEN", "REFUTED" }, report.Cells.Select(c => c.Status));
        Assert.Equal("REFUTED", report.Status);
    }

    [Fact]
    public void Both_diagonal_claims_are_refuted_on_the_same_prestate()
    {
        var board = Two();
        var report = Oracle.Check(board, [Black(0, 0), Black(1, 1)], Ample);
        Assert.Equal("MULTIPLE", report.Multiplicity);
        Assert.Equal("REFUTED", report.Status);
        foreach (var cell in report.Cells)
        {
            Assert.Equal("REFUTED", cell.Status);
            Assert.Equal(new[] { "x#", "#x" }, report.Witnesses[cell.Witness!.Value]);
        }
        Assert.Equal(4, board.UnknownCount);
    }

    [Fact]
    public void Verification_is_postprocessing_and_uses_the_recorded_manual_start()
    {
        var puzzle = new Puzzle(2, 2, [[1], [1]], [[1], [1]], [Black(0, 1)]);
        var start = Board.Parse(puzzle, ["#.", ".."]);
        var session = new ReasoningSession(start, [new("fixture.diagonal", "1", new FixedDiagonal())]);
        session.Run(TestContext.Current.CancellationToken);
        var trace = session.ToTrace();
        var json = Interchange.SerializeTrace(trace);
        Assert.Equal("UNIQUE", Oracle.Check(trace, 0, Ample).Multiplicity);
        Assert.Equal("PROVEN", Oracle.Check(trace, 1, Ample).Status);
        Assert.Equal(json, Interchange.SerializeTrace(session.ToTrace()));
        var repeated = new ReasoningSession(start, [new("fixture.diagonal", "1", new FixedDiagonal())]);
        repeated.Run(TestContext.Current.CancellationToken);
        Assert.Equal(json, Interchange.SerializeTrace(repeated.ToTrace()));
    }

    private sealed class FixedDiagonal : IAlgorithm
    {
        public IEnumerable<Deduction> Infer(IReadOnlyBoard board, CancellationToken cancellationToken)
        {
            yield return new Deduction([Black(1, 1)], Evidence.FromLine(LineRef.Row(1), "fixed fixture"));
        }
    }

    [Fact]
    public void Contradiction_unknown_and_unchecked_are_distinct()
    {
        var board = Two();
        var impossible = board.With([Black(0, 0), Black(1, 0)]);
        var report = Oracle.Check(impossible, [Black(1, 1)], Ample);
        Assert.Equal("NONE", report.Multiplicity);
        Assert.Equal("UNSAT_PRESTATE", Assert.Single(report.Cells).Status);
        foreach (var (limit, reason) in new[] { (new SearchLimits(0, 200), "TIMEOUT"), (new SearchLimits(10000, 0), "NODE_LIMIT") })
        {
            var interrupted = Oracle.Check(board, [Black(1, 1)], limit);
            Assert.Equal("UNKNOWN", interrupted.Multiplicity);
            Assert.Equal("UNKNOWN", interrupted.Status);
            Assert.Equal(reason, interrupted.Reason);
            Assert.Empty(interrupted.Witnesses);
        }
        var invalid = new ReasoningSession(new Puzzle(0, 0, [], []), []).ToTrace();
        Assert.Equal("NOT_CHECKED", Oracle.Check(invalid, 0, Ample).Status);
    }

    [Fact]
    public void One_solution_before_cutoff_is_not_a_uniqueness_proof()
    {
        var partial = Enumerable.Range(1, 30).Select(n => Oracle.Check(Two(), [Black(0, 0)], new(10000, n)))
            .First(r => r.SolutionsFound == 1 && r.Multiplicity == "UNKNOWN");
        Assert.Equal("REFUTED", partial.Status);
        Assert.Equal("NODE_LIMIT", partial.Reason);
    }

    [Fact]
    public void Maximum_size_empty_clues_finish_without_recursing()
    {
        var hints = Enumerable.Repeat(Array.Empty<int>(), 100).ToArray();
        var board = Board.Create(new Puzzle(100, 100, hints, hints));
        Assert.Equal("UNIQUE", Oracle.Check(board, [], Ample).Multiplicity);
    }

    [Fact]
    public void Inference_projects_have_an_explicit_dependency_boundary()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir != null && !File.Exists(Path.Combine(dir.FullName, "OekakiLogic.slnx"))) dir = dir.Parent;
        Assert.NotNull(dir);
        foreach (var (name, allowed) in new[] {
            ("Contracts", Array.Empty<string>()), ("PluginContracts", new[] { "Contracts" }), ("Engine", new[] { "Contracts", "PluginContracts" }), ("Runtime", new[] { "Contracts", "Engine" })
        })
        {
            var doc = XDocument.Load(Path.Combine(dir.FullName, "src", name, name + ".csproj"));
            var dependencies = doc.Descendants("ProjectReference").Select(e => Path.GetFileNameWithoutExtension((string?)e.Attribute("Include"))).Order();
            Assert.Equal(allowed, dependencies);
        }
    }
}
