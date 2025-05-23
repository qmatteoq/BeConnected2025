import express, { Request, Response } from 'express';
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from 'zod';
import { EventInfrastructureService } from './services/eventInfrastructureService';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { InMemoryEventStore } from '@modelcontextprotocol/sdk/examples/shared/inMemoryEventStore.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { randomUUID } from "node:crypto";

require('dotenv').config();

const connectionString = process.env['ConnectionStrings__CosmosDbConnectionString'] || process.env.COSMOS_DB_CONNECTION_STRING || '';
const tableName = process.env.COSMOS_DB_DATABASE_ID || '';

process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0" // Disable TLS certificate validation for local development 

const eventInfrastructureService = new EventInfrastructureService(connectionString, tableName);

const server = new McpServer({
  name: "mcp-streamable-http",
  version: "1.0.0",
});

server.tool(
  "getAllEvents",
  "Get the list of events",
  {},
  async () => {
    const response = await eventInfrastructureService.getAllEvents();
    return {
      content: [{ type: "text", text: JSON.stringify(response) }]
    };
  }
);

server.tool(
  "getSessions",
  "Get the list of sessions, optionally for a given event",
  {
    id: z.string().describe("The id of the event")
  },
  async ({ id }) => {
    const response = await eventInfrastructureService.getSessionsByEventId(id);
    return {
      content: [{ type: "text", text: JSON.stringify(response) }]
    };
  }
);

server.tool(
  "getSpeakers",
  "Get the list of speakers, optionally for a given event",
  {
    id: z.string().describe("The id of the event")
  },
  async ({ id }) => {
    const response = await eventInfrastructureService.getSpeakersByEventId(id);
    return {
      content: [{ type: "text", text: JSON.stringify(response) }]
    };
  }
);

server.tool(
  "getSponsors",
  "Get the list of sponsors, optionally for a given event",
  {
    id: z.string().describe("The id of the event")
  },
  async ({ id }) => {
    const response = await eventInfrastructureService.getSponsorsByEventId(id);
    return {
      content: [{ type: "text", text: JSON.stringify(response) }]
    };
  }
);

const app = express();
app.use(express.json());


// CLI command support
if (process.argv[2] === "importEvents") {
  const filePath = process.argv[3];
  if (!filePath) {
    console.error("Usage: npm run start:importEvent <csvFilePath>");
    process.exit(1);
  }
  (async () => {
    try {
      console.log(`Importing events from ${filePath}`);
      await eventInfrastructureService.createContainersIfNotExist();
      await eventInfrastructureService.importEventWithSponsorsFromCsv(filePath);
      console.log(`Import completed for file: ${filePath}`);
      process.exit(0);
    } catch (err) {
      console.error("Import failed:", err);
      process.exit(1);
    }
  })();
  // Prevent server from starting in this mode
  //process.exit(0);
}

if (process.argv[2] === "importSessions") {
  const filePath = process.argv[3];
  const eventId = process.argv[4];
  if (!filePath) {
    console.error("Usage: npm run start:importSessions <csvFilePath> [eventId]");
    process.exit(1);
  }
  (async () => {
    try {
      await eventInfrastructureService.createContainersIfNotExist();
      if (eventId) {
        console.log(`Importing sessions from ${filePath} for event with id ${eventId}`);
        await eventInfrastructureService.importSessionsForEvent(filePath, eventId);
      } else {
        console.log(`Importing sessions from ${filePath} using Event Id from CSV file`);
        await eventInfrastructureService.importSessionsForEvent(filePath);
      }
      console.log(`Import completed for file: ${filePath}`);
      process.exit(0);
    } catch (err) {
      console.error("Import failed:", err);
      process.exit(1);
    }
  })();
  // Prevent server from starting in this mode
  //process.exit(0);
}

// Store transports by session ID
const transports: Record<string, StreamableHTTPServerTransport | SSEServerTransport> = {};

//=============================================================================
// STREAMABLE HTTP TRANSPORT (PROTOCOL VERSION 2025-03-26)
//=============================================================================

// Handle all MCP Streamable HTTP requests (GET, POST, DELETE) on a single endpoint
app.all('/mcp', async (req: Request, res: Response) => {
  console.log("Received MCP request:", req.body);
  try {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined
    });

    // Set up onclose handler to clean up transport when closed
    transport.onclose = () => {
      const sid = transport.sessionId;
      if (sid && transports[sid]) {
        console.log(`Transport closed for session ${sid}, removing from transports map`);
        delete transports[sid];
      }
    };

    // Connect the transport to the MCP server
    await server.connect(transport);


    // Handle the request with the transport
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error('Error handling MCP request:', error);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: {
          code: -32603,
          message: 'Internal server error',
        },
        id: null,
      });
    }
  }
});

//=============================================================================
// DEPRECATED HTTP+SSE TRANSPORT (PROTOCOL VERSION 2024-11-05)
//=============================================================================

app.get('/sse', async (req: Request, res: Response) => {
  console.log('Received GET request to /sse (deprecated SSE transport)');
  const transport = new SSEServerTransport('/messages', res);
  transports[transport.sessionId] = transport;
  res.on("close", () => {
    delete transports[transport.sessionId];
  });
  await server.connect(transport);
});

