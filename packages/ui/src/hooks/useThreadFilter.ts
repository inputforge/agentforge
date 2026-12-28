import { create } from "zustand";

export const THREAD_FILTERS = ["All threads", "Needs attention", "Running"] as const;
export type ThreadFilter = (typeof THREAD_FILTERS)[number];

export const useThreadFilter = create<{ filter: ThreadFilter }>(() => ({ filter: "All threads" }));
export const setThreadFilter = (filter: ThreadFilter) => useThreadFilter.setState({ filter });
export const clearThreadFilter = () => setThreadFilter("All threads");
