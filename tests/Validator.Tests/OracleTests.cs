using System.Xml.Linq;
using OekakiLogic.Api;
using OekakiLogic.Engine;
using OekakiLogic.Validator;

public class OracleTests
{
    private static readonly SearchLimits Ample = new(10_000, 2_000_000);
    private static Board Two() => Board.Create(new Puzzle(2, 2, [[1], [1]], [[1], [1]]));
    private static CellAssignment Black(int x, int y) => new(x, y, CellState.Black);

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
        var report = Oracle.Check(board, [new(2, 1, CellState.White), Black(0, 0)], Ample);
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

    private sealed class FixedDiagonal : BoardDeductionPlugin
    {
        public override void Deduce(IBoard board)
        {
            board.SetAnswer(1, 1, CellState.Black, "fixed fixture");
        }
    }

    [Fact]
    public void A_board_checked_alone_reports_its_solutions_but_a_step_does_not()
    {
        var cross = Board.Create(new Puzzle(3, 3, [[1], [3], [1]], [[1], [3], [1]]));
        var unique = Oracle.Check(cross, [], Ample);
        Assert.Equal("UNIQUE", unique.Multiplicity);
        Assert.Equal([new[] { "x#x", "###", "x#x" }], unique.Solutions);
        var both = Oracle.Check(Two(), [], Ample);
        Assert.Equal("MULTIPLE", both.Multiplicity);
        Assert.Equal(2, both.Solutions.Count);
        Assert.All(both.Solutions, s => Assert.Contains(s, new[] { new[] { "#x", "x#" }, new[] { "x#", "#x" } }));
        Assert.Empty(Oracle.Check(Two(), [Black(0, 0)], Ample).Solutions);
        var none = Board.Create(new Puzzle(2, 2, [[1], [1]], [[1], [1]], [Black(0, 0), Black(1, 0)]));
        Assert.Empty(Oracle.Check(none, [], Ample).Solutions);
    }

    [Fact]
    public void A_line_puzzle_is_checked_against_its_own_clues_only()
    {
        var unique = Oracle.CheckLine(new LinePuzzle(5, [3, 1]), Ample);
        Assert.Equal("UNIQUE", unique.Multiplicity);
        Assert.Equal([new[] { "###x#" }], unique.Solutions);
        var several = Oracle.CheckLine(new LinePuzzle(5, [3]), Ample);
        Assert.Equal("MULTIPLE", several.Multiplicity);
        Assert.Equal(2, several.Solutions.Count);
        var pinned = Oracle.CheckLine(new LinePuzzle(5, [3], [new LineCell(0, CellState.Black)]), Ample);
        Assert.Equal([new[] { "###xx" }], pinned.Solutions);
        var none = Oracle.CheckLine(new LinePuzzle(5, [3], [new LineCell(2, CellState.White)]), Ample);
        Assert.Equal("NONE", none.Multiplicity);
        Assert.Equal("UNSAT_PRESTATE", none.Status);
        Assert.Empty(none.Solutions);
        Assert.Equal("NOT_CHECKED", Oracle.CheckLine(new LinePuzzle(5, [9]), Ample).Multiplicity);
        var interrupted = Oracle.CheckLine(new LinePuzzle(5, [1]), new SearchLimits(10000, 0));
        Assert.Equal(("UNKNOWN", "NODE_LIMIT"), (interrupted.Multiplicity, interrupted.Reason));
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
