import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { bindRealtimeQuerySync, connectSocket, disconnectSocket } from '@/lib/socket';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';

/**
 * Connects Socket.IO when authenticated (non-mock mode), syncs live events
 * into TanStack Query cache, and disconnects immediately on logout/unmount.
 */
export function useRealtimeSync(): void {
  const userId = useAuthStore((s) => s.user?.id);
  const queryClient = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);

  useEffect(() => {
    if (!userId) {
      disconnectSocket();
      return;
    }

    const socket = connectSocket();
    if (!socket) return;

    const unbind = bindRealtimeQuerySync(socket, queryClient, {
      onIncidentCreated: ({ incident }) => {
        addToast({
          title: `New ${incident.severity.toUpperCase()} incident`,
          description: incident.title,
          tone: incident.severity === 'critical' || incident.severity === 'high' ? 'error' : 'warning',
        });
      },
    });

    return () => {
      unbind();
    };
  }, [userId, queryClient, addToast]);
}
