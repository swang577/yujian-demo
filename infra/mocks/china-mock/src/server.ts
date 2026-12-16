import { buildApp } from "./app.js";

const port = Number(process.env.PORT ?? "4600");
const app = buildApp({ logger: true });
await app.listen({ port, host: "0.0.0.0" });
