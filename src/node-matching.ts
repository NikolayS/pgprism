import type { PlanNode } from './types';
import type { ConditionChange } from './compare';

const conditionFields = {
  filter: 'Filter', joinFilter: 'Join Filter', indexCond: 'Index Cond', hashCond: 'Hash Cond',
  mergeCond: 'Merge Cond', recheckCond: 'Recheck Cond', oneTimeFilter: 'One-Time Filter',
  tidCond: 'TID Cond', windowDef: 'Window', runCondition: 'Run Condition', conflictFilter: 'Conflict Filter',
  orderBy: 'Order By', sortKey: 'Sort Key', presortedKey: 'Presorted Key', groupKey: 'Group Key',
  remoteSql: 'Remote SQL', functionCall: 'Function Call', tableFunctionCall: 'Table Function Call',
  groupingSets: 'Grouping Sets', cacheKey: 'Cache Key', samplingMethod: 'Sampling Method', samplingParameters: 'Sampling Parameters',
  repeatableSeed: 'Repeatable Seed',
};

const fields = Object.keys(conditionFields) as (keyof typeof conditionFields)[];

export function conditionChanges(a: PlanNode, b: PlanNode): ConditionChange[] {
  const changes: ConditionChange[] = [];
  for (const key of fields) {
    const text = (v?: string | string[]) => Array.isArray(v) ? v.join(key === 'groupingSets' ? '\n' : ', ') : v;
    if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) {
      changes.push({ label: conditionFields[key], before: text(a[key]), after: text(b[key]) });
    }
  }
  return changes;
}

type Intern = (parts: unknown[]) => number;
type Identity = {
  exact: number;
  family: number;
  inner?: Identity[];
  partition?: { base: string; shared: boolean };
};
type Position = { node: PlanNode; path: string; identity: Identity; detail: number };

const wrappers = new Set(['Hash', 'Sort', 'Incremental Sort', 'Materialize', 'Memoize', 'Gather', 'Gather Merge']);
const joins = new Set(['Nested Loop', 'Merge Join', 'Hash Join']);
// TEXT uses relationName for some non-table targets. Those must not
// compare equal to a table of the same name or differ from FORMAT JSON.
export function isRelationScan(n: PlanNode) {
  return !!n.relationName && n.nodeType.endsWith('Scan') &&
    !['WorkTable Scan', 'Named Tuplestore Scan', 'Table Function Scan', 'Function Scan'].includes(n.nodeType);
}

export function subplanLabel(n: PlanNode) {
  // PostgreSQL 17 stopped printing the returned parameter list.
  return n.subplanName?.replace(/^(InitPlan \d+) \(returns [^)]+\)$/, '$1');
}

function isAppend(n: PlanNode) {
  return n.nodeType === 'Append' || n.nodeType === 'Merge Append';
}

function isPlanInput(node: PlanNode) {
  return !node.subplanName && node.parentRelationship !== 'InitPlan' && node.parentRelationship !== 'SubPlan';
}

function scopeId(parent: number, node: PlanNode, intern: Intern) {
  return node.subplanName ? intern(['scope', parent, subplanLabel(node)]) : parent;
}

function aliasKey(scope: number, node: PlanNode, name: string) {
  return JSON.stringify([scope, node.schema, node.relationName, name]);
}

