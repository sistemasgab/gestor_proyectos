import type { ReactNode } from 'react';
import { Brand } from './shell';

// The sketch's two groups: a group color and, per task row, the width of its
// name bar and the color of its status block.
const SKETCH = [
  {
    color: '#8fc1f0',
    title: '6.875rem',
    rows: [
      ['48%', '#b4610b'],
      ['34%', '#1f8a5b'],
      ['42%', '#c0392f'],
    ],
  },
  {
    color: '#c9a5e6',
    title: '5.375rem',
    rows: [
      ['48%', '#6f7a74'],
      ['34%', '#b4610b'],
    ],
  },
] as const;

// A board drawn from plain boxes. It says nothing a screen reader needs.
function BoardSketch() {
  return (
    <div className="auth-sketch" aria-hidden="true">
      {SKETCH.map((group) => (
        <div key={group.color} className="auth-sketch-group">
          <i style={{ width: group.title, background: group.color }} />
          {group.rows.map(([name, status], index) => (
            <div key={index} className="auth-sketch-row">
              <i style={{ background: group.color }} />
              <span>
                <i style={{ width: name }} />
              </span>
              <i style={{ background: status }} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

// The frame of the sign-in screens: the brand panel beside the form column.
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="auth">
      <header className="auth-brand">
        <Brand />
        <div className="auth-pitch">
          <p className="auth-statement">
            El trabajo de todas las áreas, en un mismo tablero.
          </p>
          <BoardSketch />
        </div>
        <p className="auth-note">
          El acceso es por invitación: un administrador crea su cuenta.
        </p>
      </header>
      <main className="auth-main">
        <div className="auth-form">{children}</div>
      </main>
    </div>
  );
}
