import type http from "node:http";
import type { WebSocketServer } from "ws";

export declare const DEFAULT_ALLOWED_ORIGINS: readonly string[];
export declare function isOriginAllowed(origin: string | undefined, allowedOrigins: readonly string[]): boolean;
export declare function parseRoomName(urlPath: string): string | null;

export interface CollabServerOptions {
  host?: string;
  port?: number;
  allowedOrigins?: readonly string[];
  maxRooms?: number;
  maxClientsPerRoom?: number;
  maxTotalConnections?: number;
  maxConnectionsPerIp?: number;
  maxPayloadBytes?: number;
  maxDocBytes?: number;
  maxAwarenessBytes?: number;
  roomIdleTtlMs?: number;
  heartbeatMs?: number;
  trustProxy?: boolean;
}

export interface CollabServerInstance {
  httpServer: http.Server;
  wss: WebSocketServer;
  getStats(): { rooms: number; connections: number };
  start(): Promise<{ host: string; port: number }>;
  close(): Promise<void>;
}

export declare function createCollabServer(options?: CollabServerOptions): CollabServerInstance;