// PostgreSQL assigns aliases in Append order. Pruning can change p_2
// into p_1, or leave just p without any Append. A shared numbered prefix
// on different physical tables is evidence of partition numbering.
// On repeated scans of one table the suffix is not enough to identify a branch.
function appendAliases(a: PlanNode, b: PlanNode, intern: Intern) {
  const aliases = new Set<string>();
  const partitions = new Set<string>();
  const repeated = new Set<string>();
  const numbered = new Set<string>();
  function collect(node: PlanNode, seen: Set<string>, parent = 0, members?: Map<string, Set<string>>) {
    const scope = scopeId(parent, node, intern);
    const alias = node.alias ?? node.relationName;
    if (alias && isRelationScan(node)) {
      const base = members ? alias.replace(/_\d+$/, '') : alias;
      const key = aliasKey(scope, node, base);
      if (seen.has(key)) repeated.add(key);
      seen.add(key);
      if (members) {
        if (base !== alias) {
          aliases.add(aliasKey(scope, node, alias));
          numbered.add(key);
        }
        const tables = members.get(base) ?? new Set<string>();
        tables.add(key);
        members.set(base, tables);
      }
    }
    // Partitionwise aggregates and joins can occur between the Append
    // and each scan. Keep nested Appends and subplans independent.
    const append = isAppend(node);
    const group = append ? new Map<string, Set<string>>() : members;
    for (const child of node.plans) collect(child, seen, scope, isPlanInput(child) ? group : undefined);
    if (append && group) {
      for (const tables of group.values()) {
        if (tables.size > 1 && [...tables].some(key => numbered.has(key))) {
          for (const key of tables) partitions.add(key);
        }
      }
    }
  }
  const left = new Set<string>();
  const right = new Set<string>();
  collect(a, left);
  collect(b, right);
  for (const key of repeated) partitions.delete(key);
  const shared = new Set([...partitions].filter(key => left.has(key) && right.has(key)));
  return { aliases, partitions, shared };
}

function joinInputs(type: string, sources: Identity[]) {
  // Inner joins are associative. Only subtrees with the same multiset
  // of logical inputs may pair, independent of intermediate grouping.
  if (type === 'Inner') return { type, inputs: sources.flatMap(s => s.inner ?? [s]) };
  if (type === 'Right' || type === 'Right Semi' || type === 'Right Anti') {
    return { type: type === 'Right' ? 'Left' : type.slice(6), inputs: sources.reverse() };
  }
  return { type, inputs: sources };
}

// Share numeric identifiers between the two trees. Parent keys reference
// input IDs instead of embedding child keys. Costs and runtime data are ignored.
function indexPlan(root: PlanNode, intern: Intern, names: ReturnType<typeof appendAliases>) {
  const { aliases, partitions } = names;
  const entries: Position[] = [];
  const groups = new Map<number, Position[]>();
  function keys(make: (kind: 'exact' | 'family') => number): Identity {
    const exact = make('exact');
    return { exact, family: aliases.size ? make('family') : exact };
  }

  function visit(node: PlanNode, path: string, parent: Identity): { source: Identity; detail: number } {
    const scope = node.subplanName ? keys(kind => scopeId(parent[kind], node, intern)) : parent;
    const position: Position = { node, path, identity: scope, detail: 0 };
    entries.push(position);
    const append = isAppend(node);

    const relation = isRelationScan(node);
    function scanKey(kind: 'exact' | 'family') {
      let alias = node.alias ?? node.relationName;
      if (alias && aliases.size &&
          aliases.has(aliasKey(scope[kind], node, alias))) {
        const base = alias.replace(/_\d+$/, '');
        if ((kind === 'family' && alias !== node.relationName) ||
            partitions.has(aliasKey(scope[kind], node, base))) alias = base;
      }
      return intern(['scan', scope[kind], node.schema, node.relationName, alias]);
    }
    const scan = relation ? keys(scanKey) : undefined;
    if (scan && partitions.size) {
      const base = (node.alias ?? node.relationName)!.replace(/_\d+$/, '');
      const key = aliasKey(scope.exact, node, base);
      if (partitions.has(key)) scan.partition = { base, shared: names.shared.has(key) };
    }
    // Bitmap index captions omit the index schema. Carry both heap keys
    // through BitmapAnd/Or, including the duplicate check for alias families.
    const children = node.plans.map((child, i) => {
      const bitmap = node.nodeType === 'Bitmap Heap Scan' && isPlanInput(child) && child.nodeType.startsWith('Bitmap');
      return visit(child, `${path}.${i}`, bitmap && scan ? scan : scope);
    });
    // InitPlans and SubPlans are separate execution scopes, not join inputs.
    let sources = children.filter((_, i) => isPlanInput(node.plans[i]!)).map(c => c.source);
    // A sort or aggregate above a partition scan still represents the same
    // work after pruning. Anchor it to the common physical tables only when
    // every member belongs to one partition family. Keep the individual
    // removed/added scans visible. Never pair two disjoint sets.
    let singlePartition = false;
    const base = append && sources[0]?.partition?.base;
    if (base && sources.every(s => s.partition?.base === base)) {
      const common = sources.filter(s => s.partition!.shared);
      if (common.length) sources = common;
      singlePartition = common.length === 1;
    }
    const join = joins.has(node.nodeType) && sources.length === 2
      ? joinInputs(node.joinType ?? 'Inner', sources) : undefined;
    const identity = scan ?? keys(kind => {
      const inputs = (join?.inputs ?? sources).map(c => c[kind]);
      if (append || join?.type === 'Inner' || join?.type === 'Full') inputs.sort();
      if (append) return intern(['append', scope[kind], inputs]);
      if (node.nodeType === 'Foreign Scan') {
        return intern(['foreign', scope[kind], node.displayTitle, node.foreignRelations ?? node.remoteSql, inputs]);
      }
      if (join) return intern(['join', scope[kind], join.type, inputs]);
      if (node.nodeType === 'Aggregate') return intern(['aggregate', scope[kind], node.partialMode === 'Partial', inputs]);
      return intern(['node', scope[kind], node.displayTitle, inputs]);
    });
    if (join?.type === 'Inner') identity.inner = join.inputs;
    position.identity = identity;
    const caption = relation ? [node.nodeType, node.indexName, node.scanDirection, node.customPlanProvider] : node.displayTitle;
    position.detail = intern(['detail', identity.family, caption, fields.map(f => node[f]), children.map(c => c.detail)]);
    const group = groups.get(identity.family);
    if (group) group.push(position);
    else groups.set(identity.family, [position]);
    const partial = node.nodeType === 'Aggregate' && node.partialMode === 'Partial';
    const passThrough = partial || wrappers.has(node.nodeType) || singlePartition;
    const source = passThrough && sources.length === 1 ? sources[0]! : identity;
    return { source, detail: position.detail };
  }
  visit(root, '0', { exact: 0, family: 0 });
  return { entries, groups };
}

