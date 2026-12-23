import { type SetupServer as SetupServerApi, setupServer } from "msw/node";
import { allHandlers } from "./handlers";

export const mockServer: SetupServerApi = setupServer(...allHandlers);
