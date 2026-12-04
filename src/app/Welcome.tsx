import type { ReactNode } from 'react';
import { scopeLine } from '../engine/meta';
import { GateShape, Icon } from './CircuitView';

/**
 * Introductory screen shown on entry. It explains the pipeline in four small
 * drawings made from the application's own gate symbols, then offers two ways
 * in. It holds no project state: entering or leaving it never changes the project.
 */
function Drawing({ children }: { children: ReactNode }) {
  return <svg className="step-drawing" viewBox="0 0 150 64" aria-hidden="true">{children}</svg>;
}

const steps = [
  {
    title: 'Failed material', caption: 'A rejected design, analysed against its specification to record exactly where it fails.',
    drawing: <Drawing>
      <g transform="translate(36,32)" color="#5d6e78"><GateShape type="XOR" /></g>
      <path className="mark-fail" d="m96 20 22 22m0-22-22 22" />
    </Drawing>,
  },
  {
    title: 'Verified extraction', caption: 'Sub-circuits are lifted out and admitted only with evidence of the failure they came from.',
    drawing: <Drawing>
      <rect className="mark-bracket" x="20" y="8" width="104" height="48" rx="8" />
      <g transform="translate(36,32)" color="#ae684d"><GateShape type="XOR" /></g>
    </Drawing>,
  },
  {
    title: 'Reconstruction', caption: 'A bounded search stitches recovered fragments and primitive gates toward a new objective.',
    drawing: <Drawing>
      <g transform="translate(10,32) scale(.8)" color="#537d94"><GateShape type="XOR" /></g>
      <path className="mark-stitch" d="M62 32h20" />
      <g transform="translate(86,32) scale(.8)" color="#8075a4"><GateShape type="AND" /></g>
    </Drawing>,
  },
  {
    title: 'Evaluation', caption: 'Every result is checked against the full truth table. Nothing is shown that the engine did not produce.',
    drawing: <Drawing>
      <path className="mark-grid" d="M30 12h60v40H30zM30 25h60M30 38h60M60 12v40" />
      <path className="mark-pass" d="m100 33 8 9 16-20" />
    </Drawing>,
  },
];

export function Welcome({ explore, open }: { explore: () => void; open: () => void }) {
  return <main className="welcome" aria-label="Introduction">
    <div className="welcome-sheet">
      <p className="small-cap">Bio-inspired engineering recovery</p>
      <h1>Circutroph</h1>
      <p className="welcome-lede">
        Recover computational structures from failed circuits and reconstruct them into functional designs.
      </p>
      <p className="welcome-why">
        Rejected designs often contain sound parts. Like radiotrophic fungi that turn hostile radiation into growth,
        Circutroph treats failure as raw material: it finds what still works, keeps its provenance, and builds from it.
      </p>
      <ol className="process" aria-label="How it works">
        {steps.map(({ title, caption, drawing }, index) => <li key={title}>
          {drawing}
          <span className="small-cap">0{index + 1}</span>
          <strong>{title}</strong>
          <p>{caption}</p>
        </li>)}
      </ol>
      <div className="welcome-actions">
        <button className="primary-action" onClick={explore}><Icon name="flask" size={18} /> Explore demonstration</button>
        <button onClick={open}>Open workstation <Icon name="arrow" /></button>
      </div>
      <p className="welcome-foot"><span>{scopeLine()}</span><span>Small combinational circuits</span><span>Runs entirely in this browser</span></p>
    </div>
  </main>;
}
