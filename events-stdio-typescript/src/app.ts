import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from 'zod';
import { EventInfrastructureService } from './services/eventInfrastructureService';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

require('dotenv').config();

const connectionString = process.env.COSMOS_DB_CONNECTION_STRING || '';
const tableName = process.env.COSMOS_DB_DATABASE_ID || '';

process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0" // Disable TLS certificate validation for local development 

const eventInfrastructureService = new EventInfrastructureService(connectionString, tableName);


const server = new McpServer({
  name: "mcp-stdio",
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

const transport = new StdioServerTransport();
(async () => {
  await server.connect(transport);
})();