app.post("/messages", async (req: Request, res: Response) => {
  const sessionId = req.query.sessionId as string;
  let transport: SSEServerTransport;
  const existingTransport = transports[sessionId];
  if (existingTransport instanceof SSEServerTransport) {
    // Reuse existing transport
    transport = existingTransport;
  } else {
    // Transport exists but is not a SSEServerTransport (could be StreamableHTTPServerTransport)
    res.status(400).json({
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Bad Request: Session exists but uses a different transport protocol',
      },
      id: null,
    });
    return;
  }
  if (transport) {
    await transport.handlePostMessage(req, res, req.body);
  } else {
    res.status(400).send('No transport found for sessionId');
  }
});


// Start the server
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Backwards compatible MCP server listening on port ${PORT}`);
  console.log(`
==============================================
SUPPORTED TRANSPORT OPTIONS:

1. Streamable Http(Protocol version: 2025-03-26)
   Endpoint: /mcp
   Methods: GET, POST, DELETE
   Usage: 
     - Initialize with POST to /mcp
     - Establish SSE stream with GET to /mcp
     - Send requests with POST to /mcp
     - Terminate session with DELETE to /mcp

2. Http + SSE (Protocol version: 2024-11-05)
   Endpoints: /sse (GET) and /messages (POST)
   Usage:
     - Establish SSE stream with GET to /sse
     - Send requests with POST to /messages?sessionId=<id>
==============================================
`);
});

// Handle server shutdown
process.on('SIGINT', async () => {
  console.log('Shutting down server...');

  // Close all active transports to properly clean up resources
  for (const sessionId in transports) {
    try {
      console.log(`Closing transport for session ${sessionId}`);
      await transports[sessionId].close();
      delete transports[sessionId];
    } catch (error) {
      console.error(`Error closing transport for session ${sessionId}:`, error);
    }
  }
  console.log('Server shutdown complete');
  process.exit(0);
});

app.get("/api/events", async (req: Request, res: Response) => {
  console.log("Received /events request");
  try {
    var response = await eventInfrastructureService.getAllEvents();
    res.status(200).json(response);
  } catch (error) {
    console.error("Error handling /events request:", error);
    if (!res.headersSent) {
      res.status(500).json(error);
    }
  }
});

app.get("/api/sessions", async (req: Request, res: Response) => {
  try {

    console.log(`Received /sessions request`);
    const sessions = await eventInfrastructureService.getSessionsByEventId();
    console.log(`Returned ${sessions.length} sessions`);
    res.status(200).json(sessions);
  } catch (error) {
    console.error("Error handling /sessions request:", error);
    if (!res.headersSent) {
      res.status(500).json(error);
    }
  }
});

app.get("/api/events/:eventId/sessions", async (req: Request, res: Response) => {
  const eventId = req.params.eventId;
  console.log(`Received /sessions request for eventId: ${eventId}`);
  if (!eventId) {
    res.status(400).json({ error: "Missing eventId parameter" });
    return;
  }
  try {
    const sessions = await eventInfrastructureService.getSessionsByEventId(eventId);
    console.log(`Returned ${sessions.length} sessions`);
    res.status(200).json(sessions);
  } catch (error) {
    console.error(`Error handling /sessions/${eventId}/sessions request:`, error);
    if (!res.headersSent) {
      res.status(500).json(error);
    }
  }
});

app.get("/api/speakers", async (req: Request, res: Response) => {
  try {
    console.log(`Received /speakers request`);
    const speakers = await eventInfrastructureService.getSpeakersByEventId();
    console.log(`Returned ${speakers.length} speakers`);
    res.status(200).json(speakers);
  } catch (error) {
    console.error("Error handling /sessions request:", error);
    if (!res.headersSent) {
      res.status(500).json(error);
    }
  }
});

app.get("/api/events/:eventId/speakers", async (req: Request, res: Response) => {
  const eventId = req.params.eventId;
  console.log(`Received /speakers request for eventId: ${eventId}`);
  try {
    const speakers = await eventInfrastructureService.getSpeakersByEventId(eventId);
    console.log(`Returned ${speakers.length} speakers`);
    res.status(200).json(speakers);
  } catch (error) {
    console.error("Error handling /sessions request:", error);
    if (!res.headersSent) {
      res.status(500).json(error);
    }
  }
});

app.get("/api/sponsors", async (req: Request, res: Response) => {
  try {
    console.log(`Received /sponsors request`);
    const sponsors = await eventInfrastructureService.getSponsorsByEventId();
    console.log(`Returned ${sponsors.length} sponsors`);
    res.status(200).json(sponsors);
  } catch (error) {
    console.error("Error handling /sessions request:", error);
    if (!res.headersSent) {
      res.status(500).json(error);
    }
  }
});

app.get("/api/events/:eventId/sponsors", async (req: Request, res: Response) => {
  const eventId = req.params.eventId;
  console.log(`Received /sponsors request for eventId: ${eventId}`);
  if (!eventId) {
    res.status(400).json({ error: "Missing eventId parameter" });
    return;
  }
  try {
    const sponsors = await eventInfrastructureService.getSponsorsByEventId(eventId);
    console.log(`Returned ${sponsors.length} sponsors`);
    res.status(200).json(sponsors);
  } catch (error) {
    console.error(`Error handling /events/${eventId}/sponsors request:`, error);
    if (!res.headersSent) {
      res.status(500).json(error);
    }
  }
});


