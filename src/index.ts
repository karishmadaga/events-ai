#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";
import Anthropic from "@anthropic-ai/sdk";
import * as dotenv from "dotenv";

// Load environment variables
dotenv.config();

// Get the directory of the current module
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Initialize Anthropic client
const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});

// Event interface
interface Event {
  id: number;
  title: string;
  description: string;
  date: string;
  time: string;
  location: string;
  address?: string;
  category: string;
  price: number;
  capacity: number;
  organizer: string;
  tags: string[];
  [key: string]: any; // Allow for additional custom fields
}

interface EventsData {
  events: Event[];
}

// Load events from JSON file
function loadEvents(): Event[] {
  try {
    const eventsPath = path.join(__dirname, "../data/events.json");
    const data = fs.readFileSync(eventsPath, "utf8");
    const eventsData: EventsData = JSON.parse(data);
    return eventsData.events;
  } catch (error) {
    console.error("Error loading events:", error);
    return [];
  }
}

// AI-powered search function using Claude
async function searchEventsWithAI(eventsData: Event[], userQuery: string): Promise<string> {
  const systemPrompt = `You are an intelligent event search assistant. You have access to a JSON database of events and need to help users find relevant events based on their queries.

Your task is to:
1. Analyze the user's query to understand what they're looking for
2. Search through the provided events data
3. Return the most relevant events based on the query
4. Provide a helpful explanation of why these events match

Guidelines:
- Consider semantic meaning, not just keyword matching
- Look at all event fields: title, description, category, tags, location, price, date, etc.
- If the user asks about availability, consider capacity
- If they mention budget, consider price
- If they mention dates or times, filter accordingly  
- If no events match, suggest similar alternatives or explain why nothing matches
- Format your response clearly with event details
- Be conversational and helpful in your explanations

Return your response in this format:
**Found [X] relevant event(s):**

[Event details formatted nicely]

**Why these match your search:** [Brief explanation]`;

  const userPrompt = `User Query: "${userQuery}"

Events Database:
${JSON.stringify(eventsData, null, 2)}

Please search through these events and find the most relevant ones for the user's query.`;

  try {
    const response = await anthropic.messages.create({
      model: "claude-3-haiku-20240307", // Using Haiku for cost-effectiveness
      max_tokens: 1500,
      temperature: 0.3,
      system: systemPrompt,
      messages: [
        {
          role: "user",
          content: userPrompt
        }
      ]
    });

    return response.content[0].type === 'text' ? response.content[0].text : "No results found.";
  } catch (error) {
    console.error("AI search error:", error);
    throw new Error(`AI search failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

// AI-powered event analysis using Claude
async function analyzeEventsWithAI(eventsData: Event[], analysisPrompt: string): Promise<string> {
  const systemPrompt = `You are an expert event data analyst. You can analyze event databases to provide insights, statistics, recommendations, and answer complex questions about events.

Your capabilities include:
- Statistical analysis (average prices, popular categories, etc.)
- Trend identification
- Recommendations based on user preferences
- Comparative analysis
- Data insights and patterns
- Custom queries about the event dataset

Be thorough, accurate, and provide specific details from the data.`;

  const userPrompt = `Analysis Request: "${analysisPrompt}"

Events Database:
${JSON.stringify(eventsData, null, 2)}

Please analyze this events data according to the user's request.`;

  try {
    const response = await anthropic.messages.create({
      model: "claude-3-haiku-20240307",
      max_tokens: 2000,
      temperature: 0.2,
      system: systemPrompt,
      messages: [
        {
          role: "user",
          content: userPrompt
        }
      ]
    });

    return response.content[0].type === 'text' ? response.content[0].text : "Analysis could not be completed.";
  } catch (error) {
    console.error("AI analysis error:", error);
    throw new Error(`AI analysis failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

// Create the server
const server = new Server(
  {
    name: "ai-event-search",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// List available tools
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "ai_search_events",
        description: "Use Claude AI to intelligently search for events based on natural language queries. Can understand complex requests, preferences, and context.",
        inputSchema: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "Natural language search query (e.g., 'find cheap outdoor events this weekend', 'tech conferences with AI focus', 'family-friendly activities')",
            },
          },
          required: ["query"],
        },
      },
      {
        name: "ai_analyze_events",
        description: "Use Claude AI to analyze the events database and provide insights, statistics, or answer complex questions about the events.",
        inputSchema: {
          type: "object",
          properties: {
            analysis_request: {
              type: "string",
              description: "Analysis request (e.g., 'what are the most popular event categories?', 'show me price trends', 'recommend events for tech professionals')",
            },
          },
          required: ["analysis_request"],
        },
      },
      {
        name: "get_raw_events_data",
        description: "Get the raw JSON events data for direct inspection or processing",
        inputSchema: {
          type: "object",
          properties: {},
        },
      },
    ],
  };
});

// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    // Check if Anthropic API key is configured
    if (!process.env.ANTHROPIC_API_KEY && (name === "ai_search_events" || name === "ai_analyze_events")) {
      return {
        content: [
          {
            type: "text",
            text: "❌ Anthropic API key not configured. Please add your ANTHROPIC_API_KEY to the .env file to use AI-powered search and analysis features.",
          },
        ],
      };
    }

    const events = loadEvents();
    
    if (events.length === 0) {
      return {
        content: [
          {
            type: "text",
            text: "❌ No events data could be loaded. Please check that the events.json file exists and is properly formatted.",
          },
        ],
      };
    }

    switch (name) {
      case "ai_search_events": {
        const { query } = args as { query: string };
        
        if (!query || query.trim().length === 0) {
          return {
            content: [
              {
                type: "text",
                text: "Please provide a search query. For example: 'find tech events under $50' or 'outdoor activities this weekend'",
              },
            ],
          };
        }

        console.error(`Processing Claude AI search query: "${query}"`);
        const aiResponse = await searchEventsWithAI(events, query);

        return {
          content: [
            {
              type: "text",
              text: `🔍 **Claude AI Event Search Results**\n\n${aiResponse}`,
            },
          ],
        };
      }

      case "ai_analyze_events": {
        const { analysis_request } = args as { analysis_request: string };
        
        if (!analysis_request || analysis_request.trim().length === 0) {
          return {
            content: [
              {
                type: "text",
                text: "Please provide an analysis request. For example: 'what are the most expensive events?' or 'analyze event categories by popularity'",
              },
            ],
          };
        }

        console.error(`Processing Claude AI analysis request: "${analysis_request}"`);
        const aiResponse = await analyzeEventsWithAI(events, analysis_request);

        return {
          content: [
            {
              type: "text",
              text: `📊 **Claude AI Event Analysis**\n\n${aiResponse}`,
            },
          ],
        };
      }

      case "get_raw_events_data": {
        const eventsJson = JSON.stringify({ events }, null, 2);
        
        return {
          content: [
            {
              type: "text",
              text: `📋 **Raw Events Data** (${events.length} events)\n\n\`\`\`json\n${eventsJson}\n\`\`\``,
            },
          ],
        };
      }

      default:
        throw new McpError(
          ErrorCode.MethodNotFound,
          `Unknown tool: ${name}`
        );
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error occurred';
    console.error(`Error in tool ${name}:`, errorMessage);
    
    return {
      content: [
        {
          type: "text",
          text: `❌ Error: ${errorMessage}`,
        },
      ],
    };
  }
});

// Start the server
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Claude AI Event Search MCP Server running on stdio");
  
  // Log configuration status
  if (process.env.ANTHROPIC_API_KEY) {
    console.error("✅ Anthropic API key configured");
  } else {
    console.error("⚠️  Anthropic API key not found - AI features will be disabled");
  }
}

main().catch((error) => {
  console.error("Fatal error in main():", error);
  process.exit(1);
});