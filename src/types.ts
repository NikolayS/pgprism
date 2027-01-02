export type ViewMode = 'table' | 'tree' | 'flame' | 'text' | 'json';

export type MetricMode =
  | 'exclusiveTime'
  | 'inclusiveTime'
  | 'buffers'
  | 'diskReads'
  | 'ioTime'
  | 'rows'
  | 'cost';

export type ThemeMode = 'dark' | 'light' | 'auto';

export interface BufferGroup {
  hit: number;
  read: number;
  dirtied: number;
  written: number;
}

export interface TempBufferGroup {
  read: number;
  written: number;
}

export interface BufferStats {
  shared: BufferGroup;
  local: BufferGroup;
  temp: TempBufferGroup;
}

export interface IoTimingStats {
  readMs?: number;
  writeMs?: number;
  sharedReadMs?: number;
  sharedWriteMs?: number;
  localReadMs?: number;
  localWriteMs?: number;
  tempReadMs?: number;
  tempWriteMs?: number;
  totalReadMs: number;
  totalWriteMs: number;
}

export interface SortGroupStats {
  groupCount: number;
  sortMethodsUsed: string[];
  memoryAvgKb?: number;
  memoryPeakKb?: number;
  diskAvgKb?: number;
  diskPeakKb?: number;
}

export interface WalStats {
  records: number;
  fpi: number;
  bytes: number;
  fpiBytes?: number;
  buffersFull?: number;
}

export interface IoPrefetchStats {
  avgPrefetchDistance?: number;
  maxPrefetchDistance?: number;
  prefetchCapacity?: number;
  ioCount?: number;
  ioWaits?: number;
  avgIoSize?: number;
  avgIosInProgress?: number;
}

export interface WorkerStats {
  workerNumber: number;
  actualStartupTime?: number;
  actualTotalTime?: number;
  actualRows?: number;
  actualLoops?: number;
  buffers?: BufferStats;
  ioTimings?: IoTimingStats;
  wal?: WalStats;
  sortMethod?: string;
  sortSpaceUsedKb?: number;
  sortSpaceType?: string;
  cacheHits?: number;
  cacheMisses?: number;
  cacheEvictions?: number;
  cacheOverflows?: number;
  peakMemoryKb?: number;
  exactHeapBlocks?: number;
  lossyHeapBlocks?: number;
  storage?: string;
  maximumStorageKb?: number;
  jit?: JitStats;
}

export interface PlanNode {
  id: string;
  depth: number;
  nodeType: string;
  displayTitle: string;

  parentRelationship?: string;
  subplanName?: string;
  cteName?: string;

  relationName?: string;
  schema?: string;
  alias?: string;
  indexName?: string;
  scanDirection?: string;
  joinType?: string;
  strategy?: string;
  partialMode?: string;
  operation?: string;
  command?: string;
  customPlanProvider?: string;
  foreignRelations?: string;
  remoteSql?: string;

  parallelAware: boolean;
  asyncCapable: boolean;
  innerUnique?: boolean;
  singleCopy?: boolean;
  disabled?: boolean;
  replaces?: string;
  subplansRemoved?: number;

  // Estimates
  startupCost?: number;
  totalCost?: number;
  planRows?: number;
  planWidth?: number;

  // Actuals (per loop, directly from Postgres)
  actualStartupTime?: number;
  actualTotalTime?: number;
  actualRows?: number;
  actualLoops?: number;
  neverExecuted: boolean;

  // Computed metrics
  inclusiveTimeMs: number;
  exclusiveTimeMs: number;
  exclusiveCpuMs: number;
  pctExecutionTime: number;
  pctExclusiveTime: number;
  inclusiveCost: number;
  exclusiveCost: number;
  totalActualRows: number;
  totalPlanRows: number;
  /** Raw ratio is retained even when the estimate cannot be assessed. */
  rowEstimateFactor: number;
  rowEstimateNote?: string;
  /** Conservative bound when a repeated scan reports a rounded zero. */
  rowEstimateLowerBound?: number;
  rowEstimateDirection: 'exact' | 'over' | 'under';

  // Buffers (inclusive directly from PG, exclusive computed)
  buffers: BufferStats;
  /** Distinguish missing counters from explicitly reported zeros. */
  buffersRecorded?: boolean;
  exclusiveBuffers: BufferStats;
  totalBufferBlocks: number;
  exclusiveBufferBlocks: number;
  totalDiskBlocks: number;
  exclusiveDiskBlocks: number;

