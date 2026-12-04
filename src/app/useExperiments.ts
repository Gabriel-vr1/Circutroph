import { useEffect, useRef, useState } from 'react';
import type { Experiment, ExperimentInput } from './project';
import type { WorkerReply, WorkerRequest } from './synthesis.worker';

export function useExperiments() {
  const [experiments, setExperiments] = useState<Experiment[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const nextId = useRef(1);
  const task = useRef<{ id: number; worker: Worker } | null>(null);
  useEffect(() => () => {
    task.current?.worker.terminate();
    task.current = null;
  }, []);

  function stop() {
    const current = task.current;
    if (!current) return;
    current.worker.terminate();
    task.current = null;
    setExperiments((history) => history.map((run) => run.id === current.id ? { ...run, status: 'cancelled' } : run));
  }

  function run(input: ExperimentInput) {
    if (task.current) return;
    const id = nextId.current++;
    setActiveId(id);
    setExperiments((history) => [{ ...input, id, status: 'running' }, ...history]);

    function finish(update: Pick<Experiment, 'status' | 'result' | 'runtime' | 'error'>) {
      setExperiments((history) => history.map((item) => item.id === id ? { ...item, ...update } : item));
    }

    try {
      const worker = new Worker(new URL('./synthesis.worker.ts', import.meta.url), { type: 'module' });
      task.current = { id, worker };
      worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
        if (task.current?.worker !== worker) return;
        worker.terminate();
        task.current = null;
        finish('result' in data ? { status: 'complete', result: data.result, runtime: data.runtime } : { status: 'error', error: data.error });
      };
      worker.onerror = (error) => {
        if (task.current?.worker !== worker) return;
        worker.terminate();
        task.current = null;
        finish({ status: 'error', error: error.message || 'The synthesis worker could not start.' });
      };
      worker.postMessage({ library: input.library, objective: input.objective } satisfies WorkerRequest);
    } catch (error) {
      if (task.current?.id === id) {
        task.current.worker.terminate();
        task.current = null;
      }
      finish({ status: 'error', error: error instanceof Error ? error.message : String(error) });
    }
  }

  return {
    experiments, active: experiments.find(({ id }) => id === activeId),
    running: experiments.some(({ status }) => status === 'running'), run, stop, selectExperiment: setActiveId,
  };
}
