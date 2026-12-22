/** Written next to the rounds so the other `mex` commands can find the server. */
export interface ServerInfo {
  port: number;
  pid: number;
  url: string;
}

export const SERVER_INFO_FILE = "server.json";
