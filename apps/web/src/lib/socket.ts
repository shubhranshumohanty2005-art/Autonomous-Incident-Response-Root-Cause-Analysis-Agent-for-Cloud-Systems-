import { io, type Socket } from 'socket.io-client';
import {
  SOCKET_EVENTS,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@opspilot/shared';
import { env } from './env';

export type OpsPilotSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let socketInstance: OpsPilotSocket | null = null;

/**
 * Shared Socket.IO client adhering strictly to @opspilot/shared contracts.
 * In mock mode (VITE_USE_MOCKS=true) external socket connection is skipped.
 */
export function getSocket(): OpsPilotSocket | null {
  if (env.useMocks) return null;
  if (!socketInstance) {
    socketInstance = io(env.wsUrl, {
      withCredentials: true,
      autoConnect: false,
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 5,
      reconnectionDelay: 1500,
    });
  }
  return socketInstance;
}

export function disconnectSocket(): void {
  if (socketInstance) {
    socketInstance.disconnect();
    socketInstance = null;
  }
}

export { SOCKET_EVENTS };
