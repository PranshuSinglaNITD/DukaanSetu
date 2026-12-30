import io, { Socket } from 'socket.io-client';
import * as SecureStore from 'expo-secure-store';
import apiClient from '../api/client';

const getSocketUrl = (): string => {
  const base = apiClient.defaults.baseURL || '';
  return base.replace(/\/api\/?$/, '');
};

class SocketClientService {
  private socket: Socket | null = null;
  private connectingPromise: Promise<Socket | null> | null = null;

  async connect(): Promise<Socket | null> {
    if (this.socket?.connected) {
      return this.socket;
    }

    if (this.connectingPromise) {
      return this.connectingPromise;
    }

    this.connectingPromise = (async () => {
      const socketUrl = getSocketUrl();
      if (!socketUrl) {
        console.warn('SocketClient: apiClient.defaults.baseURL is empty.');
        return null;
      }

      const token = await SecureStore.getItemAsync('userToken');

      if (!this.socket) {
        this.socket = io(socketUrl, {
          // Allow polling fallback so tunnels/proxies/Windows Firewall don't hard-fail WS upgrades
          transports: ['polling', 'websocket'],
          auth: { token },
          reconnection: true,
          reconnectionAttempts: 10,
          reconnectionDelay: 2000,
          timeout: 10000,
        });

        this.socket.on('connect', () => {
          console.log('Socket connected:', this.socket?.id, '→', socketUrl);
        });

        this.socket.on('connect_error', (err: any) => {
          console.warn(
            `Socket Connection Error (${socketUrl}):`,
            err?.message || err
          );
        });
      } else {
        this.socket.auth = { token };
        if (!this.socket.connected) {
          this.socket.connect();
        }
      }

      return this.socket;
    })();

    try {
      return await this.connectingPromise;
    } finally {
      this.connectingPromise = null;
    }
  }

  getSocket(): Socket | null {
    return this.socket;
  }

  disconnect(): void {
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
  }
}

const SocketClient = new SocketClientService();
export default SocketClient;