import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../context/AuthContext';
import { ProtectedRoute } from '../components/auth/ProtectedRoute';

vi.mock('../services/authService', () => ({
  getCurrentUserRequest: vi.fn(),
  loginRequest: vi.fn(),
  registerRequest: vi.fn(),
  logoutRequest: vi.fn(),
}));

import { getCurrentUserRequest } from '../services/authService';

function renderProtected({ allowedRoles } = {}) {
  return render(
    <MemoryRouter initialEntries={['/protected']}>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<div>Login Page</div>} />
          <Route
            path="/protected"
            element={
              <ProtectedRoute allowedRoles={allowedRoles}>
                <div>Secret Workspace</div>
              </ProtectedRoute>
            }
          />
        </Routes>
      </AuthProvider>
    </MemoryRouter>
  );
}

describe('AuthContext & ProtectedRoute (isolated unit tests)', () => {
  it('redirects unauthenticated users to /login', async () => {
    getCurrentUserRequest.mockRejectedValueOnce({ response: { status: 401 } });
    renderProtected();

    await waitFor(() => {
      expect(screen.getByText('Login Page')).toBeInTheDocument();
    });
  });

  it('renders protected content for authenticated analyst', async () => {
    getCurrentUserRequest.mockResolvedValueOnce({
      id: 'u1',
      fullName: 'Ada Analyst',
      email: 'ada@finrisk.test',
      role: 'analyst',
    });
    renderProtected();

    await waitFor(() => {
      expect(screen.getByText('Secret Workspace')).toBeInTheDocument();
    });
  });

  it('blocks analyst from admin-only protected routes', async () => {
    getCurrentUserRequest.mockResolvedValueOnce({
      id: 'u1',
      fullName: 'Ada Analyst',
      email: 'ada@finrisk.test',
      role: 'analyst',
    });
    renderProtected({ allowedRoles: ['admin'] });

    await waitFor(() => {
      expect(screen.queryByText('Secret Workspace')).not.toBeInTheDocument();
      expect(screen.getByText(/access restricted/i)).toBeInTheDocument();
    });
  });
});
