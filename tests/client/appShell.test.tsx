import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { App } from '../../client/src/App';

describe('Phase 1 client foundation shell', () => {
  it('renders the Level 3 workspace shell and canonical Completed label from @ransora/shared', () => {
    render(<App />);

    expect(
      screen.getByRole('heading', { name: 'Ransora DevTrace — Level 3' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Completed')).toBeInTheDocument();
  });
});
