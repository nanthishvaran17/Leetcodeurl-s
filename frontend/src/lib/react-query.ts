import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10 * 60 * 1000, // 10 minutes (Instant navigation)
      gcTime: 60 * 60 * 1000, // 60 minutes memory cache
      refetchOnWindowFocus: false,
      retry: (failureCount, error: any) => {
        const status = error?.response?.status;
        if (status && status >= 400 && status < 500 && status !== 408 && status !== 429) {
          return false;
        }
        return failureCount < 1;
      },
      retryDelay: (attemptIndex) => Math.min(400 * (attemptIndex + 1), 1200),
      networkMode: 'always',
      structuralSharing: true,
      refetchOnMount: false, // Serve instant cached data when navigating between tabs
      refetchOnReconnect: true,
    },
  },
});