  // I/O timings
  ioTimings?: IoTimingStats;
  exclusiveIoMs: number;

  // WAL & PG 19 IO prefetch
  wal?: WalStats;
  ioPrefetch?: IoPrefetchStats;

  // Qualifiers & expressions
  output?: string[];
  filter?: string;
  rowsRemovedByFilter?: number;
  joinFilter?: string;
  rowsRemovedByJoinFilter?: number;
  oneTimeFilter?: string;
  indexCond?: string;
  orderBy?: string;
  recheckCond?: string;
  rowsRemovedByIndexRecheck?: number;
  mergeCond?: string;
  hashCond?: string;
  tidCond?: string;
  functionCall?: string;
  tableFunctionCall?: string;
  samplingMethod?: string;
  samplingParameters?: string[];
  repeatableSeed?: string;

  // Scan / Index stats
  heapFetches?: number;
  indexSearches?: number;
  exactHeapBlocks?: number;
  lossyHeapBlocks?: number;

  // Sort / Incremental Sort
  sortKey?: string[];
  presortedKey?: string[];
  sortMethod?: string;
  sortSpaceUsedKb?: number;
  sortSpaceType?: string;
  estimatedGroups?: number;
  fullSortGroups?: SortGroupStats;
  presortedGroups?: SortGroupStats;

  // Hash / HashAggregate
  groupKey?: string[];
  /** Ordered Hash Key, Group Key and Sort Key lines for GROUPING SETS. */
  groupingSets?: string[];
  hashBuckets?: number;
  originalHashBuckets?: number;
  hashBatches?: number;
  originalHashBatches?: number;
  peakMemoryUsageKb?: number;
  plannedPartitions?: number;
  hashAggBatches?: number;
  diskUsageKb?: number;

  // Memoize
  cacheKey?: string;
  cacheMode?: string;
  cacheHits?: number;
  cacheMisses?: number;
  cacheEvictions?: number;
  cacheOverflows?: number;
  estimatedCapacity?: number;
  estimatedDistinctLookupKeys?: number;
  estimatedLookups?: number;
  estimatedHitPercent?: number;

  // WindowAgg / Tuplestore Storage (PG 18+)
  windowDef?: string;
  runCondition?: string;
  storage?: string;
  maximumStorageKb?: number;

  // ModifyTable
  targetTables?: Array<{ operation?: string; relationName?: string; schema?: string; alias?: string }>;
  conflictResolution?: string;
  conflictArbiterIndexes?: string[];
  conflictFilter?: string;
  rowsRemovedByConflictFilter?: number;
  tuplesInserted?: number;
  conflictingTuples?: number;
  tuplesUpdated?: number;
  tuplesDeleted?: number;
  tuplesSkipped?: number;

  // Parallelism
  workersPlanned?: number;
  workersLaunched?: number;
  workers?: WorkerStats[];

  // Extra unhandled JSON properties preserved for inspector/fidelity
  extra?: Record<string, unknown>;

  plans: PlanNode[];
}

export interface TriggerInfo {
  name: string;
  constraintName?: string;
  relation?: string;
  timeMs?: number;
  calls: number;
}

export interface JitStats {
  functions: number;
  options: {
    inlining?: boolean;
    optimization?: boolean;
    expressions?: boolean;
    deforming?: boolean;
  };
  timing?: {
    generationMs?: number;
    deformMs?: number;
    inliningMs?: number;
    optimizationMs?: number;
    emissionMs?: number;
    totalMs?: number;
  };
}

export interface PlanningStats {
  buffers?: BufferStats;
  ioTimings?: IoTimingStats;
  memoryUsedKb?: number;
  memoryAllocatedKb?: number;
  memoryUnit?: 'kB' | 'bytes';
}

export interface SerializationStats {
  timeMs?: number;
  outputKb: number;
  format: string;
  buffers?: BufferStats;
  ioTimings?: IoTimingStats;
}

export interface RelationSummary {
  name: string;
  kind: 'table' | 'index' | 'cte';
  nodeCount: number;
  exclusiveTimeMs: number;
  pctTime: number;
  exclusiveIoMs: number;
  exclusiveBufferBlocks: number;
  sharedHit: number;
  sharedRead: number;
  tempBlocks: number;
  hottestNodeId: string;
  nodeIds: string[];
}

