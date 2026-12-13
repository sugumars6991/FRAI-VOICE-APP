#!/usr/bin/env node
/**
 * FRAI Local Shop Intelligence MCP Server (stdio transport).
 *
 * Exposes deterministic BillTime ERP analytics tools over Model Context Protocol:
 *   - get_branch_summary(branchName?)
 *   - get_dead_stock(branchName?, limit?)
 *   - get_transfer_recommendations(limit?)
 *   - search_product_performance(query)
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  get_branch_summary,
  get_dead_stock,
  get_transfer_recommendations,
  preloadShopIntelligence,
  search_product_performance,
} from '../src/services/shopTools.js';

function formatToolResponse(payload) {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

export function createShopMcpServer() {
  const server = new McpServer({
    name: 'frai-shop-intelligence',
    version: '1.0.0',
  });

  server.registerTool(
    'get_branch_summary',
    {
      title: 'Get Branch Sales & Inventory Summary',
      description:
        'Returns deterministic 6-month revenue, unit velocity, 30-day recent sales, physical stock value, and dead-stock metrics overall or for a specific branch.',
      inputSchema: {
        branchName: z
          .string()
          .optional()
          .describe('Optional branch name or shorthand (e.g., "TECH B3", "B6", "Thara 1", "LJ", "Office").'),
      },
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
      },
    },
    async ({ branchName }) => formatToolResponse(get_branch_summary(branchName))
  );

  server.registerTool(
    'get_dead_stock',
    {
      title: 'Get Slow-Moving & Dead Stock',
      description:
        'Returns physical inventory items with high stock and zero recent 30-day sales, ranked by locked capital in INR.',
      inputSchema: {
        branchName: z
          .string()
          .optional()
          .describe('Optional branch name filter (e.g., "TECH B2", "Office").'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe('Maximum number of dead-stock items to return (default 15).'),
      },
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
      },
    },
    async ({ branchName, limit }) => formatToolResponse(get_dead_stock(branchName, limit))
  );

  server.registerTool(
    'get_transfer_recommendations',
    {
      title: 'Get Inter-Branch Stock Transfer Recommendations',
      description:
        'Returns deterministic stock rebalancing recommendations moving stagnant excess inventory from one branch to a fast-moving low-stock branch.',
      inputSchema: {
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe('Maximum number of transfer recommendations to return (default 10).'),
      },
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
      },
    },
    async ({ limit }) => formatToolResponse(get_transfer_recommendations(limit))
  );

  server.registerTool(
    'search_product_performance',
    {
      title: 'Search Product Performance (Phonetic & Fuzzy)',
      description:
        'Searches 50,000+ BillTime ERP products using alias expansion and phonetic/fuzzy matching, returning 6-month sales, revenue, velocity, and per-branch stock.',
      inputSchema: {
        query: z
          .string()
          .min(1)
          .describe('Product or model query (e.g., "iPhone 20w adapter", "Samzung 45w charger", "Realme buds T200").'),
      },
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
      },
    },
    async ({ query }) => formatToolResponse(search_product_performance(query))
  );

  return server;
}

async function main() {
  // Warm up index before accepting stdio requests
  await preloadShopIntelligence();
  const server = createShopMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('FRAI Shop Intelligence MCP Server running on stdio');
}

main().catch((err) => {
  console.error('Fatal error in FRAI MCP server:', err);
  process.exit(1);
});
