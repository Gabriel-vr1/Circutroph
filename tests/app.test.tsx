import { render, screen } from '@testing-library/react';
import App from '../src/app/App';

describe('App entry screen', () => {
  it('renders the Circutroph station title', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: /circutroph/i })).toBeInTheDocument();
  });

  it('shows engine scope status', () => {
    render(<App />);
    expect(screen.getByText(/Combinational logic recovery — active/)).toBeInTheDocument();
  });
});
