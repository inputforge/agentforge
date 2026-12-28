import { useStore } from "../store";

export function useThreadMachine(projectId: string | null) {
  return useStore((state) => {
    if (!projectId) return undefined;
    const connected = state.servers.filter((server) => server.status === "connected");
    if (connected.length < 2) return undefined;
    return connected.find((server) => server.id === state.serverOfProject[projectId])?.name;
  });
}
