import { findSymbol } from './find-symbol.js';
import { chunkFile } from './chunk-file.js';
import { expandGraph } from './expand-graph.js';
import { goToDefinition } from './go-to-definition.js';
import { findReferences } from './find-references.js';
import { getDependencies } from './get-dependencies.js';
import { mapReduceContext } from './map-reduce-context.js';
import { workspaceInfo } from './workspace-info.js';
import type { GrammarLoader } from '../../ingestion/tree-sitter/loader.js';

export type ToolHandler = (args: Record<string, unknown>) => Promise<unknown>;

export type ToolRegistry = Map<string, ToolHandler>;

export const TOOL_NAMES = [
  'find_symbol',
  'chunk_file',
  'expand_graph',
  'go_to_definition',
  'find_references',
  'get_dependencies',
  'map_reduce_context',
  'workspace_info',
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

/**
 * Create a tool registry bound to a workspace root path.
 * Each tool handler receives a pre-validated workspace root.
 * grammarLoader is passed to tools that use tree-sitter (chunk_file, expand_graph, go_to_definition).
 * collectionId, when known, steers the SQLite index lookup to the
 * deterministic `<collectionId>.sqlite` path so two collections with the
 * same workspace-basename never collide on the import graph.
 */
export function createToolRegistry(
  workspaceRoot: string,
  grammarLoader: GrammarLoader | null,
  collectionId: string | null = null,
): ToolRegistry {
  const registry: ToolRegistry = new Map();

  registry.set('find_symbol', (args) =>
    findSymbol(workspaceRoot, args.symbolName as string),
  );

  registry.set('chunk_file', (args) =>
    chunkFile(workspaceRoot, args.path as string, grammarLoader),
  );

  registry.set('expand_graph', (args) =>
    expandGraph(
      workspaceRoot,
      args.path as string,
      args.startLine as number,
      args.endLine as number,
      grammarLoader,
    ),
  );

  registry.set('go_to_definition', (args) =>
    goToDefinition(
      workspaceRoot,
      args.symbol as string,
      args.scopeFile as string,
      args.targetLine as number | undefined,
      grammarLoader,
    ),
  );

  registry.set('find_references', (args) =>
    findReferences(workspaceRoot, args.symbol as string, undefined, collectionId),
  );

  registry.set('get_dependencies', (args) =>
    getDependencies(
      workspaceRoot,
      args.file as string,
      (args.depth as number) ?? 1,
      (args.direction as 'inbound' | 'outbound' | 'both') ?? 'outbound',
      undefined,
      collectionId,
    ),
  );

  registry.set('map_reduce_context', (args) =>
    mapReduceContext({
      context: args.context as string | string[],
      chunkSize: (args.chunkSize as number) ?? 8000,
      concurrency: (args.concurrency as number) ?? 3,
      systemPrompt: args.systemPrompt as string | undefined,
      model: (args.model as string) ?? 'phi4-mini',
    }),
  );

  registry.set('workspace_info', () =>
    workspaceInfo(workspaceRoot),
  );

  return registry;
}