export interface NodeTypeSummary {
  nodeType: string;
  nodeCount: number;
  exclusiveTimeMs: number;
  pctTime: number;
  exclusiveIoMs: number;
  exclusiveBufferBlocks: number;
  sharedHit: number;
  sharedRead: number;
  hottestNodeId: string;
  nodeIds: string[];
}

export interface ParsedExplain {
  plan: PlanNode;
  planningTimeMs?: number;
  executionTimeMs?: number;
  effectiveTotalTimeMs: number;
  effectiveTotalCost: number;
  effectiveTotalBufferBlocks: number;
  effectiveTotalDiskBlocks: number;
  effectiveTotalIoMs: number;
  effectiveTotalCpuMs: number;
  maxNodeExclusiveTimeMs: number;
  maxNodeInclusiveTimeMs: number;
  maxNodeBufferBlocks: number;
  maxNodeDiskBlocks: number;
  maxNodeRows: number;
  maxNodeCost: number;
  maxNodeIoMs: number;
  hotPathIds: Set<string>;
  nodeCount: number;
  neverExecutedCount: number;
  byRelation: RelationSummary[];
  byNodeType: NodeTypeSummary[];
  subplanTargets: Record<string, string>;

  planning?: PlanningStats;
  triggers: TriggerInfo[];
  jit?: JitStats;
  serialization?: SerializationStats;
  settings?: Record<string, string>;
  queryIdentifier?: string;
  queryText?: string;
  queryParameters?: string;

  sourceFormat: 'json' | 'text';
  rawText?: string;
  rawJson?: unknown;
  rawJsonString?: string;
  isAnalyze: boolean;
  hasCosts: boolean;
  hasBuffers: boolean;
  hasTiming: boolean;
}

export type DiagnosticSeverity = 'high' | 'med' | 'low';

export interface Diagnostic {
  id: string;
  severity: DiagnosticSeverity;
  code: string;
  title: string;
  detail: string;
  nodeId: string;
  nodeTitle: string;
  metric?: string;
  /** Target relation for a slow-trigger finding, when known. */
  triggerRelation?: string;
}

export interface PlanState {
  comparisonSide?: 'before' | 'after';
  view: ViewMode;
  metric: MetricMode;
  selectedNodeId: string | null;
}

export interface RenderOptions {
  /** Optional baseline. The primary input is the after plan. */
  compareWith?: unknown;
  theme?: ThemeMode;
  view?: ViewMode;
  metric?: MetricMode | 'auto';
  selectedNode?: string | null;
  showDiagnostics?: boolean;
  showHeader?: boolean;
  showToolbar?: boolean;
  /** Show the built-in Light/Dark mode button (default true). Set false when the host page owns the theme. */
  showThemeToggle?: boolean;
  /** Show the toolbar Copy for LLM button (default true). Set false when the embedding host provides its own AI handoff. */
  showCopyForLlm?: boolean;
  /** Open the Diagnostics list when the plan has findings (default false: collapsed). */
  expandDiagnostics?: boolean;
  maxHeight?: string;
  styleNonce?: string;
  injectStyles?: boolean;
  useShadow?: boolean;
  onSelectNode?: (node: PlanNode | null) => void;
  onStateChange?: (state: PlanState) => void;
}

export interface PlanAnalysis {
  parsed: ParsedExplain;
  diagnostics: Diagnostic[];
  exclusiveTimeMs: number;
  exclusiveIoMs: number;
  exclusiveCpuMs: number;
  totalBufferBlocks: number;
  bufferHitPercent: number | null;
  byRelation: RelationSummary[];
  byNodeType: NodeTypeSummary[];
}

export interface AutoAttachOptions {
  mode?: 'toggle' | 'replace' | 'below';
  theme?: ThemeMode;
  view?: ViewMode;
  showDiagnostics?: boolean;
  selector?: string;
}

export interface AutoAttachResult {
  attached: number;
  elements: HTMLElement[];
  destroy: () => void;
}

export interface JsonToTextOptions {
  verbose?: boolean;
  includeFooter?: boolean;
}

export interface FormatForLLMOptions {
  nodeId?: string;
  includePlan?: boolean;
  verbose?: boolean;
}
