using System.Security.Cryptography;

namespace OekakiLogic.Engine;

/// <summary>
/// 成果物・ソースのハッシュ表記（<c>sha256:</c> ＋ 小文字 16 進）。ブラウザの画面（Web Crypto）、実行 Worker、
/// ネイティブ CLI が同じ表記で照合する。
/// </summary>
public static class ArtifactHash
{
    /// <summary>bytes の SHA-256。</summary>
    public static string Compute(ReadOnlySpan<byte> bytes) => "sha256:" + Convert.ToHexStringLower(SHA256.HashData(bytes));
}