function uniqueDetails(group: Position[]) {
  const map = new Map<number, Position | null>();
  for (const pos of group) map.set(pos.detail, map.has(pos.detail) ? null : pos);
  return map;
}

export function matchNodes(a: PlanNode, b: PlanNode) {
  const ids = new Map<string, number>();
  function intern(parts: unknown[]) {
    const key = JSON.stringify(parts);
    if (!ids.has(key)) ids.set(key, ids.size + 1);
    return ids.get(key)!;
  }
  const aliases = appendAliases(a, b, intern);
  const left = indexPlan(a, intern, aliases);
  const right = indexPlan(b, intern, aliases);
  const selected = new Map<Position, Position>();
  const used = new Set<Position>();
  const ambiguous = { before: [] as PlanNode[], after: [] as PlanNode[] };
  for (const [key, group] of left.groups) {
    const other = right.groups.get(key);
    if (!other) continue;
    if (group.length === 1 && other.length === 1) {
      if (group[0]!.identity.exact !== other[0]!.identity.exact) continue;
      selected.set(group[0]!, other[0]!);
      used.add(other[0]!);
      continue;
    }
    // For repeated identities, only a unique, unchanged subtree (including
    // predicates) can disambiguate a pair. Do not zip the remaining nodes.
    const from = uniqueDetails(group);
    const to = uniqueDetails(other);
    for (const [detail, before] of from) {
      const after = to.get(detail);
      if (before && after && before.identity.exact === after.identity.exact) {
        selected.set(before, after);
        used.add(after);
      }
    }
  }
  const pairs = [];
  const removed = [];
  const added = [];
  for (const pos of left.entries) {
    const target = selected.get(pos);
    if (target) pairs.push({ before: pos.node, after: target.node, moved: pos.path !== target.path });
    else if (right.groups.has(pos.identity.family)) ambiguous.before.push(pos.node);
    else removed.push(pos.node);
  }
  for (const pos of right.entries) {
    if (used.has(pos)) continue;
    if (left.groups.has(pos.identity.family)) ambiguous.after.push(pos.node);
    else added.push(pos.node);
  }
  return { pairs, removed, added, ambiguous };
}
