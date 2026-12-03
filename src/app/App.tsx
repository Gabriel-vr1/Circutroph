import { ENGINE_NAME, scopeLine } from '../engine/meta';

export default function App() {
  return (
    <main className="station">
      <header className="station-header">
        <h1 className="station-title">Circutroph</h1>
        <p className="station-subtitle">
          Bio-inspired engineering recovery for rejected circuit designs
        </p>
      </header>
      <section className="station-console" aria-label="Engine status">
        <p className="console-line">
          <span className="console-prompt">&gt;</span> {ENGINE_NAME} loaded
        </p>
        <p className="console-line">
          <span className="console-prompt">&gt;</span> {scopeLine()}
        </p>
        <p className="console-line console-line--dim">
          Stage 0 — foundation. Circuit recovery workstation arrives in later
          stages.
        </p>
      </section>
    </main>
  );
}
