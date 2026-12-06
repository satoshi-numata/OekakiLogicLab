// The plugin API reference shown in the studio. The data is curated in plugin-api.json and checked against the
// public types of OekakiLogic.Api and OekakiLogic.PluginContracts by tests/Engine.Tests/ApiReferenceTests.cs.
import data from './plugin-api.json';
import type { ApiSymbol } from '../dotnet';
import type { PluginKind } from '../types';

export interface ApiMember {
  name: string;
  signature: string;
  summary: string;
  params?: Record<string, string>;
  returns?: string;
  /** Exceptions the plugin should throw from this member, by type name, with when to throw them. */
  throws?: Record<string, string>;
  notes?: string[];
  example?: string;
  /** For members a type gets from a BCL interface (e.g. IReadOnlyLine.Count). */
  inherited?: string;
}

export interface ApiType {
  name: string;
  assembly: string;
  kind: string;
  signature: string;
  summary: string;
  notes?: string[];
  example?: string;
  members: ApiMember[];
}

export interface RoleGuide { base: string; method: string; summary: string; rules: string[] }

interface ReferenceData {
  /** How to write each kind of plugin (a Deduction's guide depends on its unit). */
  roles: Record<PluginKind, RoleGuide>;
  groups: { title: string; types: string[] }[];
  types: ApiType[];
}

export const reference = data as ReferenceData;

const byName = new Map(reference.types.map(t => [t.name, t]));

export const apiType = (name: string) => byName.get(name);

/** Display name of a member: constructors read as the type name, indexers as this[]. */
export const memberLabel = (type: string, member: string) => (member === '.ctor' ? `new ${type}(…)` : member === 'Item' ? 'this[…]' : member);

/** Anchor id of a type or member in the reference panel. */
export const anchorOf = (type: string, member?: string) => (member ? `api-${type}-${member.replace('.', '')}` : `api-${type}`);

export interface Resolved { type: ApiType; member: ApiMember | null }

/** Finds the entry for a Roslyn symbol. A member missing from the type (e.g. GetEnumerator) falls back to the type. */
export function resolve(symbol: ApiSymbol | null | undefined): Resolved | null {
  const type = symbol && byName.get(symbol.type);
  if (!type) return null;
  const member = symbol.member ? type.members.find(m => m.name === symbol.member) ?? null : null;
  return { type, member };
}

/** Every type name, longest first, so the signature linker matches "IReadOnlyBoard" before "Board". */
export const typeNames = [...byName.keys()].sort((a, b) => b.length - a.length);

/** Case-insensitive search over names, signatures and descriptions. */
export function search(query: string): Resolved[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hit = (...texts: (string | undefined)[]) => texts.some(t => t?.toLowerCase().includes(q));
  const results: Resolved[] = [];
  for (const type of reference.types) {
    if (hit(type.name, type.summary, type.signature)) results.push({ type, member: null });
    for (const member of type.members)
      if (hit(`${type.name}.${member.name}`, member.summary, member.signature, ...Object.keys(member.params ?? {}), ...Object.keys(member.throws ?? {}))) results.push({ type, member });
  }
  // Names first, then descriptions.
  const named = (r: Resolved) => ((r.member ? `${r.type.name}.${r.member.name}` : r.type.name).toLowerCase().includes(q) ? 0 : 1);
  return results.sort((a, b) => named(a) - named(b));
}

/** Markdown for a Monaco hover or completion documentation. */
export function markdownOf({ type, member }: Resolved): string {
  const title = member ? `${type.name}.${memberLabel(type.name, member.name)}` : `${type.kind} ${type.name}`;
  const lines = [`**${title}** — OekakiLogic.Api`, '', '```csharp', (member ?? type).signature, '```', '', (member ?? type).summary];
  if (member?.params) lines.push('', ...Object.entries(member.params).map(([name, text]) => `- \`${name}\`: ${text}`));
  if (member?.returns) lines.push('', `戻り値: ${member.returns}`);
  if (member?.throws) lines.push('', '投げる例外:', ...Object.entries(member.throws).map(([name, text]) => `- \`${name}\`: ${text}`));
  for (const note of (member ?? type).notes ?? []) lines.push('', `※ ${note}`);
  lines.push('', '_F1 でリファレンスを開く_');
  return lines.join('\n');
}
