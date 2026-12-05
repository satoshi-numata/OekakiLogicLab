using OekakiLogic.Api;
using OekakiLogic.Validator;

// Independent truth table: generate ALL bitmaps first and read their completed
// black runs using string splitting. No Engine checks or Oracle transitions.
public class PropertyTests
{
    private record Picture(string Text, int[][] Rows, int[][] Columns)
    {
        public string ClueKey => string.Join("/", Rows.Concat(Columns).Select(c => string.Join(",", c)));
    }

    private static Picture[] Universe(int w, int h)
    {
        int[] Runs(IEnumerable<char> line) => new string(line.ToArray()).Split('x', StringSplitOptions.RemoveEmptyEntries).Select(s => s.Length).ToArray();
        return Enumerable.Range(0, 1 << (w * h)).Select(mask => {
            var text = string.Concat(Enumerable.Range(0, w * h).Select(i => (mask & (1 << i)) == 0 ? 'x' : '#'));
            return new Picture(text, Enumerable.Range(0, h).Select(y => Runs(text.Substring(y * w, w))).ToArray(),
                Enumerable.Range(0, w).Select(x => Runs(Enumerable.Range(0, h).Select(y => text[y * w + x]))).ToArray());
        }).ToArray();
    }

    [Fact]
    public void Every_two_by_two_clue_family_and_every_partial_board_match_enumeration()
    {
        var families = Universe(2, 2).ToLookup(p => p.ClueKey);
        int[][] Lines(int code) => Enumerable.Range(0, 2).Select(i => (i == 0 ? code % 3 : code / 3) switch {
            0 => Array.Empty<int>(), 1 => [1], _ => [2]
        }).ToArray();
        for (var rows = 0; rows < 9; rows++)
        for (var columns = 0; columns < 9; columns++)
        {
            var puzzle = new Picture("", Lines(rows), Lines(columns));
            if (puzzle.Rows.Sum(c => c.Sum()) != puzzle.Columns.Sum(c => c.Sum())) continue;
            for (int code = 0; code < 81; code++)
            {
                int value = code;
                var start = string.Concat(Enumerable.Range(0, 4).Select(_ => { var c = ".x#"[value % 3]; value /= 3; return c; }));
                Compare(2, 2, puzzle, start, families[puzzle.ClueKey], $"2x2 / {code}");
            }
        }
    }

    [Theory]
    [InlineData(87319)]
    [InlineData(20261205)]
    public void Generated_rectangles_clues_and_partial_boards_match_brute_force(int seed)
    {
        var random = new Random(seed);
        foreach (var (w, h) in new[] { (1, 5), (5, 1), (3, 2), (2, 3), (3, 3), (4, 3) })
        {
            var pictures = Universe(w, h);
            var families = pictures.ToLookup(p => p.ClueKey);
            for (int sample = 0; sample < 50; sample++)
            {
                var p = pictures[random.Next(pictures.Length)];
                var start = string.Concat(p.Text.Select(c => random.Next(5) switch { 0 => c, 1 => c == '#' ? 'x' : '#', _ => '.' }));
                Compare(w, h, p, start, families[p.ClueKey], $"seed={seed}, {w}x{h}, sample={sample}");
            }
        }
    }

    private static void Compare(int w, int h, Picture puzzle, string start, IEnumerable<Picture> family, string example)
    {
        var expected = family.Select(p => p.Text).Where(text => !text.Where((c, i) => start[i] != '.' && start[i] != c).Any()).ToArray();
        var board = Board.Parse(new Puzzle(w, h, puzzle.Rows, puzzle.Columns), Enumerable.Range(0, h).Select(y => start.Substring(y * w, w)));
        var claims = Enumerable.Range(0, w * h).SelectMany(i => new[] {
            new CellAssignment(i % w, i / w, CellState.Filled), new CellAssignment(i % w, i / w, CellState.Empty)
        }).ToArray();
        var r = Oracle.Check(board, claims, new(10000, 2_000_000));
        var context = $"{example}, clues={puzzle.ClueKey}, start={start}";
        Assert.True(r.Multiplicity == (expected.Length switch { 0 => "NONE", 1 => "UNIQUE", _ => "MULTIPLE" }), context);
        Assert.Null(r.Reason);
        foreach (var c in r.Cells)
        {
            var opposite = c.State == "filled" ? 'x' : '#';
            var index = c.Y * w + c.X;
            var status = expected.Length == 0 ? "UNSAT_PRESTATE" : expected.Any(text => text[index] == opposite) ? "REFUTED" : "PROVEN";
            Assert.True(status == c.Status, context);
            if (c.Status == "REFUTED")
            {
                var witness = string.Concat(r.Witnesses[c.Witness!.Value]);
                Assert.Contains(witness, expected);
                Assert.Equal(opposite, witness[index]);
            }
            else Assert.Null(c.Witness);
        }
    }
}
