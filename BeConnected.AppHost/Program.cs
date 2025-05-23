using Projects;

var builder = DistributedApplication.CreateBuilder(args);

var cosmosDb = builder.AddConnectionString("CosmosDbConnectionString");
var azureOpenAi = builder.AddConnectionString("AzureOpenAIConnectionString");

var server = builder.AddNpmApp("events-http-typescript", "../events-http-typescript", "start")
.WithEnvironment("NODE_TLS_REJECT_UNAUTHORIZED", "0")
.WithHttpEndpoint(port: 3000, targetPort: 3000, isProxied: false)
.WithReference(cosmosDb);

builder.AddNpmApp("mcp-agent", "../mcp-agent", "dev:teamsfx:testtool")
.WithReference(server)
.WithHttpEndpoint(port: 3979, targetPort: 3979, isProxied: false);

builder.AddProject<MCP_SSE_Client>("sk-agent")
.WithReference(server)
.WithReference(azureOpenAi);

builder.AddNpmApp("mcp-inspector", "../events-http-typescript", "inspector")
.WithHttpEndpoint(port: 6274, targetPort: 6274, isProxied: false);

builder.Build().Run();
