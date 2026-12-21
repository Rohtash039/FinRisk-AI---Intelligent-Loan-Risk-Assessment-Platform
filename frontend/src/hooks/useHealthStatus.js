import { useCallback, useEffect, useState } from 'react';
import { fetchReadinessHealth } from '../services/healthService';

const INITIAL_STATE = {
  loading: true,
  backend: null,
  mlService: null,
  assistantService: null,
};

export function useHealthStatus() {
  const [state, setState] = useState(INITIAL_STATE);

  const refresh = useCallback(async () => {
    setState((prev) => ({ ...prev, loading: true }));
    const result = await fetchReadinessHealth();
    setState({
      loading: false,
      backend: result.backend,
      mlService: result.mlService,
      assistantService: result.assistantService,
    });
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return {
    loading: state.loading,
    backend: state.backend,
    mlService: state.mlService,
    assistantService: state.assistantService,
    refresh,
  };
}
