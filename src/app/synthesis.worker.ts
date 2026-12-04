import { FragmentLibrary, synthesize } from '../engine';
import type { ExperimentInput } from './project';
import type { SynthesisResult } from '../engine';

export type WorkerRequest = Pick<ExperimentInput, 'library' | 'objective'>;
export type WorkerReply = { result: SynthesisResult; runtime: number } | { error: string };

self.onmessage = ({ data }: MessageEvent<WorkerRequest>) => {
  const library = FragmentLibrary.restore(data.library);
  if (!library.ok) {
    self.postMessage({ error: library.issues.map(({ message }) => message).join(' · ') } satisfies WorkerReply);
    return;
  }
  const start = performance.now();
  const result = synthesize({ ...data.objective, library: library.value });
  self.postMessage({ result, runtime: performance.now() - start } satisfies WorkerReply);
};
